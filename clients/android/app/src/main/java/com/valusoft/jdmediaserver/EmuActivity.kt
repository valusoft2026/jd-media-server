package com.valusoft.jdmediaserver

import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.StateListDrawable
import android.os.Bundle
import android.util.Log
import android.view.Gravity
import android.view.InputDevice
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.lifecycle.lifecycleScope
import com.swordfish.libretrodroid.GLRetroView
import com.swordfish.libretrodroid.GLRetroViewData
import com.swordfish.libretrodroid.LibretroDroid
import com.swordfish.libretrodroid.ShaderConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.util.zip.ZipFile
import kotlin.math.abs

/**
 * JD's own game player for TVs: downloads the game from the JD server and runs it on this box
 * with the real (native) emulator cores. Nothing is streamed; only the game file and saves travel.
 */
class EmuActivity : ComponentActivity() {
    companion object {
        const val CLOSED = "com.valusoft.jdmediaserver.GAME_CLOSED_APP"
        private const val TAG = "JDGame"
        /** JD system -> emulator core. Anything not listed keeps playing in JD's web player. */
        private val CORES = mapOf(
            "nes" to "fceumm", "fds" to "fceumm", "snes" to "snes9x",
            "segaMD" to "genesis_plus_gx", "segaMS" to "genesis_plus_gx", "segaGG" to "genesis_plus_gx", "segaCD" to "genesis_plus_gx",
            "gb" to "gambatte", "gbc" to "gambatte", "gba" to "mgba", "pce" to "mednafen_pce_fast",
            "atari2600" to "stella", "atari7800" to "prosystem", "lynx" to "handy", "ngp" to "mednafen_ngp", "ws" to "mednafen_wswan",
            "psx" to "pcsx_rearmed", "n64" to "mupen64plus_next_gles3", "arcade" to "fbneo", "mame" to "mame2003_plus"
        )
        /** Same emulator in the web player and here, so a save made in the browser can be opened here. */
        private val SHARED = setOf("nes", "fds", "snes", "segaMD", "gb", "gbc", "gba")
        private val DISC = listOf("m3u", "cue", "ccd", "chd", "pbp", "iso", "img", "bin")
        @JvmStatic fun systems(): String = CORES.keys.joinToString(",")
        private const val KEEP = 4L shl 30          // downloaded games kept on the box (least recently played go first)
    }

    private lateinit var req: JSONObject
    private lateinit var http: OkHttpClient
    private lateinit var base: String
    private lateinit var root: FrameLayout
    private lateinit var splash: LinearLayout
    private lateinit var status: TextView
    private lateinit var bar: ProgressBar
    private lateinit var menu: LinearLayout
    private var view: GLRetroView? = null
    private var frames = 0
    private var ready = false
    private var leaving = false
    private var system = ""
    private var id = 0
    private val ports = HashMap<Int, Int>()

    override fun onCreate(b: Bundle?) {
        super.onCreate(b)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        try {
            req = JSONObject(intent.getStringExtra("request")!!)
            base = intent.getStringExtra("base")!!
        } catch (e: Exception) { finish(); return }
        system = req.optString("system"); id = req.optInt("id")
        http = PlayerActivity.client(base, intent.getStringExtra("cookie"))
        build()
        lifecycleScope.launch {
            try {
                val game = withContext(Dispatchers.IO) { fetchGame() }
                val sram = withContext(Dispatchers.IO) { load("sram") }
                start(game, sram)
            } catch (e: Exception) {
                Log.w(TAG, "can't play here", e)
                fail()
            }
        }
    }

    // ---------- getting the game ----------
    private fun get(path: String): okhttp3.Response = http.newCall(Request.Builder().url(if (path.startsWith("http")) path else base + path).build()).execute()

