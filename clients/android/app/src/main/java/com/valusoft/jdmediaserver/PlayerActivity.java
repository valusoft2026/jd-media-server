package com.valusoft.jdmediaserver;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.content.Intent;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.StateListDrawable;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;

import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.Format;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MimeTypes;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.TrackSelectionOverride;
import androidx.media3.common.Tracks;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.okhttp.OkHttpDataSource;
import androidx.media3.exoplayer.DefaultLoadControl;
import androidx.media3.exoplayer.DefaultRenderersFactory;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.ui.AspectRatioFrameLayout;
import androidx.media3.ui.PlayerView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.TimeUnit;
import javax.net.ssl.SSLContext;
import javax.net.ssl.TrustManager;
import javax.net.ssl.X509TrustManager;

import okhttp3.Call;
import okhttp3.Callback;
import okhttp3.MediaType;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.Response;

/**
 * JD's own video player for the TV: plays the original file with the box's video hardware.
 * Only when the box really can't play a file does it ask the JD server to convert it:
 * first just the sound, then the picture too, then the picture on the server's processor.
 */
@androidx.annotation.OptIn(markerClass = UnstableApi.class)
public class PlayerActivity extends Activity {
    static String request;                       // handed over by MainActivity (channel lists can be long)
    private static final String TAG = "JDPlayer";
    private static final int ORIGINAL = 0, SOUND = 1, PICTURE = 2, PICTURE_CPU = 3, GAVE_UP = 4;

    private final Handler ui = new Handler(Looper.getMainLooper());
    private JSONObject req;
    private String base, cookie;
    private OkHttpClient http;
    private ExoPlayer player;
    private PlayerView view;
    private boolean live, ended, leaving, firstFrame, dragging;
    private int stage = ORIGINAL, channel;
    private long offset = 0, target = 0, playedAt = Long.MAX_VALUE / 2;     // ms. offset = where a converted stream starts in the film
    private long duration = 0;
    private Call tuning;

