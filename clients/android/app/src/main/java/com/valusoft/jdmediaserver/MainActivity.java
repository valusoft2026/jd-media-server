package com.valusoft.jdmediaserver;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.Bundle;
import android.view.KeyEvent;
import android.view.View;
import android.view.WindowManager;
import android.net.http.SslError;
import android.webkit.JavascriptInterface;
import android.webkit.SslErrorHandler;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLContext;
import javax.net.ssl.TrustManager;
import javax.net.ssl.X509TrustManager;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.net.URL;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

/**
 * JD Media Server for Fire TV / Android TV / Android: opens your JD server full screen.
 * First run looks for JD on the home network (or you type its address); it's remembered.
 * The remote's D-pad, OK, Back, Play/Pause and a game controller all work in JD.
 * Streaming services (Netflix etc.) open in their own TV app.
 */
public class MainActivity extends Activity {
    private WebView web;
    private FrameLayout root;
    private View fullView;
    private WebChromeClient.CustomViewCallback fullCb;
    private SharedPreferences prefs;
    private long lastBack = 0;
    private WebChromeClient chrome;
    private boolean handedOff = false;   // we opened another app (Netflix, a link) on purpose: don't close behind it

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        prefs = getSharedPreferences("jd", MODE_PRIVATE);
        if ((getApplicationInfo().flags & android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0) WebView.setWebContentsDebuggingEnabled(true);   // test builds only
        root = new FrameLayout(this);
        web = new WebView(this);
        // keep the page's renderer at high priority, no overscroll glow (a forced hardware layer made videos black and scrolling slow)
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        if (Build.VERSION.SDK_INT >= 26) web.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false);
        root.addView(web, new FrameLayout.LayoutParams(-1, -1));
        setContentView(root);
        immersive();

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        s.setUserAgentString(s.getUserAgentString() + " JDApp/" + version() + (isTv() ? " JDTV" : ""));
        android.webkit.CookieManager.getInstance().setAcceptThirdPartyCookies(web, true);