    private fun fetchGame(): File {
        val rom = req.getString("rom"); val name = File(req.getString("romName")).name
        val games = File(cacheDir, "games"); val dir = File(games, "$id-" + Integer.toHexString((base + rom).hashCode()))
        val done = File(dir, ".ok")
        if (!done.exists()) {
            dir.deleteRecursively(); dir.mkdirs()
            val f = File(dir, name)
            download(rom, f)
            val magic = f.inputStream().use { s -> ByteArray(4).also { s.read(it) } }
            if (magic[0] == '7'.code.toByte() && magic[1] == 'z'.code.toByte()) throw IOException("7z")
            if (magic[0] == 'P'.code.toByte() && magic[1] == 'K'.code.toByte()) unzip(f)
            done.createNewFile()
        }
        dir.setLastModified(System.currentTimeMillis())
        val sys = File(filesDir, "system").apply { mkdirs() }
        req.optString("bios").takeIf { it.isNotEmpty() }?.let { u ->
            val f = File(sys, File(android.net.Uri.decode(u)).name)
            if (!f.exists()) download(u, f)
        }
        if (system == "arcade") File(dir, "neogeo.zip").let { f -> if (!f.exists()) try { download("/bios/neogeo.zip", f) } catch (e: IOException) { f.delete() } }
        tidy(games, dir)
        return pick(dir, name)
    }
    private fun download(url: String, to: File) {
        val tmp = File(to.path + ".part")
        get(url).use { r ->
            if (!r.isSuccessful) throw IOException("HTTP ${r.code} for $url")
            val total = r.body!!.contentLength(); var n = 0L; var shown = 0L
            r.body!!.byteStream().use { i -> tmp.outputStream().use { o ->
                val buf = ByteArray(256 * 1024)
                while (true) {
                    val k = i.read(buf); if (k < 0) break
                    o.write(buf, 0, k); n += k
                    val now = System.currentTimeMillis()
                    if (now - shown > 150) { shown = now; val m = n; runOnUiThread { progress(m, total) } }
                }
            } }
            if (total > 0 && n != total) throw IOException("cut off")
        }
        if (!tmp.renameTo(to)) throw IOException("rename")
        Log.i(TAG, "downloaded ${to.name}, ${to.length()} bytes")
    }
    private fun unzip(f: File) {
        val arcade = system == "arcade" || system == "mame"
        ZipFile(f).use { z ->
            val l = z.entries().toList().filter { !it.isDirectory }
            if (arcade && l.none { it.name.endsWith(".zip", true) }) return      // an arcade game IS a zip
            for (e in l) z.getInputStream(e).use { i -> File(f.parentFile, "x-tmp").also { t -> t.outputStream().use { o -> i.copyTo(o, 256 * 1024) } }.renameTo(File(f.parentFile, File(e.name).name.let { if (it == f.name) "game-$it" else it })) }
        }
        f.delete()
    }
    private fun pick(dir: File, name: String): File {
        val l = dir.listFiles()!!.filter { it.isFile && !it.name.startsWith(".") && it.name != "neogeo.zip" }
        l.firstOrNull { it.name == name }?.let { if (it.extension.lowercase() != "bin" || l.size == 1) return it }
        if (system == "psx" || system == "segaCD") for (x in DISC) l.filter { it.extension.equals(x, true) }.maxByOrNull { it.length() }?.let { return it }
        return l.filter { it.extension.lowercase() !in setOf("txt", "nfo", "diz", "jpg", "png") }.maxByOrNull { it.length() } ?: throw IOException("nothing to play")
    }
    private fun tidy(games: File, keep: File) {
        val limit = minOf(KEEP, games.usableSpace / 2 + size(games)); var sum = 0L
        for (d in games.listFiles()!!.sortedByDescending { if (it == keep) Long.MAX_VALUE else it.lastModified() }) { sum += size(d); if (sum > limit && d != keep) d.deleteRecursively() }
    }
    private fun size(d: File) = d.walkBottomUp().filter { it.isFile }.sumOf { it.length() }

    // ---------- running it ----------
    private fun start(game: File, sram: ByteArray?) {
        if (leaving || isFinishing) return
        status.text = "Starting…"; bar.isIndeterminate = true
        val data = GLRetroViewData(this).apply {
            coreFilePath = File(applicationInfo.nativeLibraryDir, "lib${CORES[system]}_libretro_android.so").path
            gameFilePath = game.path
            systemDirectory = File(filesDir, "system").path
            savesDirectory = File(filesDir, "saves/$id").apply { mkdirs() }.path
            saveRAMState = sram
            shader = ShaderConfig.Sharp
            preferLowLatencyAudio = false                 // a slightly larger sound buffer: smooth beats a few milliseconds
        }
        Log.i(TAG, "start $system ${CORES[system]} ${game.name}")
        val v = GLRetroView(this, data)
        view = v
        lifecycle.addObserver(v)
        root.addView(v, 0, FrameLayout.LayoutParams(-1, -1, Gravity.CENTER))
        v.isFocusable = false
        lifecycleScope.launch { v.getGLRetroErrors().collect { Log.w(TAG, "core error $it"); fail() } }
        lifecycleScope.launch {
            var t = 0L; var n = 0
            v.getGLRetroEvents().collect { e ->
                if (e !is GLRetroView.GLRetroEvents.FrameRendered) return@collect
                frames++; n++
                if (frames == 1) t = System.currentTimeMillis()
                if (n == 600) { val now = System.currentTimeMillis(); Log.i(TAG, "speed %.1f fps".format(599000f / (now - t))); t = now; n = 0 }
                if (frames == 12) { ready = true; splash.visibility = View.GONE; Log.i(TAG, "picture showing"); begin() }
            }
        }
        lifecycleScope.launch { delay(25000); if (!ready && !leaving) { Log.w(TAG, "no picture"); fail() } }
    }
    private fun begin() {
        lifecycleScope.launch(Dispatchers.IO) { try { http.newCall(Request.Builder().url("$base/api/arcade/games/$id/played").post(ByteArray(0).toRequestBody(null)).build()).execute().close() } catch (e: Exception) {} }
        lifecycleScope.launch {                                       // cheats you left on last time
            withContext(Dispatchers.IO) { try { cheatsFrom("?saved=1") } catch (e: Exception) { Log.w(TAG, "cheats", e) } }
            if (cheatOn.isNotEmpty()) { applyCheats(); say(if (cheatOn.size == 1) "1 cheat on" else "${cheatOn.size} cheats on") }
        }
        if (req.optBoolean("resume")) lifecycleScope.launch { if (!restore()) say("That save was made in the web player, so the game starts fresh") }
    }