    // controls
    private LinearLayout bar, buttons;
    private TextView title, sub, time, state, note;
    private SeekLine line;
    private ProgressBar spin;

    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        base = getIntent().getStringExtra("base");
        cookie = getIntent().getStringExtra("cookie");
        try { req = new JSONObject(request); } catch (Exception e) { finish(); return; }
        live = "live".equals(req.optString("kind"));
        duration = (long) (req.optDouble("duration", 0) * 1000);
        channel = req.optInt("index");
        http = client(base, cookie);
        build();
        makePlayer();
        if (live) tune(0); else load(ORIGINAL, (long) (req.optDouble("position", 0) * 1000));
        ui.post(tick);
        if (!live) ui.postDelayed(saver, 10000);
        showBar();
    }

    // ---------- network: your JD sign-in goes along; a home server's own certificate is accepted for that server only ----------
    static OkHttpClient client(String base, String cookie) {
        final String host = Uri.parse(base).getHost(), auth = Uri.parse(base).getEncodedAuthority();
        OkHttpClient.Builder k = new OkHttpClient.Builder().connectTimeout(10, TimeUnit.SECONDS).readTimeout(40, TimeUnit.SECONDS)
            .addNetworkInterceptor(c -> {
                Request r = c.request();
                boolean ours = r.url().host().equals(host) && auth != null && (auth.equals(host) || auth.equals(host + ":" + r.url().port()));
                return c.proceed(ours && cookie != null ? r.newBuilder().header("Cookie", cookie).build() : r);
            });
        if (base.startsWith("https") && host != null && host.matches("^(10\\.|192\\.168\\.|172\\.(1[6-9]|2\\d|3[01])\\.).*")) {
            try {
                X509TrustManager any = new X509TrustManager() {
                    public void checkClientTrusted(java.security.cert.X509Certificate[] a, String s) {}
                    public void checkServerTrusted(java.security.cert.X509Certificate[] a, String s) {}
                    public java.security.cert.X509Certificate[] getAcceptedIssuers() { return new java.security.cert.X509Certificate[0]; }
                };
                SSLContext sc = SSLContext.getInstance("TLS");
                sc.init(null, new TrustManager[]{ any }, null);
                k.sslSocketFactory(sc.getSocketFactory(), any).hostnameVerifier((h, s) -> h.equals(host));
            } catch (Exception e) { Log.w(TAG, "tls", e); }
        }
        return k.build();
    }

    // ---------- the player ----------
    private void makePlayer() {
        // subtitles load on their own and never hold up the film (or stop it, if one can't be read)
        DefaultRenderersFactory rf = new DefaultRenderersFactory(this) {
            @Override protected void buildTextRenderers(Context c, androidx.media3.exoplayer.text.TextOutput o, Looper l, int m, ArrayList<androidx.media3.exoplayer.Renderer> out) {
                super.buildTextRenderers(c, o, l, m, out);
                for (androidx.media3.exoplayer.Renderer x : out) if (x instanceof androidx.media3.exoplayer.text.TextRenderer) ((androidx.media3.exoplayer.text.TextRenderer) x).experimentalSetLegacyDecodingEnabled(true);
            }
        }.setEnableDecoderFallback(true);
        DefaultLoadControl lc = new DefaultLoadControl.Builder().setBufferDurationsMs(30000, 60000, 1500, 4000).setPrioritizeTimeOverSizeThresholds(false).build();
        player = new ExoPlayer.Builder(this, rf)
            .setMediaSourceFactory(new DefaultMediaSourceFactory(new OkHttpDataSource.Factory(http)).experimentalParseSubtitlesDuringExtraction(false))
            .setLoadControl(lc)
            .setAudioAttributes(new AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MOVIE).build(), true)
            .setHandleAudioBecomingNoisy(true)
            .build();
        view.setPlayer(player);
        player.addListener(new Player.Listener() {
            @Override public void onRenderedFirstFrame() { firstFrame = true; since = System.currentTimeMillis(); Log.i(TAG, "picture showing, stage " + stage + size()); }
            @Override public void onTracksChanged(Tracks t) { checkTracks(t); }
            @Override public void onPlayerError(PlaybackException e) { Log.w(TAG, "stage " + stage + ": " + e.getErrorCodeName(), e); failed(e); }
            @Override public void onPlaybackStateChanged(int s) {
                spin.setVisibility(s == Player.STATE_BUFFERING ? View.VISIBLE : View.GONE);
                if (s == Player.STATE_READY) note.setVisibility(View.GONE);
                if (s == Player.STATE_ENDED) { if (live) retune(); else { ended = true; leave(); } }
            }
            @Override public void onIsPlayingChanged(boolean p) {
                state.setText(p ? "Playing" : "Paused");
                if (p) { playedAt = player.getCurrentPosition(); hideSoon(); } else if (!leaving && player.getPlaybackState() == Player.STATE_READY) { showBar(); save(null); }
            }
        });
    }
    private String size() { return ", " + player.getVideoSize().width + "x" + player.getVideoSize().height; }

    /** Play from `at` (ms) at a given stage of help from the server. */
    private void load(int st, long at) {
        stage = st; firstFrame = false; playedAt = Long.MAX_VALUE / 2;
        String api = base + "/api/media/items/" + req.optInt("id");
        String u; long start;
        if (!req.optString("url").isEmpty()) { u = base + req.optString("url"); offset = 0; start = at; stage = ORIGINAL; }      // a recording: one file, nothing to convert
        else if (st == ORIGINAL) { u = api + "/file?orig=1"; offset = 0; start = at; }
        else {
            offset = at; start = 0;
            u = api + "/stream?t=" + String.format(Locale.US, "%.1f", at / 1000.0) + "&h=" + Math.max(720, getResources().getDisplayMetrics().heightPixels)
                + (st == SOUND ? "&hevc=1&vp9=1&av1=1" : "&force=1") + (st == PICTURE_CPU ? "&sw=1" : "");
        }
        MediaItem.Builder m = new MediaItem.Builder().setUri(u);
        List<MediaItem.SubtitleConfiguration> subs = new ArrayList<>();
        JSONArray l = req.optJSONArray("subs");
        for (int i = 0; l != null && i < l.length(); i++) {
            JSONObject s = l.optJSONObject(i);
            if (st == ORIGINAL && s.optString("id").startsWith("e")) continue;   // already inside the original file
            subs.add(new MediaItem.SubtitleConfiguration.Builder(Uri.parse(api + "/subs/" + s.optString("id") + ".vtt" + (offset > 0 ? "?t=" + offset / 1000.0 : "")))
                .setMimeType(MimeTypes.TEXT_VTT).setLabel(s.optString("label")).setLanguage(s.optString("lang", "")).build());
        }
        m.setSubtitleConfigurations(subs);
        Log.i(TAG, "load stage " + st + " at " + at);
        player.setMediaItem(m.build(), start);
        player.prepare();
        player.play();
    }
    private void checkTracks(Tracks t) {
        if (t.isEmpty()) return;
        boolean v = t.containsType(C.TRACK_TYPE_VIDEO), a = t.containsType(C.TRACK_TYPE_AUDIO);
        boolean vOk = v && t.isTypeSupported(C.TRACK_TYPE_VIDEO, true), aOk = !a || t.isTypeSupported(C.TRACK_TYPE_AUDIO, true);
        for (Tracks.Group g : t.getGroups()) for (int i = 0; i < g.length; i++) Log.i(TAG, "track " + g.getTrackFormat(i).sampleMimeType + " supported=" + g.isTrackSupported(i, true));
        if (live) { if (v && !vOk) failed(null); return; }
        if (v ? !vOk : req.optBoolean("hasVideo") && stage < PICTURE) ui.post(() -> help(PICTURE));
        else if (!aOk) ui.post(() -> help(SOUND));
    }
    private void help(int st) {
        if (leaving || st <= stage) return;
        long at = Math.max(target, position());
        Log.i(TAG, "asking the server to convert, stage " + st);
        if (st >= GAVE_UP || !req.optString("url").isEmpty()) { message("JD can’t play this video. It may be damaged, or its drive may be offline.\nPress Back to return."); stage = GAVE_UP; return; }
        load(st, at);
    }
    private void failed(PlaybackException e) {
        if (leaving) return;
        if (live) { retune(); return; }
        // the network blinked: carry on from the same spot rather than converting anything
        if (e != null && netTries < 3 && (e.errorCode == PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_FAILED || e.errorCode == PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_TIMEOUT)) {
            netTries++; final long at = position(); ui.postDelayed(() -> { if (!leaving) load(stage, at); }, 1500L * netTries); return;
        }
        help(stage == ORIGINAL ? (firstFrame || e != null && e.errorCode / 1000 == 5 ? SOUND : PICTURE) : stage + 1);
    }
    private int netTries = 0;

    // ---------- live TV ----------
    private int tuneTry = 0;
    private void tune(int attempt) {
        if (tuning != null) tuning.cancel();
        tuneTry = attempt; firstFrame = false; playedAt = Long.MAX_VALUE / 2;
        final JSONObject c = req.optJSONArray("channels").optJSONObject(channel);
        title.setText((c.optString("number") + "  " + c.optString("name")).trim());
        if (attempt == 0) { sub.setText(""); loadNow(c.optInt("id")); loadDvr(); }
        if (attempt > 2) { player.stop(); spin.setVisibility(View.GONE); message(c.optString("name") + " isn’t broadcasting right now.\nPress Up or Down for another channel."); return; }
        spin.setVisibility(View.VISIBLE);
        tuning = http.newCall(new Request.Builder().url(base + "/api/tv/channels/" + c.optInt("id") + "/play").build());
        tuning.enqueue(new Callback() {
            @Override public void onFailure(Call k, IOException e) { if (!k.isCanceled()) ui.postDelayed(() -> { if (!leaving && k == tuning) tune(attempt + 1); }, 800); }
            @Override public void onResponse(Call k, Response r) {
                try (Response x = r) {
                    if (!x.isSuccessful()) throw new IOException("HTTP " + x.code());
                    JSONObject j = new JSONObject(x.body().string());
                    boolean back = attempt == 2, hls = !back && "hls".equals(j.optString("type"));
                    MediaItem.Builder m = new MediaItem.Builder().setUri(base + (back ? j.optString("fallback") : j.optString("url")));
                    if (hls) m.setMimeType(MimeTypes.APPLICATION_M3U8);
                    ui.post(() -> { if (leaving || k != tuning) return; Log.i(TAG, "tune " + j.optString("name") + " try " + attempt); player.setMediaItem(m.build()); player.prepare(); player.play(); });
                } catch (Exception e) { onFailure(k, new IOException(e)); }
            }
        });
    }
    /** It stopped: start again if it had been fine for a while, otherwise try the next way. */
    private void retune() { boolean wasFine = firstFrame && System.currentTimeMillis() - since > 20000; tune(wasFine ? 0 : tuneTry + 1); }
    private long since = 0;
    private void loadNow(int id) {
        long n = System.currentTimeMillis();
        String name = req.optJSONArray("channels").optJSONObject(channel).optString("name");
        http.newCall(new Request.Builder().url(base + "/api/tv/guide?hours=1&limit=20&start=" + n + "&q=" + Uri.encode(name)).build()).enqueue(new Callback() {
            @Override public void onFailure(Call k, IOException e) {}
            @Override public void onResponse(Call k, Response r) {
                try (Response x = r) {
                    JSONArray l = new JSONObject(x.body().string()).optJSONArray("channels");
                    for (int i = 0; i < l.length(); i++) if (l.getJSONObject(i).optInt("id") == id) {
                        JSONArray p = l.getJSONObject(i).optJSONArray("programs"); if (p == null || p.length() == 0) return;
                        String s = "Now: " + p.getJSONObject(0).optString("title") + (p.length() > 1 ? "     Next: " + p.getJSONObject(1).optString("title") : "");
                        ui.post(() -> { if (req.optJSONArray("channels").optJSONObject(channel).optInt("id") == id) sub.setText(s); });
                    }
                } catch (Exception ignored) {}
            }
        });
    }
    private void zap(int d) {
        int n = req.optJSONArray("channels").length(); if (n == 0) return;
        channel = (channel + d + n) % n; dvr = null; record.setText("● Record"); note.setVisibility(View.GONE); showBar();
        if (tuning != null) tuning.cancel();
        JSONObject c = req.optJSONArray("channels").optJSONObject(channel);
        title.setText((c.optString("number") + "  " + c.optString("name")).trim()); sub.setText("");
        ui.removeCallbacks(tuneSoon); ui.postDelayed(tuneSoon, 350);     // holding the button skips quickly through channels
    }
    private final Runnable tuneSoon = () -> { if (!leaving) tune(0); };

    // ---------- position, seeking, saving your place ----------
    private long position() { return dragging ? target : offset + Math.max(0, player.getCurrentPosition()); }
    private long length() { long d = player.getDuration(); return stage == ORIGINAL && d != C.TIME_UNSET && d > 0 ? d : duration; }
    private void seekBy(long d) {
        long len = length();
        target = Math.max(0, position() + d); if (len > 0) target = Math.min(target, Math.max(0, len - 1000));
        dragging = true; draw(); showBar();
        ui.removeCallbacks(seekNow); ui.postDelayed(seekNow, stage == ORIGINAL ? 250 : 700);
    }
    private final Runnable seekNow = () -> {
        if (!dragging || leaving) return;
        dragging = false; long t = target; target = 0;
        if (stage == ORIGINAL) player.seekTo(t); else load(stage, t);
    };
    private void save(Runnable then) {
        if (live || player == null || !req.optString("url").isEmpty()) { if (then != null) then.run(); return; }
        double pos = (ended ? length() : position()) / 1000.0, len = length() / 1000.0;
        if (!ended && (stage == GAVE_UP || !firstFrame && req.optBoolean("hasVideo"))) { if (then != null) then.run(); return; }  // nothing was watched
        String j = String.format(Locale.US, "{\"position\":%.1f,\"duration\":%.1f}", pos, len);
        http.newCall(new Request.Builder().url(base + "/api/media/items/" + req.optInt("id") + "/progress").post(RequestBody.create(j, MediaType.parse("application/json"))).build()).enqueue(new Callback() {
            @Override public void onFailure(Call k, IOException e) { if (then != null) ui.post(then); }
            @Override public void onResponse(Call k, Response r) { r.close(); if (then != null) ui.post(then); }
        });
    }
    private final Runnable saver = new Runnable() { @Override public void run() { if (leaving) return; if (player.isPlaying()) save(null); ui.postDelayed(this, 10000); } };
    private final Runnable tick = new Runnable() { @Override public void run() {
        if (leaving) return;
        draw();
        // sound but no picture after a few seconds: get help instead of showing a black screen
        boolean wantsPicture = live ? player.getCurrentTracks().containsType(C.TRACK_TYPE_VIDEO) : req.optBoolean("hasVideo");
        if (!firstFrame && wantsPicture && player.isPlaying() && player.getCurrentPosition() - playedAt > 5000) { Log.w(TAG, "sound but no picture"); if (live) tune(Math.max(2, tuneTry + 1)); // straight to the server's repackaged stream
            else help(Math.max(PICTURE, stage + 1)); }
        ui.postDelayed(this, 500);
    } };

    /** Close the player and tell the JD page how it went. */
    private void leave() {
        if (leaving) return;
        save(null);
        leaving = true;
        ui.removeCallbacksAndMessages(null);
        if (tuning != null) tuning.cancel();
        JSONObject d = new JSONObject();
        try {
            d.put("kind", live ? "live" : "video").put("ended", ended);
            if (live) d.put("channel", req.optJSONArray("channels").optJSONObject(channel).optInt("id"));
        } catch (Exception ignored) {}
        setResult(RESULT_OK, new Intent().putExtra("done", d.toString()));
        player.release();
        finish();
    }
    @Override protected void onStop() {
        super.onStop();
        if (player == null || leaving || isChangingConfigurations()) return;
        // Home was pressed: save your place, then close all of JD so nothing keeps playing in the background
        player.pause();
        final Runnable bye = () -> { if (!leaving) { leaving = true; player.release(); finishAndRemoveTask(); new Handler(Looper.getMainLooper()).postDelayed(() -> android.os.Process.killProcess(android.os.Process.myPid()), 700); } };
        save(bye); ui.postDelayed(bye, 1500);
    }
    @Override protected void onDestroy() { ui.removeCallbacksAndMessages(null); if (player != null) player.release(); super.onDestroy(); }

    // ---------- recording what you're watching (the JD server records, so you can change channel or leave) ----------
    private TextView record;
    private JSONObject dvr;                      // {program, recording} for this channel
    private interface Got { void go(JSONObject j) throws Exception; }
    private void dvrCall(String method, String path, JSONObject body, Got ok) {
        Request.Builder q = new Request.Builder().url(base + "/api/dvr" + path);
        if (!"GET".equals(method)) q.method(method, body == null ? null : RequestBody.create(body.toString(), MediaType.parse("application/json")));
        http.newCall(q.build()).enqueue(new Callback() {
            @Override public void onFailure(Call k, IOException e) { if (!"GET".equals(method)) ui.post(() -> say("Couldn’t reach the JD server")); }
            @Override public void onResponse(Call k, Response r) {
                try (Response x = r) {
                    JSONObject j = new JSONObject(x.body().string());
                    if (!x.isSuccessful()) { if (!"GET".equals(method)) ui.post(() -> say(j.optString("error", "That didn’t work"))); return; }
                    ui.post(() -> { if (!leaving) try { ok.go(j); } catch (Exception e) { Log.w(TAG, "dvr", e); } });
                } catch (Exception ignored) {}       // a JD server older than 0.19 has no answer here: no Record button
            }
        });
    }
    private int channelId() { return req.optJSONArray("channels").optJSONObject(channel).optInt("id"); }
    private String clockAt(long t) { return android.text.format.DateFormat.getTimeFormat(this).format(new java.util.Date(t)); }
    private void say(String s) { android.widget.Toast.makeText(this, s, android.widget.Toast.LENGTH_LONG).show(); }
    private void loadDvr() {
        final int id = channelId();
        dvrCall("GET", "/now?channel=" + id, null, j -> {
            if (id != channelId()) return;
            dvr = j; JSONObject on = j.optJSONObject("recording");
            record.setText(on == null ? "● Record" : on.optBoolean("open") ? "■ Recording" : "■ Recording until " + clockAt(on.optLong("stop")));
            boolean was = record.getVisibility() == View.VISIBLE; record.setVisibility(View.VISIBLE);
            if (!was && bar.getVisibility() == View.VISIBLE) record.requestFocus();
        });
    }
    private void recordMenu() {
        if (dvr == null) return;
        final int id = channelId(); final JSONObject p = dvr.optJSONObject("program"), on = dvr.optJSONObject("recording");
        List<String> names = new ArrayList<>(); List<Runnable> go = new ArrayList<>();
        if (on != null) { names.add("Stop recording"); go.add(() -> dvrCall("DELETE", "/" + on.optInt("id"), null, j -> { say("Recording stopped. It’s in Live TV, Recordings"); loadDvr(); })); }
        if (p != null && (on == null || on.optBoolean("open"))) { names.add("Record until this show is over (" + clockAt(p.optLong("stop")) + ")"); go.add(() -> startRec(id, "show")); }
        if (p == null && on == null) { names.add("Record for 1 hour"); go.add(() -> startRec(id, "60")); }
        if (on == null || !on.optBoolean("open")) { names.add("Keep recording until I stop it"); go.add(() -> startRec(id, "stop")); }
        if (p != null && on == null) for (String mode : new String[]{ "new", "all" }) {
            names.add("new".equals(mode) ? "Record the series: new episodes only" : "Record the series: every episode");
            go.add(() -> { try { dvrCall("POST", "", new JSONObject().put("channelId", id).put("title", p.optString("title")).put("series", true).put("mode", mode), j -> { say(("new".equals(mode) ? "New episodes" : "Every episode") + " of “" + p.optString("title") + "” on this channel will be recorded"); loadDvr(); }); } catch (Exception ignored) {} });
        }
        names.add("Cancel"); go.add(() -> {});
        String head = p != null ? p.optString("title") : req.optJSONArray("channels").optJSONObject(channel).optString("name");
        new AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert).setTitle(head)
            .setItems(names.toArray(new String[0]), (d, w) -> go.get(w).run()).setOnDismissListener(d -> { if (!leaving) showBar(); }).show();
    }
    private void startRec(int id, String until) {
        try {
            dvrCall("POST", "/now", new JSONObject().put("channelId", id).put("until", until), j -> {
                Log.i(TAG, "recording " + j);
                say(j.optBoolean("open") ? "Recording until you stop it (8 hours at most). You can change channel or leave." : "Recording until " + clockAt(j.optLong("stop")) + ". You can change channel or leave.");
                loadDvr();
                ui.postDelayed(() -> dvrCall("GET", "/now?channel=" + id + "&job=" + j.optInt("id"), null, x -> { JSONObject s = x.optJSONObject("job"); if (s != null && "failed".equals(s.optString("status"))) { say("The recording didn’t work: " + s.optString("error")); loadDvr(); } }), 8000);
            });
        } catch (Exception ignored) {}
    }

    // ---------- the remote ----------
    @Override public boolean dispatchKeyEvent(KeyEvent e) {
        int k = e.getKeyCode();
        if (k == KeyEvent.KEYCODE_BUTTON_B) k = KeyEvent.KEYCODE_BACK;
        boolean down = e.getAction() == KeyEvent.ACTION_DOWN, first = down && e.getRepeatCount() == 0;
        boolean ok = k == KeyEvent.KEYCODE_DPAD_CENTER || k == KeyEvent.KEYCODE_ENTER || k == KeyEvent.KEYCODE_BUTTON_A || k == KeyEvent.KEYCODE_SPACE;
        boolean shown = bar.getVisibility() == View.VISIBLE, onButtons = shown && buttons.hasFocus();
        if (player == null || leaving) return super.dispatchKeyEvent(e);
        switch (k) {
            case KeyEvent.KEYCODE_BACK:
                if (!down) { if (shown && player.isPlaying()) hideBar(); else leave(); }
                return true;
            case KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE: if (first) toggle(); return true;
            case KeyEvent.KEYCODE_MEDIA_PLAY: if (first) player.play(); return true;
            case KeyEvent.KEYCODE_MEDIA_PAUSE: if (first) player.pause(); return true;
            case KeyEvent.KEYCODE_MEDIA_STOP: if (first) leave(); return true;
            case KeyEvent.KEYCODE_MEDIA_REWIND: if (down && !live) seekBy(-10000); return true;
            case KeyEvent.KEYCODE_MEDIA_FAST_FORWARD: if (down && !live) seekBy(30000); return true;
            case KeyEvent.KEYCODE_CHANNEL_UP: if (down && live) zap(1); return true;
            case KeyEvent.KEYCODE_CHANNEL_DOWN: if (down && live) zap(-1); return true;
        }
        if (live && k == KeyEvent.KEYCODE_DPAD_UP) { if (down) zap(-1); return true; }
        if (live && k == KeyEvent.KEYCODE_DPAD_DOWN) { if (down) zap(1); return true; }
        if (live && (k == KeyEvent.KEYCODE_MEDIA_RECORD || k == KeyEvent.KEYCODE_MENU)) { if (first) { showBar(); recordMenu(); } return true; }
        if (live && !onButtons) {
            if (ok) { if (first) { if (shown) hideBar(); else showBar(); } return true; }
        }
        if (!live && !onButtons) {
            int step = Math.min(4, 1 + e.getRepeatCount() / 8);           // hold to go faster
            if (k == KeyEvent.KEYCODE_DPAD_LEFT) { if (down) seekBy(-10000L * step); return true; }
            if (k == KeyEvent.KEYCODE_DPAD_RIGHT) { if (down) seekBy(30000L * step); return true; }
            if (ok) { if (first) toggle(); return true; }
            if (k == KeyEvent.KEYCODE_DPAD_UP) { if (down) showBar(); return true; }
            if (k == KeyEvent.KEYCODE_DPAD_DOWN) { if (down) { showBar(); for (int i = 0; i < buttons.getChildCount(); i++) if (buttons.getChildAt(i).getVisibility() == View.VISIBLE) { buttons.getChildAt(i).requestFocus(); break; } } return true; }
        }
        if (onButtons) { showBar(); if (k == KeyEvent.KEYCODE_DPAD_UP) { if (down) line.requestFocus(); return true; } }
        return super.dispatchKeyEvent(e);
    }
    private void toggle() { if (player.isPlaying()) player.pause(); else player.play(); showBar(); }

    // ---------- on-screen controls ----------
    private int dp(float v) { return Math.round(v * getResources().getDisplayMetrics().density); }
    private TextView text(float size, int color, boolean bold) {
        TextView t = new TextView(this); t.setTextSize(size); t.setTextColor(color); t.setSingleLine(true); t.setEllipsize(android.text.TextUtils.TruncateAt.END);
        if (bold) t.setTypeface(Typeface.DEFAULT_BOLD); return t;
    }
    private TextView button(String label, View.OnClickListener c) {
        TextView t = text(15, Color.WHITE, true); t.setText(label); t.setFocusable(true); t.setClickable(true); t.setPadding(dp(16), dp(8), dp(16), dp(8)); t.setOnClickListener(c);
        StateListDrawable bg = new StateListDrawable();
        GradientDrawable on = new GradientDrawable(); on.setColor(Color.WHITE); on.setCornerRadius(dp(8));
        GradientDrawable off = new GradientDrawable(); off.setColor(0x33FFFFFF); off.setCornerRadius(dp(8));
        bg.addState(new int[]{ android.R.attr.state_focused }, on); bg.addState(new int[]{}, off); t.setBackground(bg);
        t.setTextColor(new android.content.res.ColorStateList(new int[][]{ { android.R.attr.state_focused }, {} }, new int[]{ Color.BLACK, Color.WHITE }));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-2, -2); lp.rightMargin = dp(12); t.setLayoutParams(lp);
        return t;
    }
    private void build() {
        FrameLayout root = new FrameLayout(this); root.setBackgroundColor(Color.BLACK);
        view = new PlayerView(this); view.setUseController(false); view.setResizeMode(AspectRatioFrameLayout.RESIZE_MODE_FIT); view.setFocusable(false); view.setKeepScreenOn(true);
        root.addView(view, new FrameLayout.LayoutParams(-1, -1));
        view.setOnClickListener(v -> { if (bar.getVisibility() == View.VISIBLE) hideBar(); else showBar(); });
        spin = new ProgressBar(this); root.addView(spin, new FrameLayout.LayoutParams(dp(56), dp(56), Gravity.CENTER));
        note = text(20, Color.WHITE, false); note.setSingleLine(false); note.setGravity(Gravity.CENTER); note.setVisibility(View.GONE); root.addView(note, new FrameLayout.LayoutParams(-1, -2, Gravity.CENTER));

        bar = new LinearLayout(this); bar.setOrientation(LinearLayout.VERTICAL); bar.setPadding(dp(48), dp(56), dp(48), dp(32));
        bar.setBackground(new GradientDrawable(GradientDrawable.Orientation.BOTTOM_TOP, new int[]{ 0xF2000000, 0xB3000000, 0x00000000 }));
        title = text(26, Color.WHITE, true); bar.addView(title);
        sub = text(16, 0xFFC9D1DE, false); bar.addView(sub);
        line = new SeekLine(this); line.setFocusable(true);
        LinearLayout.LayoutParams l1 = new LinearLayout.LayoutParams(-1, dp(24)); l1.topMargin = dp(8);
        bar.addView(line, l1);
        LinearLayout row = new LinearLayout(this); row.setGravity(Gravity.CENTER_VERTICAL);
        state = text(15, 0xFFC9D1DE, false); time = text(15, Color.WHITE, true);
        row.addView(time, new LinearLayout.LayoutParams(0, -2, 1)); row.addView(state);
        bar.addView(row);
        buttons = new LinearLayout(this);
        buttons.addView(button("Subtitles", v -> pick(C.TRACK_TYPE_TEXT, "Subtitles")));
        buttons.addView(button("Audio", v -> pick(C.TRACK_TYPE_AUDIO, "Audio")));
        buttons.addView(button("Start over", v -> { target = 0; dragging = true; ui.post(seekNow); line.requestFocus(); }));
        record = button("● Record", v -> recordMenu()); record.setVisibility(View.GONE); buttons.addView(record);
        LinearLayout.LayoutParams l2 = new LinearLayout.LayoutParams(-1, -2); l2.topMargin = dp(12);
        bar.addView(buttons, l2);
        root.addView(bar, new FrameLayout.LayoutParams(-1, -2, Gravity.BOTTOM));
        setContentView(root);
        root.setSystemUiVisibility(View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
        title.setText(req.optString("title")); sub.setText(req.optString("sub")); sub.setVisibility(live || !req.optString("sub").isEmpty() ? View.VISIBLE : View.GONE);
        if (live) { line.setVisibility(View.GONE); row.setVisibility(View.GONE); buttons.getChildAt(2).setVisibility(View.GONE); }
    }
    private void message(String s) { note.setText(s); note.setVisibility(View.VISIBLE); spin.setVisibility(View.GONE); }
    private final Runnable hide = this::hideBar;
    private void showBar() {
        if (bar.getVisibility() != View.VISIBLE) { bar.setVisibility(View.VISIBLE); if (!live) line.requestFocus(); else { record.requestFocus(); if (dvr != null) loadDvr(); } }
        Tracks t = player == null ? Tracks.EMPTY : player.getCurrentTracks();
        buttons.getChildAt(0).setVisibility(count(t, C.TRACK_TYPE_TEXT) > 0 ? View.VISIBLE : View.GONE);
        buttons.getChildAt(1).setVisibility(count(t, C.TRACK_TYPE_AUDIO) > 1 ? View.VISIBLE : View.GONE);
        draw(); hideSoon();
    }
    private void hideSoon() { ui.removeCallbacks(hide); if (player != null && player.isPlaying()) ui.postDelayed(hide, live ? 7000 : 4000); }
    private void hideBar() { ui.removeCallbacks(hide); bar.setVisibility(View.GONE); }
    private void draw() { if (live || bar.getVisibility() != View.VISIBLE) return; long p = position(), n = length(); time.setText(clock(p) + " / " + clock(n)); line.set(p, offset + player.getBufferedPosition(), n); }
    private static String clock(long ms) { long s = ms / 1000; return s >= 3600 ? String.format(Locale.US, "%d:%02d:%02d", s / 3600, s / 60 % 60, s % 60) : String.format(Locale.US, "%d:%02d", s / 60, s % 60); }
    private static int count(Tracks t, int type) { int n = 0; for (Tracks.Group g : t.getGroups()) if (g.getType() == type) for (int i = 0; i < g.length; i++) if (g.isTrackSupported(i)) n++; return n; }

    private void pick(int type, String head) {
        List<TrackSelectionOverride> on = new ArrayList<>(); List<String> names = new ArrayList<>(); int sel = 0;
        if (type == C.TRACK_TYPE_TEXT) { on.add(null); names.add("Off"); }
        for (Tracks.Group g : player.getCurrentTracks().getGroups()) if (g.getType() == type) for (int i = 0; i < g.length; i++) if (g.isTrackSupported(i)) {
            Format f = g.getTrackFormat(i);
            String lang = f.language == null || f.language.isEmpty() ? "" : new Locale(f.language).getDisplayLanguage();
            String n = f.label != null && !f.label.isEmpty() ? f.label : !lang.isEmpty() ? lang : head + " " + (names.size() + (type == C.TRACK_TYPE_TEXT ? 0 : 1));
            if (g.isTrackSelected(i)) sel = on.size();
            on.add(new TrackSelectionOverride(g.getMediaTrackGroup(), i)); names.add(n);
        }
        new AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert).setTitle(head).setSingleChoiceItems(names.toArray(new String[0]), sel, (d, w) -> {
            androidx.media3.common.TrackSelectionParameters.Builder p = player.getTrackSelectionParameters().buildUpon().clearOverridesOfType(type).setTrackTypeDisabled(type, on.get(w) == null);
            if (on.get(w) != null) p.addOverride(on.get(w));
            player.setTrackSelectionParameters(p.build()); d.dismiss(); showBar();
        }).show();
    }

    /** The progress line: played, buffered, and a knob when it's selected. */
    private static class SeekLine extends View {
        private final Paint p = new Paint(Paint.ANTI_ALIAS_FLAG); private long pos, buf, len;
        SeekLine(Context c) { super(c); if (android.os.Build.VERSION.SDK_INT >= 26) setDefaultFocusHighlightEnabled(false); }
        void set(long a, long b, long n) { pos = a; buf = b; len = n; invalidate(); }
        @Override protected void onDraw(Canvas c) {
            float d = getResources().getDisplayMetrics().density, h = isFocused() ? 3 * d : 2 * d, y = getHeight() / 2f, r = 8 * d, w = getWidth() - 2 * r, x = len > 0 ? Math.min(1f, (float) pos / len) * w : 0, b = len > 0 ? Math.min(1f, (float) buf / len) * w : 0;
            p.setColor(0x40FFFFFF); c.drawRoundRect(r, y - h, r + w, y + h, h, h, p);
            p.setColor(0x66FFFFFF); c.drawRoundRect(r, y - h, r + b, y + h, h, h, p);
            p.setColor(0xFF4FD1C5); c.drawRoundRect(r, y - h, r + x, y + h, h, h, p);
            if (isFocused()) { p.setColor(Color.WHITE); c.drawCircle(r + x, y, r, p); }
        }
        @Override protected void onFocusChanged(boolean g, int d, android.graphics.Rect r) { super.onFocusChanged(g, d, r); invalidate(); }
    }
}