        web.addJavascriptInterface(new Native(), "JDNative");
        web.addJavascriptInterface(new Setup(), "JDSetup");
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                String u = r.getUrl().toString();
                java.util.regex.Matcher g = java.util.regex.Pattern.compile("^/play/(\\d+)$").matcher(String.valueOf(r.getUrl().getPath()));
                if (g.find() && known(u) && r.getUrl().getQueryParameter("web") == null && nativeGames()) {     // games run in the app's own emulator (see native.js)
                    v.evaluateJavascript("window.JDMedia&&JDMedia.nativeGame?JDMedia.nativeGame(" + g.group(1) + "," + "1".equals(r.getUrl().getQueryParameter("resume")) + "):(location.href='/play/" + g.group(1) + "?web=1')", null);
                    return true;
                }
                if (u.startsWith("file:") || known(u)) return false;
                if (u.contains("accounts.spotify.com") || u.contains("/music-callback")) return false;
                openExternal(u);
                return true;
            }
            // your own JD server's home-network https uses its own certificate: accept it for your saved servers only
            @Override public void onReceivedSslError(WebView v, SslErrorHandler h, SslError err) {
                if (ownOrigin(err.getUrl())) h.proceed(); else h.cancel();
            }
            @Override public boolean onRenderProcessGone(WebView v, android.webkit.RenderProcessGoneDetail d) {
                recreate(); return true;   // the TV reclaimed the page's memory: start fresh instead of a blank screen
            }
            @Override public void onPageFinished(WebView v, String u) { if (u.startsWith("http") && known(u)) v.evaluateJavascript(asset("native.js"), null); }
            @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
                if (r.isForMainFrame() && !r.getUrl().toString().startsWith("file:"))
                    setup("Couldn’t reach " + prefs.getString("server", "the server") + ". Is it on, and is this device on the same network?");
            }
        });
        androidx.core.content.ContextCompat.registerReceiver(this, gameClosed, new android.content.IntentFilter(EmuActivity.CLOSED), androidx.core.content.ContextCompat.RECEIVER_NOT_EXPORTED);
        web.setWebChromeClient(chrome = new WebChromeClient() {
            @Override public void onShowCustomView(View v, CustomViewCallback cb) {   // video / game full screen
                fullView = v; fullCb = cb; root.addView(v, new FrameLayout.LayoutParams(-1, -1)); web.setVisibility(View.GONE); immersive();
            }
            @Override public void onHideCustomView() {
                if (fullView == null) return;
                root.removeView(fullView); fullView = null; web.setVisibility(View.VISIBLE); if (fullCb != null) fullCb.onCustomViewHidden(); fullCb = null;
            }
        });
        new Thread(this::checkUpdate).start();
        String srv = prefs.getString("server", "");
        if (srv.isEmpty()) setup(""); else new Thread(() -> { String u = secure(srv); if (!u.equals(srv)) remember(u); runOnUiThread(() -> web.loadUrl(u)); }).start();
    }
    private static String origin(String u) { try { Uri x = Uri.parse(u); return x.getScheme() + "://" + x.getHost() + ":" + x.getPort(); } catch (Exception e) { return ""; } }
    private boolean ownOrigin(String u) {
        String o = origin(u);
        try { JSONArray l = new JSONArray(prefs.getString("servers", "[]")); for (int i = 0; i < l.length(); i++) if (origin(l.getJSONObject(i).optString("url")).equals(o)) return true; } catch (Exception ignored) {}
        return origin(prefs.getString("server", "")).equals(o);
    }
    /** Streamed games and voice chat need https: at home JD also answers on https://<server>:8443. */
    private String secure(String url) {
        try { Uri x = Uri.parse(url); if (!"http".equals(x.getScheme())) return url; String s = "https://" + x.getHost() + ":8443"; return check(s, 2500) != null ? s : url; } catch (Exception e) { return url; }
    }
    private void remember(String u) {
        try {
            JSONArray old = new JSONArray(prefs.getString("servers", "[]")), list = new JSONArray();
            list.put(new JSONObject().put("url", u));
            for (int i = 0; i < old.length() && list.length() < 12; i++) if (!old.getJSONObject(i).optString("url").equals(u)) list.put(old.getJSONObject(i));
            prefs.edit().putString("server", u).putString("servers", list.toString()).apply();
        } catch (Exception ignored) {}
    }

    private boolean known(String u) {
        try { JSONArray l = new JSONArray(prefs.getString("servers", "[]")); for (int i = 0; i < l.length(); i++) if (u.startsWith(l.getJSONObject(i).optString("url", "\u0000"))) return true; } catch (Exception ignored) {}
        if (u.matches("^https?://[^/]+/(lobby|play|party-play|ejs|api/party|streamplay|stream)/.*")) return true; // a friend's lobby on their server
        String s = prefs.getString("server", ""); return !s.isEmpty() && u.startsWith(s);
    }
    private boolean isTv() { return getPackageManager().hasSystemFeature(PackageManager.FEATURE_LEANBACK) || getPackageManager().hasSystemFeature("amazon.hardware.fire_tv"); }
    private String version() { try { return getPackageManager().getPackageInfo(getPackageName(), 0).versionName; } catch (Exception e) { return "1"; } }
    private void immersive() {
        getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
    }
    @Override public void onWindowFocusChanged(boolean f) { super.onWindowFocusChanged(f); if (f) immersive(); }

    private void setup(String msg) {
        runOnUiThread(() -> web.loadUrl("file:///android_asset/setup.html?msg=" + Uri.encode(msg) + "&last=" + Uri.encode(prefs.getString("server", "")) + "&v=" + Uri.encode(version())));
    }
    private void openExternal(String url) {
        handedOff = true;
        try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); } catch (ActivityNotFoundException ignored) {}
    }

    // ---- remote control ----
    /** A game (or a lobby) is showing inside the web page. */
    private boolean onGamePage() {
        String u = web.getUrl(); if (u == null || !u.startsWith("http")) return false;
        String p = String.valueOf(Uri.parse(u).getPath());
        return p.startsWith("/play/") || p.startsWith("/lobby/") || p.startsWith("/streamplay") || p.startsWith("/party-play");
    }
    /** Some retro controllers have no B as far as Android knows: theirs arrives as Back. */
    static boolean backIsB(android.view.InputDevice d) {
        if (d == null || (d.getSources() & android.view.InputDevice.SOURCE_GAMEPAD) != android.view.InputDevice.SOURCE_GAMEPAD) return false;
        boolean[] h = d.hasKeys(KeyEvent.KEYCODE_BUTTON_A, KeyEvent.KEYCODE_BUTTON_B);
        return h[0] && !h[1];
    }
    @Override
    public boolean dispatchKeyEvent(KeyEvent e) {
        int k = e.getKeyCode();
        boolean game = onGamePage();
        if (game && (k == KeyEvent.KEYCODE_BUTTON_B || k == KeyEvent.KEYCODE_BACK && backIsB(e.getDevice()))) {      // B belongs to the game
            super.dispatchKeyEvent(k == KeyEvent.KEYCODE_BUTTON_B ? e : new KeyEvent(e.getDownTime(), e.getEventTime(), e.getAction(), KeyEvent.KEYCODE_BUTTON_B, e.getRepeatCount(), e.getMetaState(), e.getDeviceId(), e.getScanCode(), e.getFlags(), e.getSource()));
            return true;                       // handled either way: Android would otherwise turn B into Back
        }
        if (game && k == KeyEvent.KEYCODE_BACK && fullView == null) {
            if (e.getAction() != KeyEvent.ACTION_UP) return true;
            // the page opens its own menu; if it has none, Back twice goes back to JD (never out of the app)
            web.evaluateJavascript("(function(){return !document.dispatchEvent(new CustomEvent('nav:back',{cancelable:true}))})()", (r) -> {
                if ("true".equals(r)) return;
                long now = System.currentTimeMillis();
                if (now - lastBack < 2500) { lastBack = 0; web.loadUrl(prefs.getString("server", "")); }
                else { android.widget.Toast.makeText(this, "Press Back again to leave", android.widget.Toast.LENGTH_SHORT).show(); lastBack = now; }
            });
            return true;
        }
        if (k == KeyEvent.KEYCODE_BACK || k == KeyEvent.KEYCODE_BUTTON_B) {
            if (e.getAction() != KeyEvent.ACTION_UP) return true;
            if (fullView != null) { chrome.onHideCustomView(); return true; }
            if (web.getUrl() != null && web.getUrl().startsWith("file:")) {
                if (!prefs.getString("server", "").isEmpty()) web.loadUrl(prefs.getString("server", "")); else quit();
                return true;
            }
            // JD handles Back itself (closes menus, goes up a level); on the home screen, Back twice leaves the app
            web.evaluateJavascript("(function(){var h=location.hash||'#/';document.dispatchEvent(new CustomEvent('nav:back'));return h;})()", (h) -> {
                boolean home = h == null || h.equals("\"#/\"") || h.equals("\"\"") || h.equals("\"#\"");
                long now = System.currentTimeMillis();
                if (home) { if (now - lastBack < 2500) quit(); else android.widget.Toast.makeText(this, "Press Back again to leave JD", android.widget.Toast.LENGTH_SHORT).show(); lastBack = now; }
            });
            return true;
        }
        if (!game && e.getRepeatCount() > 0 && (k == KeyEvent.KEYCODE_DPAD_CENTER || k == KeyEvent.KEYCODE_ENTER || k == KeyEvent.KEYCODE_BUTTON_A)) return true;      // OK held down is one press, not a stream of them
        if (k == KeyEvent.KEYCODE_MENU && e.getAction() == KeyEvent.ACTION_UP && e.isLongPress()) { setup(""); return true; }
        return super.dispatchKeyEvent(e);
    }
    @Override public boolean onKeyLongPress(int k, KeyEvent e) { if (k == KeyEvent.KEYCODE_MENU) { setup(""); return true; } return super.onKeyLongPress(k, e); }

    // ---- what the JD web app can ask of this app ----
    class Native {
        @JavascriptInterface public String platform() { return isTv() ? "firetv" : "android"; }
        /** Open a streaming service's own app (e.g. Netflix on Fire TV); falls back to the web address. */
        @JavascriptInterface public void openApp(String pkg, String url) { openApp(pkg, url, ""); }
        @JavascriptInterface public void openApp(String pkg, String url, String name) {
            runOnUiThread(() -> {
                Intent i = launchFor(pkg);
                if (i == null) i = launchByName(name);   // Fire TV / Android TV builds of an app sometimes use another package name
                if (i != null) { handedOff = true; i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK); startActivity(i); }
                else if (url != null && !url.isEmpty()) openExternal(url);
            });
        }
        @JavascriptInterface public void openWeb(String url) { if (url != null && url.matches("^https?://.*")) openExternal(url); }
        @JavascriptInterface public void openWeb(String url, String opts) { openWeb(url); }
        /** Play in the app's own player instead of the web page (see assets/native.js). */
        @JavascriptInterface public void playVideo(String json) { play(json); }
        @JavascriptInterface public void playLive(String json) { play(json); }
        @JavascriptInterface public String gameSystems() { return EmuActivity.systems(); }
        @JavascriptInterface public void playGame(String json) { open(json, EmuActivity.class); }
        /** A text box was opened with a controller: bring up the keyboard. */
        @JavascriptInterface public void keyboard() { runOnUiThread(() -> { web.requestFocus(); android.view.inputmethod.InputMethodManager m = (android.view.inputmethod.InputMethodManager) getSystemService(INPUT_METHOD_SERVICE); if (m != null) m.showSoftInput(web, 0); }); }
        @JavascriptInterface public void changeServer() { setup(""); }
    }

    private static final int PLAYER = 7;
    private String playerDone = null, gameJson = null;
    private long gameAt = 0;
    private final android.content.BroadcastReceiver gameClosed = new android.content.BroadcastReceiver() { @Override public void onReceive(android.content.Context c, Intent i) { quit(); } };
    private void play(String json) { open(json, PlayerActivity.class); }
    /** On a TV, or with a controller connected. (A phone without one keeps the web player and its touch buttons.) */
    private boolean nativeGames() {
        if (isTv()) return true;
        for (int d : android.view.InputDevice.getDeviceIds()) { android.view.InputDevice x = android.view.InputDevice.getDevice(d); if (x != null && !x.isVirtual() && (x.getSources() & android.view.InputDevice.SOURCE_GAMEPAD) == android.view.InputDevice.SOURCE_GAMEPAD) return true; }
        return false;
    }
    private void open(String json, Class<?> screen) {
        runOnUiThread(() -> {
            String page = web.getUrl();
            if (page == null || !page.startsWith("http") || !known(page)) return;   // only your JD server may start the player
            Uri x = Uri.parse(page);
            String base = x.getScheme() + "://" + x.getEncodedAuthority();
            handedOff = true;
            if (screen == PlayerActivity.class) PlayerActivity.request = json;
            gameJson = screen == EmuActivity.class ? json : null; gameAt = android.os.SystemClock.elapsedRealtime();
            startActivityForResult(new Intent(this, screen).putExtra("base", base).putExtra("request", screen == EmuActivity.class ? json : null)
                .putExtra("cookie", android.webkit.CookieManager.getInstance().getCookie(base)), PLAYER);
        });
    }
    @Override protected void onActivityResult(int req, int res, Intent d) {
        super.onActivityResult(req, res, d);
        if (req != PLAYER) return;
        if (d != null) playerDone = d.getStringExtra("done");
        else if (gameJson != null) {      // the emulator crashed: it has its own process, so JD is still here. Early on: try the web player instead
            try { JSONObject g = new JSONObject(gameJson); playerDone = new JSONObject().put("kind", "game").put("id", g.optInt("id")).put("resume", g.optBoolean("resume"))
                .put("failed", android.os.SystemClock.elapsedRealtime() - gameAt < 40000).toString(); } catch (Exception ignored) {}
        }
        gameJson = null;
    }
    private String asset(String name) {
        try (InputStream in = getAssets().open(name)) { ByteArrayOutputStream o = new ByteArrayOutputStream(); byte[] b = new byte[8192]; int n; while ((n = in.read(b)) > 0) o.write(b, 0, n); return o.toString("UTF-8"); } catch (Exception e) { return ""; }
    }

    // known TV-box package names for each service (first one installed wins)
    private static final String[][] ALT = {
        {"com.netflix.ninja", "com.netflix.mediaclient"},
        {"com.amazon.avod", "com.amazon.firebat", "com.amazon.avod.thirdpartyclient"},
        {"com.disney.disneyplus", "com.disney.disneyplus.prod"},
        {"com.wbd.stream", "com.hbo.hbonow", "com.hbo.max.android.tv"},
        {"com.hulu.plus", "com.hulu.livingroomplus"},
        {"com.google.android.youtube.tv", "com.amazon.firetv.youtube", "com.google.android.youtube"},
        {"com.cbs.ott", "com.cbs.app"},
        {"com.peacocktv.peacockandroid", "com.peacock.peacocktv"},
        {"com.apple.atve.amazon.appletv", "com.apple.atve.androidtv.appletv"},
        {"tv.pluto.android"}, {"com.tubitv"}, {"com.sling"}, {"com.espn.score_center", "com.espn.gtv"}
    };
    private Intent launchOne(String pkg) {
        if (pkg == null || pkg.isEmpty()) return null;
        PackageManager pm = getPackageManager();
        Intent i = null;
        try { i = pm.getLeanbackLaunchIntentForPackage(pkg); } catch (Exception ignored) {}
        if (i == null) try { i = pm.getLaunchIntentForPackage(pkg); } catch (Exception ignored) {}
        return i;
    }
    private Intent launchFor(String pkg) {
        Intent i = launchOne(pkg);
        if (i != null) return i;
        for (String[] g : ALT) for (String p : g) if (p.equals(pkg)) { for (String q : g) { i = launchOne(q); if (i != null) return i; } }
        return null;
    }
    /** Last resort: an installed TV/launcher app whose name matches the service (e.g. "Netflix"). */
    private Intent launchByName(String name) {
        if (name == null || name.trim().isEmpty()) return null;
        String want = name.toLowerCase().replaceAll("[^a-z0-9]", "");
        PackageManager pm = getPackageManager();
        for (String cat : new String[]{ Intent.CATEGORY_LEANBACK_LAUNCHER, Intent.CATEGORY_LAUNCHER }) {
            try {
                for (android.content.pm.ResolveInfo r : pm.queryIntentActivities(new Intent(Intent.ACTION_MAIN).addCategory(cat), 0)) {
                    String label = String.valueOf(r.loadLabel(pm)).toLowerCase().replaceAll("[^a-z0-9]", "");
                    if (!label.isEmpty() && (label.equals(want) || label.startsWith(want) || want.startsWith(label)) && !r.activityInfo.packageName.equals(getPackageName()))
                        return new Intent(Intent.ACTION_MAIN).addCategory(cat).setClassName(r.activityInfo.packageName, r.activityInfo.name);
                }
            } catch (Exception ignored) {}
        }
        return null;
    }

    // ---- setup screen: find JD on the network, or check a typed address ----
    class Setup {
        @JavascriptInterface public String scan() {
            JSONArray out = new JSONArray();
            try {
                List<String> bases = new ArrayList<>();
                for (NetworkInterface n : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                    if (!n.isUp() || n.isLoopback()) continue;
                    for (InetAddress a : Collections.list(n.getInetAddresses())) {
                        if (!(a instanceof Inet4Address) || !a.isSiteLocalAddress()) continue;
                        String ip = a.getHostAddress(); String pre = ip.substring(0, ip.lastIndexOf('.'));
                        if (!bases.contains(pre)) bases.add(pre);
                    }
                }
                ExecutorService pool = Executors.newFixedThreadPool(48);
                List<Future<JSONObject>> jobs = new ArrayList<>();
                for (String pre : bases) for (int i = 1; i < 255; i++) { final String u = "http://" + pre + "." + i + ":8484"; jobs.add(pool.submit(() -> check(u, 700))); }
                for (Future<JSONObject> f : jobs) { try { JSONObject r = f.get(4, TimeUnit.SECONDS); if (r != null) out.put(r); } catch (Exception ignored) {} }
                pool.shutdownNow();
            } catch (Exception ignored) {}
            return out.toString();
        }
        @JavascriptInterface public String probe(String addr) {
            String u = addr.trim();
            if (!u.matches("^https?://.*")) u = "http://" + u + (u.matches(".*:\\d+$") ? "" : ":8484");
            JSONObject r = check(u, 4000);
            return r == null ? "null" : r.toString();
        }
        @JavascriptInterface public void use(String url) { use(url, ""); }
        /** Remember this server (yours, or one you were invited to) and open it — or the lobby link you pasted. */
        @JavascriptInterface public void use(String url, String open) {
            final String u0 = url.replaceAll("/+$", "");
            final String rest = open != null && open.startsWith(u0) ? open.substring(u0.length()) : "";
            new Thread(() -> { String u = secure(u0); remember(u); runOnUiThread(() -> web.loadUrl(u + rest)); }).start();
        }
        @JavascriptInterface public String saved() { return prefs.getString("servers", "[]"); }
        @JavascriptInterface public String forget(String url) {
            try { JSONArray old = new JSONArray(prefs.getString("servers", "[]")), list = new JSONArray(); for (int i = 0; i < old.length(); i++) if (!old.getJSONObject(i).optString("url").equals(url)) list.put(old.getJSONObject(i)); prefs.edit().putString("servers", list.toString()).apply(); } catch (Exception ignored) {}
            return prefs.getString("servers", "[]");
        }
    }
    private JSONObject check(String base, int timeout) {
        try {
            HttpURLConnection c = (HttpURLConnection) new URL(base.replaceAll("/+$", "") + "/api/core/profiles").openConnection();
            if (c instanceof HttpsURLConnection && base.matches("^https://(10\\.|192\\.168\\.|172\\.(1[6-9]|2\\d|3[01])\\.).*")) {   // home server's own certificate
                SSLContext sc = SSLContext.getInstance("TLS");
                sc.init(null, new TrustManager[]{ new X509TrustManager() {
                    public void checkClientTrusted(java.security.cert.X509Certificate[] a, String b) {}
                    public void checkServerTrusted(java.security.cert.X509Certificate[] a, String b) {}
                    public java.security.cert.X509Certificate[] getAcceptedIssuers() { return new java.security.cert.X509Certificate[0]; } } }, null);
                ((HttpsURLConnection) c).setSSLSocketFactory(sc.getSocketFactory());
                ((HttpsURLConnection) c).setHostnameVerifier((h, ss) -> true);
            }
            c.setConnectTimeout(timeout); c.setReadTimeout(timeout); c.setRequestProperty("User-Agent", "JD-App");
            if (c.getResponseCode() != 200) return null;
            InputStream in = c.getInputStream(); ByteArrayOutputStream bo = new ByteArrayOutputStream(); byte[] buf = new byte[4096]; int n;
            while ((n = in.read(buf)) > 0 && bo.size() < 20000) bo.write(buf, 0, n);
            JSONObject j = new JSONObject(bo.toString("UTF-8"));
            JSONArray users = j.optJSONArray("users");
            if (users == null) return null;
            return new JSONObject().put("url", base.replaceAll("/+$", "")).put("people", users.length());
        } catch (Exception e) { return null; }
    }

    // ---- updates: new versions come from the GitHub release; the app offers them itself ----
    private static final String RELEASE = "https://api.github.com/repos/valusoft2026/jd-media-server/releases/tags/app-v1.0.0";
    private static int[] ver(String v) { String[] p = v.split("\\."); int[] r = new int[3]; for (int i = 0; i < 3 && i < p.length; i++) try { r[i] = Integer.parseInt(p[i].replaceAll("\\D", "")); } catch (Exception ignored) {} return r; }
    private static boolean newer(String a, String b) { int[] x = ver(a), y = ver(b); for (int i = 0; i < 3; i++) if (x[i] != y[i]) return x[i] > y[i]; return false; }
    private void checkUpdate() {
        try {
            HttpURLConnection c = (HttpURLConnection) new URL(RELEASE).openConnection();
            c.setConnectTimeout(6000); c.setReadTimeout(8000); c.setRequestProperty("User-Agent", "JD-App"); c.setRequestProperty("Accept", "application/vnd.github+json");
            if (c.getResponseCode() != 200) return;
            InputStream in = c.getInputStream(); ByteArrayOutputStream bo = new ByteArrayOutputStream(); byte[] buf = new byte[8192]; int n;
            while ((n = in.read(buf)) > 0) bo.write(buf, 0, n);
            JSONArray assets = new JSONObject(bo.toString("UTF-8")).optJSONArray("assets");
            String best = version(), url = null;
            for (int i = 0; assets != null && i < assets.length(); i++) {
                JSONObject a = assets.getJSONObject(i);
                java.util.regex.Matcher m = java.util.regex.Pattern.compile("^JD-Media-Server-App-(\\d+\\.\\d+\\.\\d+)\\.apk$").matcher(a.optString("name"));
                if (m.find() && newer(m.group(1), best)) { best = m.group(1); url = a.optString("browser_download_url"); }
            }
            if (url == null || best.equals(prefs.getString("skipUpdate", ""))) return;
            final String v = best, u = url;
            runOnUiThread(() -> new android.app.AlertDialog.Builder(this)
                .setTitle("Update available").setMessage("JD Media Server " + v + " is ready (you have " + version() + ").")
                .setPositiveButton("Update now", (d, w) -> new Thread(() -> install(u)).start())
                .setNeutralButton("Not now", null)
                .setNegativeButton("Skip this version", (d, w) -> prefs.edit().putString("skipUpdate", v).apply())
                .show());
        } catch (Exception ignored) {}
    }
    private void install(String url) {
        runOnUiThread(() -> android.widget.Toast.makeText(this, "Downloading the update…", android.widget.Toast.LENGTH_LONG).show());
        try {
            java.io.File f = new java.io.File(getCacheDir(), "update.apk");
            String u = url;
            for (int hop = 0; hop < 5; hop++) {   // GitHub hands the file over through a redirect
                HttpURLConnection c = (HttpURLConnection) new URL(u).openConnection();
                c.setInstanceFollowRedirects(false); c.setConnectTimeout(10000); c.setReadTimeout(30000); c.setRequestProperty("User-Agent", "JD-App");
                int code = c.getResponseCode();
                if (code >= 300 && code < 400) { u = c.getHeaderField("Location"); continue; }
                if (code != 200) throw new Exception("HTTP " + code);
                try (InputStream in = c.getInputStream(); java.io.FileOutputStream out = new java.io.FileOutputStream(f)) { byte[] buf = new byte[65536]; int n; while ((n = in.read(buf)) > 0) out.write(buf, 0, n); }
                break;
            }
            runOnUiThread(() -> {
                if (Build.VERSION.SDK_INT >= 26 && !getPackageManager().canRequestPackageInstalls()) {
                    android.widget.Toast.makeText(this, "Allow JD Media Server to install updates, then choose Update again", android.widget.Toast.LENGTH_LONG).show();
                    handedOff = true;
                    try { startActivity(new Intent(android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getPackageName()))); } catch (Exception ignored) {}
                    return;
                }
                Intent i = new Intent(Intent.ACTION_VIEW);
                Uri uri = Build.VERSION.SDK_INT >= 24 ? Uri.parse("content://" + getPackageName() + ".update/update.apk") : Uri.fromFile(f);
                if (Build.VERSION.SDK_INT < 24) f.setReadable(true, false);
                i.setDataAndType(uri, "application/vnd.android.package-archive").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                handedOff = true;
                startActivity(i);
            });
        } catch (Exception e) {
            runOnUiThread(() -> android.widget.Toast.makeText(this, "Update download failed — try again later", android.widget.Toast.LENGTH_LONG).show());
        }
    }

    @Override protected void onResume() { super.onResume(); handedOff = false; web.onResume(); web.resumeTimers(); immersive();
        if (playerDone != null) { String j = playerDone; playerDone = null; web.evaluateJavascript("window.JDMedia&&JDMedia.nativeDone&&JDMedia.nativeDone(" + j + ")", null); web.requestFocus(); }
    }
    /** The page lost or got back the controller: whatever was held down doesn't count any more. */
    private void letGo() { if (web != null) web.evaluateJavascript("window.dispatchEvent(new Event('blur'))", null); }
    @Override protected void onPause() { letGo(); web.onPause(); super.onPause(); }
    /** Home button / switching away closes JD completely (no music, games or streams left running in the background),
     *  except when JD itself opened another app (Netflix etc.), so Back returns to JD. */
    @Override protected void onStop() {
        super.onStop();
        if (!handedOff && !isChangingConfigurations()) quit();
        else web.pauseTimers();
    }
    private void quit() {
        try { web.loadUrl("about:blank"); web.stopLoading(); } catch (Exception ignored) {}
        if (Build.VERSION.SDK_INT >= 21) finishAndRemoveTask(); else finish();
    }
    @Override protected void onDestroy() {
        try { unregisterReceiver(gameClosed); } catch (Exception ignored) {}
        try { root.removeAllViews(); web.destroy(); } catch (Exception ignored) {}
        super.onDestroy();
        if (isFinishing()) android.os.Process.killProcess(android.os.Process.myPid());   // nothing of JD keeps running
    }
}