    // ---------- saves: kept with your JD account, so any TV can pick up where you left off ----------
    private fun local(kind: String) = File(filesDir, "hub/" + Integer.toHexString((base + req.optString("user")).hashCode()) + "/$id.$kind")
    private fun load(kind: String): ByteArray? {
        try { get("/api/arcade/saves/$id/$kind").use { r -> if (r.isSuccessful) return r.body!!.bytes().takeIf { it.isNotEmpty() } } } catch (e: IOException) {}
        return local(kind).takeIf { it.exists() }?.readBytes()
    }
    private fun store(kind: String, d: ByteArray): Boolean {
        try { http.newCall(Request.Builder().url("$base/api/arcade/saves/$id/$kind").post(d.toRequestBody("application/octet-stream".toMediaType())).build()).execute().use { if (it.isSuccessful) { local(kind).delete(); return true } } } catch (e: IOException) {}
        local(kind).apply { parentFile!!.mkdirs(); writeBytes(d) }       // server older than 0.18 or unreachable: keep it on this box
        return false
    }
    private suspend fun restore(): Boolean = withContext(Dispatchers.IO) {
        val v = view ?: return@withContext false
        val own = load("native")
        val d = own ?: (if (system in SHARED) load("state") else null)?.takeIf { !String(it, 0, minOf(7, it.size), Charsets.ISO_8859_1).startsWith("RASTATE") } ?: return@withContext false
        for (i in 0 until 5) { if (try { v.unserializeState(d) } catch (e: Exception) { false }) { Log.i(TAG, "resumed"); return@withContext true }; delay(200) }
        false
    }
    private fun snapshot(): Pair<ByteArray, ByteArray>? = try { view?.takeIf { ready }?.let { it.serializeState() to it.serializeSRAM() } } catch (e: Exception) { Log.w(TAG, "save", e); null }
    private suspend fun save(snap: Pair<ByteArray, ByteArray>? = null): Boolean = withContext(Dispatchers.IO) {
        val (s, ram) = snap ?: snapshot() ?: return@withContext false
        try {
            if (ram.any { x -> x != 0.toByte() }) store("sram", ram)
            if (s.isEmpty()) return@withContext false
            store("native", s)
            Log.i(TAG, "saved ${s.size} bytes"); true
        } catch (e: Exception) { Log.w(TAG, "save", e); false }
    }

    // ---------- leaving ----------
    private fun fail() = done(true)
    private fun done(failed: Boolean) {
        if (leaving) return
        leaving = true
        setResult(RESULT_OK, Intent().putExtra("done", JSONObject().put("kind", "game").put("id", id).put("failed", failed).put("resume", req.optBoolean("resume")).toString()))
        finish()
    }
    private fun quit(withSave: Boolean) {
        if (leaving) return
        status.text = if (withSave) "Saving…" else ""; bar.isIndeterminate = true; menu.visibility = View.GONE; splash.visibility = View.VISIBLE
        lifecycleScope.launch { if (withSave) withTimeoutOrNull(8000) { save() }; done(false) }
    }
    private var atHome: Pair<ByteArray, ByteArray>? = null
    override fun onUserLeaveHint() { if (!leaving) atHome = snapshot(); super.onUserLeaveHint() }      // Home pressed: the game is still running at this moment
    override fun onStop() {
        super.onStop()
        if (leaving || isChangingConfigurations) return
        // Home was pressed: save, then close all of JD so nothing keeps running in the background
        leaving = true
        val t = Thread { try { kotlinx.coroutines.runBlocking { withTimeoutOrNull(4000) { save(atHome) } } } catch (e: Exception) {}
            runOnUiThread { sendBroadcast(Intent(CLOSED).setPackage(packageName)); finishAndRemoveTask(); root.postDelayed({ android.os.Process.killProcess(android.os.Process.myPid()) }, 700) } }
        t.start()
    }

    // ---------- controllers and the remote ----------
    private fun isPad(d: InputDevice?): Boolean = d != null && (d.sources and InputDevice.SOURCE_GAMEPAD == InputDevice.SOURCE_GAMEPAD || d.sources and InputDevice.SOURCE_JOYSTICK == InputDevice.SOURCE_JOYSTICK) && d.hasKeys(KeyEvent.KEYCODE_BUTTON_A)[0]
    private fun port(d: InputDevice?): Int {
        if (!isPad(d)) return 0                                     // the TV remote plays as player 1
        return ports.getOrPut(d!!.id) { val p = (0..3).firstOrNull { it !in ports.values } ?: 3; say("Player ${p + 1}: ${d.name}"); p }
    }
    private val held = HashSet<Int>()
    private var combo: Runnable? = null
    private val down = HashSet<Pair<Int, Int>>()
    private val since = HashMap<Pair<Int, Int>, Long>()
    /** Games look at the buttons once per frame. A quick tap can go down and up in between, so a press always lasts a few frames. */
    private fun send(action: Int, key: Int, port: Int) {
        val k = key to port; val now = android.os.SystemClock.uptimeMillis()
        if (action == KeyEvent.ACTION_DOWN) { down.add(k); since[k] = now; view?.sendKeyEvent(action, key, port); return }
        val at = since[k] ?: 0L; val left = at + 70 - now
        if (left > 0) root.postDelayed({ if (since[k] == at) { down.remove(k); view?.sendKeyEvent(action, key, port) } }, left)
        else { down.remove(k); view?.sendKeyEvent(action, key, port) }
    }
    private fun release() { for ((k, p) in down.toList()) send(KeyEvent.ACTION_UP, k, p); for (p in 0..3) view?.sendMotionEvent(LibretroDroid.MOTION_SOURCE_DPAD, 0f, 0f, p) }

    override fun dispatchKeyEvent(e: KeyEvent): Boolean {
        val down = e.action == KeyEvent.ACTION_DOWN; val first = down && e.repeatCount == 0; val pad = isPad(e.device)
        val k = if (e.keyCode == KeyEvent.KEYCODE_BACK && MainActivity.backIsB(e.device)) KeyEvent.KEYCODE_BUTTON_B else e.keyCode       // a controller whose B says "Back"
        if (k == KeyEvent.KEYCODE_VOLUME_UP || k == KeyEvent.KEYCODE_VOLUME_DOWN || k == KeyEvent.KEYCODE_VOLUME_MUTE) return super.dispatchKeyEvent(e)
        if (cheats.visibility == View.VISIBLE) return cheatKey(k, e, down, first)
        if (menu.visibility == View.VISIBLE) {
            when (k) {
                KeyEvent.KEYCODE_BACK, KeyEvent.KEYCODE_BUTTON_B, KeyEvent.KEYCODE_BUTTON_MODE, KeyEvent.KEYCODE_MENU -> { if (first) closeMenu(); return true }
                KeyEvent.KEYCODE_BUTTON_A, KeyEvent.KEYCODE_BUTTON_START -> { if (first) currentFocus?.performClick(); return true }
            }
            return super.dispatchKeyEvent(e)
        }
        if (k == KeyEvent.KEYCODE_BACK || k == KeyEvent.KEYCODE_BUTTON_MODE || k == KeyEvent.KEYCODE_MENU) {
            if (first) { if (ready) openMenu() else done(false) }
            return true
        }
        if (!ready) return true
        val p = port(e.device)
        val key = when (k) {
            KeyEvent.KEYCODE_BUTTON_A -> KeyEvent.KEYCODE_BUTTON_B; KeyEvent.KEYCODE_BUTTON_B -> KeyEvent.KEYCODE_BUTTON_A      // same places as on the original pads
            KeyEvent.KEYCODE_BUTTON_X -> KeyEvent.KEYCODE_BUTTON_Y; KeyEvent.KEYCODE_BUTTON_Y -> KeyEvent.KEYCODE_BUTTON_X
            KeyEvent.KEYCODE_DPAD_CENTER, KeyEvent.KEYCODE_ENTER -> KeyEvent.KEYCODE_BUTTON_A
            KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE -> KeyEvent.KEYCODE_BUTTON_START
            KeyEvent.KEYCODE_MEDIA_REWIND -> KeyEvent.KEYCODE_BUTTON_SELECT
            KeyEvent.KEYCODE_MEDIA_FAST_FORWARD -> KeyEvent.KEYCODE_BUTTON_B
            else -> k
        }
        if (down && e.repeatCount > 0) return true
        if (pad && (k == KeyEvent.KEYCODE_BUTTON_SELECT || k == KeyEvent.KEYCODE_BUTTON_START)) {
            if (down) held.add(k) else held.remove(k)
            combo?.let { root.removeCallbacks(it) }; combo = null
            if (held.size == 2) combo = Runnable { held.clear(); openMenu() }.also { root.postDelayed(it, 800) }     // hold Select + Start: menu
        }
        if (key == KeyEvent.KEYCODE_BUTTON_START && (system == "arcade" || system == "mame")) {
            if (first) {                                             // free play: Start drops a coin in first
                send(0, KeyEvent.KEYCODE_BUTTON_SELECT, p); root.postDelayed({ send(1, KeyEvent.KEYCODE_BUTTON_SELECT, p) }, 90)
                root.postDelayed({ send(0, key, p) }, 160); root.postDelayed({ send(1, key, p) }, 280)
            }
            return true
        }
        send(e.action, key, p)
        return true
    }
    override fun dispatchGenericMotionEvent(e: MotionEvent): Boolean {
        if (cheats.visibility == View.VISIBLE) return cheatStick(e)
        if (menu.visibility == View.VISIBLE || !ready || e.source and InputDevice.SOURCE_JOYSTICK != InputDevice.SOURCE_JOYSTICK) return super.dispatchGenericMotionEvent(e)
        val v = view ?: return true; val p = port(e.device)
        var hx = e.getAxisValue(MotionEvent.AXIS_HAT_X); var hy = e.getAxisValue(MotionEvent.AXIS_HAT_Y)
        val x = e.getAxisValue(MotionEvent.AXIS_X); val y = e.getAxisValue(MotionEvent.AXIS_Y)
        if (system == "n64") {
            v.sendMotionEvent(LibretroDroid.MOTION_SOURCE_ANALOG_LEFT, x, y, p)
            v.sendMotionEvent(LibretroDroid.MOTION_SOURCE_ANALOG_RIGHT, e.getAxisValue(MotionEvent.AXIS_Z), e.getAxisValue(MotionEvent.AXIS_RZ), p)
        } else { if (hx == 0f && abs(x) > .5f) hx = Math.signum(x); if (hy == 0f && abs(y) > .5f) hy = Math.signum(y) }   // the stick works as the D-pad
        v.sendMotionEvent(LibretroDroid.MOTION_SOURCE_DPAD, hx, hy, p)
        return true
    }

    // ---------- screens ----------
    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()
    private fun text(size: Float, color: Int, bold: Boolean) = TextView(this).apply { textSize = size; setTextColor(color); if (bold) typeface = Typeface.DEFAULT_BOLD; gravity = Gravity.CENTER }
    private fun build() {
        root = FrameLayout(this).apply { setBackgroundColor(Color.BLACK) }
        splash = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER; setBackgroundColor(Color.BLACK) }
        splash.addView(text(15f, 0xFFA3ACBB.toInt(), true).apply { text = req.optString("systemName") })
        splash.addView(text(30f, Color.WHITE, true).apply { text = req.optString("title"); setPadding(dp(48), dp(6), dp(48), dp(20)) })
        bar = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply { isIndeterminate = true; max = 1000 }
        splash.addView(bar, LinearLayout.LayoutParams(dp(320), dp(12)))
        status = text(16f, 0xFFA3ACBB.toInt(), false).apply { text = "Getting the game…"; setPadding(0, dp(12), 0, 0) }
        splash.addView(status)
        root.addView(splash, FrameLayout.LayoutParams(-1, -1))
        menu = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER; setBackgroundColor(0xE6000000.toInt()); visibility = View.GONE }
        menu.addView(text(28f, Color.WHITE, true).apply { text = "Paused"; setPadding(0, 0, 0, dp(16)) })
        item("Resume") { closeMenu() }
        item("Save") { lifecycleScope.launch { val ok = save(); say(if (ok) "Saved" else "This game can’t be saved here"); closeMenu() } }
        item("Load last save") { lifecycleScope.launch { say(if (restore()) "Loaded" else "No save for this game yet"); closeMenu() } }
        item("Cheats") { openCheats(false) }
        item("Restart game") { restart() }
        item("Save and quit") { quit(true) }
        item("Quit without saving") { quit(false) }
        root.addView(menu, FrameLayout.LayoutParams(-1, -1))
        buildCheats()
        setContentView(root)
        @Suppress("DEPRECATION")
        root.systemUiVisibility = View.SYSTEM_UI_FLAG_FULLSCREEN or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
    }
    private fun item(label: String, go: () -> Unit) {
        fun box(c: Int) = GradientDrawable().apply { setColor(c); cornerRadius = dp(8).toFloat() }
        menu.addView(text(18f, Color.WHITE, true).apply {
            text = label; isFocusable = true; isClickable = true; setPadding(dp(20), dp(10), dp(20), dp(10)); setOnClickListener { go() }
            background = StateListDrawable().apply { addState(intArrayOf(android.R.attr.state_focused), box(Color.WHITE)); addState(intArrayOf(), box(0x26FFFFFF)) }
            setTextColor(android.content.res.ColorStateList(arrayOf(intArrayOf(android.R.attr.state_focused), intArrayOf()), intArrayOf(Color.BLACK, Color.WHITE)))
        }, LinearLayout.LayoutParams(dp(300), -2).apply { topMargin = dp(8) })
    }
    private fun progress(n: Long, total: Long) {
        val mb = "%.0f MB".format(n / 1048576f)
        if (total > 1048576) { bar.isIndeterminate = false; bar.progress = (n * 1000 / total).toInt(); status.text = "Downloading to this device… $mb of %.0f MB".format(total / 1048576f) }
    }
    private fun openMenu() {
        if (menu.visibility == View.VISIBLE || !ready || leaving) return
        release(); view?.let { it.audioEnabled = false; it.renderMode = android.opengl.GLSurfaceView.RENDERMODE_WHEN_DIRTY }     // frozen, but still able to save
        menu.visibility = View.VISIBLE; menu.getChildAt(1).requestFocus()
    }
    private fun closeMenu() {
        if (menu.visibility != View.VISIBLE) return
        menu.visibility = View.GONE; held.clear()
        view?.let { it.renderMode = android.opengl.GLSurfaceView.RENDERMODE_CONTINUOUSLY; it.audioEnabled = true }
    }
    private fun say(s: String) = Toast.makeText(this, s, Toast.LENGTH_SHORT).show()

    // ---------- cheats: found online by your JD server, saved there with the game, switched on here ----------
    private class Cheat(val key: String, val desc: String, val code: String)
    private var cheatList = listOf<Cheat>()
    private val cheatOn = LinkedHashSet<String>()
    private var cheatsGot = false
    private lateinit var cheats: LinearLayout
    private lateinit var cheatInfo: TextView
    private lateinit var cheatRows: LinearLayout
    private lateinit var cheatScroll: ScrollView
    private lateinit var cheatButtons: LinearLayout
    private var cheatSave: Runnable? = null

    private fun cheatsFrom(how: String): JSONObject {
        val c = http.newBuilder().readTimeout(60, java.util.concurrent.TimeUnit.SECONDS).build()
        val j = c.newCall(Request.Builder().url("$base/api/arcade/cheats/$id$how").build()).execute().use { r -> if (!r.isSuccessful) throw IOException("HTTP ${r.code}"); JSONObject(r.body!!.string()) }
        val l = j.getJSONArray("cheats"); val on = j.getJSONArray("enabled")
        val list = (0 until l.length()).map { l.getJSONObject(it).let { x -> Cheat(x.getString("key"), x.getString("desc"), x.getString("code")) } }
        val keys = (0 until on.length()).map { on.getString(it) }
        runOnUiThread { cheatList = list; cheatOn.clear(); cheatOn.addAll(keys) }
        return j
    }
    private fun applyCheats() {
        val v = view ?: return; if (!ready) return
        val codes = cheatList.filter { it.key in cheatOn }.map { it.code }
        v.queueEvent { try { LibretroDroid.resetCheat(); codes.forEachIndexed { i, c -> LibretroDroid.setCheat(i, true, c) }; Log.i(TAG, "cheats on: ${codes.size}") } catch (e: Exception) { Log.w(TAG, "cheats", e) } }
    }
    private fun cheatsChanged() {
        applyCheats(); cheatCount()
        val body = JSONObject().put("enabled", JSONArray(cheatOn.toList())).toString()
        cheatSave?.let { root.removeCallbacks(it) }
        cheatSave = Runnable { lifecycleScope.launch(Dispatchers.IO) { try { http.newCall(Request.Builder().url("$base/api/arcade/cheats/$id/enabled").put(body.toRequestBody("application/json".toMediaType())).build()).execute().close() } catch (e: Exception) { Log.w(TAG, "cheats not saved", e) } } }.also { root.postDelayed(it, 250) }
    }
    private fun restart() { view?.reset(); applyCheats(); closeMenu() }
    private fun cheatCount() { cheatInfo.text = (if (cheatOn.isEmpty()) "" else "${cheatOn.size} on  ·  ") + "${cheatList.size} for this game" }

    private fun look(v: TextView, on: Boolean) {
        fun box(c: Int) = GradientDrawable().apply { setColor(c); cornerRadius = dp(8).toFloat() }
        v.background = StateListDrawable().apply { addState(intArrayOf(android.R.attr.state_focused), box(Color.WHITE)); addState(intArrayOf(), box(if (on) 0x552ECC71 else 0x26FFFFFF)) }
        v.setTextColor(android.content.res.ColorStateList(arrayOf(intArrayOf(android.R.attr.state_focused), intArrayOf()), intArrayOf(Color.BLACK, Color.WHITE)))
    }
    private fun buildCheats() {
        cheats = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setBackgroundColor(0xF2000000.toInt()); setPadding(dp(56), dp(28), dp(56), dp(24)); visibility = View.GONE }
        val top = LinearLayout(this).apply { gravity = Gravity.BOTTOM }
        top.addView(text(26f, Color.WHITE, true).apply { text = "Cheats" })
        cheatInfo = text(16f, 0xFFA3ACBB.toInt(), false).apply { setPadding(dp(16), 0, 0, dp(4)) }
        top.addView(cheatInfo); cheats.addView(top)
        cheatRows = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        cheatScroll = ScrollView(this).apply { isFocusable = false; isVerticalScrollBarEnabled = true; addView(cheatRows) }
        cheats.addView(cheatScroll, LinearLayout.LayoutParams(-1, 0, 1f).apply { topMargin = dp(12); bottomMargin = dp(12) })
        cheatButtons = LinearLayout(this)
        fun b(label: String, go: () -> Unit) = cheatButtons.addView(text(16f, Color.WHITE, true).apply { text = label; isFocusable = true; isClickable = true; setPadding(dp(8), dp(12), dp(8), dp(12)); look(this, false); setOnClickListener { go() } }, LinearLayout.LayoutParams(0, -2, 1f).apply { marginEnd = dp(8) })
        b("Resume") { closeCheats(); closeMenu() }
        b("Restart with cheats") { closeCheats(); restart() }
        b("Turn all off") { cheatOn.clear(); drawCheats(); cheatsChanged() }
        b("Look online again") { openCheats(true) }
        b("Back") { closeCheats() }
        cheats.addView(cheatButtons)
        root.addView(cheats, FrameLayout.LayoutParams(-1, -1))
    }
    private fun note(s: String) { cheatInfo.text = ""; cheatRows.removeAllViews(); cheatRows.addView(text(18f, Color.WHITE, false).apply { text = s; gravity = Gravity.START; setPadding(0, dp(16), 0, 0) }) }
    private fun drawCheats() {
        cheatRows.removeAllViews()
        for (c in cheatList.take(600)) {
            val t = text(18f, Color.WHITE, false)
            fun show() { val on = c.key in cheatOn; t.text = (if (on) "\u2611   " else "\u2610   ") + c.desc; t.typeface = if (on) Typeface.DEFAULT_BOLD else Typeface.DEFAULT; look(t, on) }
            t.gravity = Gravity.START; t.isFocusable = true; t.isClickable = true; t.setPadding(dp(16), dp(10), dp(16), dp(10)); show()
            t.setOnClickListener { if (!cheatOn.remove(c.key)) cheatOn.add(c.key); show(); cheatsChanged() }
            cheatRows.addView(t, LinearLayout.LayoutParams(-1, -2).apply { bottomMargin = dp(5) })
        }
        cheatCount()
    }
    private fun openCheats(fresh: Boolean) {
        cheats.visibility = View.VISIBLE; menu.visibility = View.GONE
        if (cheatsGot && !fresh) { drawCheats(); cheatRows.getChildAt(0)?.requestFocus(); return }
        note("Looking for cheats for this game…"); cheatButtons.getChildAt(0).requestFocus()
        lifecycleScope.launch {
            val j = withContext(Dispatchers.IO) { try { cheatsFrom(if (fresh) "?fresh=1" else "") } catch (e: Exception) { Log.w(TAG, "cheats", e); null } }
            if (cheats.visibility != View.VISIBLE) return@launch
            cheatsGot = j != null && cheatList.isNotEmpty()
            Log.i(TAG, "cheats found: ${cheatList.size}")
            if (cheatsGot) { drawCheats(); applyCheats(); cheatScroll.scrollTo(0, 0); cheatRows.getChildAt(0)?.requestFocus(); if (fresh) say(if (j!!.optBoolean("offline")) "Couldn’t get online, so this is the saved list" else "${cheatList.size} cheats, saved with this game") }
            else note(if (j == null) "Couldn’t reach your JD server." else if (j.optBoolean("offline") || j.optString("source") == "offline") "Your JD server couldn’t get online to look for cheats. Try again in a moment." else "No cheats found for this game. You can add your own codes with Cheats on the game’s page.")
        }
    }
    private fun closeCheats() {
        if (cheats.visibility != View.VISIBLE) return
        cheats.visibility = View.GONE; menu.visibility = View.VISIBLE; stick = 0
        (1 until menu.childCount).map { menu.getChildAt(it) as TextView }.firstOrNull { it.text == "Cheats" }?.requestFocus()
    }
    private fun cheatKey(k: Int, e: KeyEvent, down: Boolean, first: Boolean): Boolean {
        when (k) {
            KeyEvent.KEYCODE_BACK, KeyEvent.KEYCODE_BUTTON_B, KeyEvent.KEYCODE_BUTTON_MODE, KeyEvent.KEYCODE_MENU -> if (first) closeCheats()
            KeyEvent.KEYCODE_BUTTON_A, KeyEvent.KEYCODE_DPAD_CENTER, KeyEvent.KEYCODE_ENTER -> if (first) currentFocus?.performClick()
            KeyEvent.KEYCODE_BUTTON_START -> if (first) { closeCheats(); closeMenu() }
            KeyEvent.KEYCODE_DPAD_UP -> if (down) cheatMove(0, -1)
            KeyEvent.KEYCODE_DPAD_DOWN -> if (down) cheatMove(0, 1)
            KeyEvent.KEYCODE_DPAD_LEFT -> if (down) cheatMove(-1, 0)
            KeyEvent.KEYCODE_DPAD_RIGHT -> if (down) cheatMove(1, 0)
        }
        return true
    }
    /** Up/Down walk the list; Right goes straight to the buttons, so nobody has to scroll past 200 cheats to press Resume. */
    private fun cheatMove(x: Int, y: Int) {
        val f = currentFocus; val row = if (f == null) -1 else cheatRows.indexOfChild(f); val btn = if (f == null) -1 else cheatButtons.indexOfChild(f)
        val rows = if (cheatRows.childCount > 0 && cheatRows.getChildAt(0).isFocusable) cheatRows.childCount else 0
        val to: View? = when {
            row >= 0 && x > 0 -> cheatButtons.getChildAt(0)
            row >= 0 && y != 0 -> if (row + y >= rows) cheatButtons.getChildAt(0) else cheatRows.getChildAt(maxOf(0, row + y))
            btn >= 0 && x != 0 -> if (btn + x < 0 && rows > 0) cheatRows.getChildAt(lastRow.coerceIn(0, rows - 1)) else cheatButtons.getChildAt((btn + x).coerceIn(0, cheatButtons.childCount - 1))
            btn >= 0 && y < 0 && rows > 0 -> cheatRows.getChildAt(lastRow.coerceIn(0, rows - 1))
            btn >= 0 || row >= 0 -> null
            else -> if (rows > 0) cheatRows.getChildAt(0) else cheatButtons.getChildAt(0)
        }
        if (row >= 0) lastRow = row
        to?.requestFocus()
    }
    private var lastRow = 0
    private var stick = 0
    private var stickRun: Runnable? = null
    private fun cheatStick(e: MotionEvent): Boolean {
        if (e.source and InputDevice.SOURCE_JOYSTICK != InputDevice.SOURCE_JOYSTICK) return super.dispatchGenericMotionEvent(e)
        fun ax(a: Int, b: Int): Int { val v = e.getAxisValue(a).let { if (abs(it) > .5f) it else e.getAxisValue(b) }; return if (v > .5f) 1 else if (v < -.5f) -1 else 0 }
        val x = ax(MotionEvent.AXIS_HAT_X, MotionEvent.AXIS_X); val y = ax(MotionEvent.AXIS_HAT_Y, MotionEvent.AXIS_Y)
        val now = if (y != 0) y * 2 else x
        if (now == stick) return true
        stick = now; stickRun?.let { root.removeCallbacks(it) }; stickRun = null
        if (now == 0) return true
        fun go() = if (abs(now) == 2) cheatMove(0, now / 2) else cheatMove(now, 0)
        go()
        stickRun = object : Runnable { override fun run() { if (stick == now && cheats.visibility == View.VISIBLE && abs(now) == 2) { go(); root.postDelayed(this, 90) } } }.also { root.postDelayed(it, 400) }
        return true
    }
}
