// Runs inside the server's own headless Chromium: plays the game and streams it to the lobby.
// Picture: WebCodecs (H.264, or VP8 if H.264 isn't there) in two sizes; sound: raw 16-bit PCM.
(function () {
  const token = new URLSearchParams(location.search).get('t');
  const ws = new WebSocket(`ws://${location.host}/ws/srvhost?t=${encodeURIComponent(token)}`);
  ws.binaryType = 'arraybuffer';
  const send = (o) => ws.readyState === 1 && ws.send(JSON.stringify(o));
  const fail = (e) => { console.error('server game failed', e); send({ k: 'fail', error: String(e && e.message || e).slice(0, 200) }); };
  // retro games are tiny (SNES is 256×224): 640×480 is already 2× and keeps the server's work low; players' screens scale it up
  const TIERS = [{ w: 640, h: 480, bps: 3e6 }, { w: 480, h: 360, bps: 1.2e6 }];
  let gm = null, cheats = [], encs = [], codec = null, frameNo = 0, sentN = 0, skipN = 0;
  setInterval(() => { send({ k: 'stat', fps: Math.round(sentN / 2), skipped: Math.round(skipN / 2) }); sentN = 0; skipN = 0; }, 2000);
  const wantKey = [true, true];
  let tierOn = [true, true];

  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.k === 'in' && gm) gm.simulateInput(m.p, m.i, m.v);
    else if (m.k === 'key') wantKey[m.tier === 1 ? 1 : 0] = true;
    else if (m.k === 'tiers') { tierOn = m.on; wantKey[0] = wantKey[1] = true; }
    else if (m.k === 'cheats') { cheats = m.list || []; applyCheats(); }
    else if (m.k === 'codec' && m.c === 'vp8' && codec !== 'vp8') { console.error('viewers can’t show H.264 — switching to VP8'); codec = 'vp8'; makeEncoders('prefer-software'); }
  };
  function applyCheats() { if (!gm) return; try { gm.resetCheat(); cheats.forEach((c, i) => gm.setCheat(i, 1, c)); } catch (e) { console.warn('cheats', e); } }

  // ---- sound: copy whatever the emulator plays into PCM packets ----
  const taps = new WeakMap();
  const origConnect = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function (dest, ...a) {
    const r = origConnect.call(this, dest, ...a);
    if (dest instanceof AudioDestinationNode) origConnect.call(this, tap(this.context));
    return r;
  };
  function tap(ctx) {
    if (taps.has(ctx)) return taps.get(ctx);
    const p = ctx.createScriptProcessor(1024, 2, 2);
    p.onaudioprocess = (ev) => {
      if (ws.readyState !== 1) return;
      const L = ev.inputBuffer.getChannelData(0), R = ev.inputBuffer.numberOfChannels > 1 ? ev.inputBuffer.getChannelData(1) : L;
      const buf = new ArrayBuffer(8 + L.length * 4), dv = new DataView(buf);
      dv.setUint8(0, 2); dv.setUint8(3, 2); dv.setUint32(4, ctx.sampleRate, true);
      const pcm = new Int16Array(buf, 8);
      for (let i = 0; i < L.length; i++) { pcm[2 * i] = Math.max(-1, Math.min(1, L[i])) * 32767; pcm[2 * i + 1] = Math.max(-1, Math.min(1, R[i])) * 32767; }
      ws.send(buf);
    };
    origConnect.call(p, ctx.destination);   // silent output; it has to be connected to run
    taps.set(ctx, p);
    return p;
  }

  // ---- picture ----
  async function setupEncoders() {
    // the graphics card's encoder first, then the processor's
    let hw = 'no-preference';
    outer: for (const c of ['avc1.42E020', 'vp8']) {
      for (const h of ['prefer-hardware', 'no-preference']) {
        const cfg = (t) => ({ codec: c, width: t.w, height: t.h, bitrate: t.bps, framerate: 60, latencyMode: 'realtime', hardwareAcceleration: h, ...(c.startsWith('avc') ? { avc: { format: 'annexb' } } : {}) });
        try { if ((await VideoEncoder.isConfigSupported(cfg(TIERS[0]))).supported) { codec = c; hw = h; break outer; } } catch {}
      }
    }
    window.JDHW = hw;
    if (!codec) throw new Error('this server’s browser can’t encode video');
    makeEncoders(hw);
  }
  // Build one encoder per quality tier. If the graphics card's encoder fails or stays silent, fall back to the processor's.
  let fellBack = false, lastOut = 0, encStart = 0;
  function makeEncoders(hw) {
    for (const e of encs) { try { e.enc.close(); } catch {} }
    window.JDHW = hw;
    encStart = performance.now(); lastOut = 0;
    encs = TIERS.map((t, tier) => {
      const enc = new VideoEncoder({
        output: (chunk) => {
          lastOut = performance.now();
          if (ws.readyState !== 1 || ws.bufferedAmount > 8e6) return;
          const buf = new ArrayBuffer(12 + chunk.byteLength), dv = new DataView(buf);
          dv.setUint8(0, 1); dv.setUint8(1, tier); dv.setUint8(2, chunk.type === 'key' ? 1 : 0); dv.setFloat64(4, chunk.timestamp, true);
          chunk.copyTo(new Uint8Array(buf, 12));
          ws.send(buf);
        },
        error: (e) => { console.error('encoder failed: ' + (e && e.message || e)); softwareFallback('error'); }
      });
      enc.configure({ codec, width: t.w, height: t.h, bitrate: t.bps, framerate: 60, latencyMode: 'realtime', bitrateMode: 'variable', hardwareAcceleration: hw, ...(codec.startsWith('avc') ? { avc: { format: 'annexb' } } : {}) });
      const off = new OffscreenCanvas(t.w, t.h);
      return { enc, off, ctx: off.getContext('2d', { alpha: false }), t };
    });
    wantKey.fill?.(true);
    let renderer = '';
    try { const g = document.createElement('canvas').getContext('webgl2') || document.createElement('canvas').getContext('webgl'); const d = g && g.getExtension('WEBGL_debug_renderer_info'); renderer = d ? g.getParameter(d.UNMASKED_RENDERER_WEBGL) : ''; } catch {}
    send({ k: 'info', codec, encoder: hw === 'prefer-hardware' ? 'graphics card' : 'processor', renderer: String(renderer).slice(0, 120), tiers: TIERS.map((t) => ({ w: t.w, h: t.h })) });
  }
  function softwareFallback(why) {
    if (fellBack) return;
    fellBack = true;
    console.error(`video encoder on the ${window.JDHW === 'prefer-hardware' ? 'graphics card' : 'processor'} ${why === 'error' ? 'failed' : 'sent nothing'} — switching to the processor's encoder`);
    makeEncoders('prefer-software');
  }
  function grab() {
    const cv = window.EJS_emulator && window.EJS_emulator.canvas;
    if (!cv || !encs.length || ws.readyState !== 1) return;
    frameNo++;
    // frames going in but nothing coming out for 3 s: the encoder is stuck
    if (!fellBack && performance.now() - (lastOut || encStart) > 3000 && performance.now() - encStart > 3000) softwareFallback('silent');
    const ts = Math.round(performance.now() * 1000);
    for (let i = 0; i < encs.length; i++) {
      const e = encs[i];
      if (!tierOn[i]) continue;
      if (e.enc.encodeQueueSize > 1) { skipN++; continue; }     // the encoder is behind: skip this frame rather than add delay
      e.ctx.fillStyle = '#000'; e.ctx.fillRect(0, 0, e.t.w, e.t.h);
      const s = Math.min(e.t.w / cv.width, e.t.h / cv.height), w = Math.round(cv.width * s), h = Math.round(cv.height * s);
      e.ctx.imageSmoothingEnabled = false;
      e.ctx.drawImage(cv, (e.t.w - w) >> 1, (e.t.h - h) >> 1, w, h);
      const vf = new VideoFrame(e.off, { timestamp: ts });
      const key = wantKey[i] || frameNo % 240 === 0;
      wantKey[i] = false;
      e.enc.encode(vf, { keyFrame: key });
      vf.close();
      if (i === 0 || !tierOn[0]) sentN++;
    }
  }

  // hook every emulator frame (same trick the online lockstep uses)
  let rt;
  Object.defineProperty(window, 'EJS_Runtime', {
    configurable: true, get: () => rt,
    set: (fn) => { rt = (opts) => fn(Object.assign(opts, { postMainLoop: grab })); }
  });

  ws.onopen = async () => {
    try {
      const c = await fetch(`/api/party/srv/${encodeURIComponent(token)}/cfg`).then((r) => { if (!r.ok) throw new Error('no game'); return r.json(); });
      await setupEncoders();
      cheats = c.cheats || [];
      Object.assign(window, {
        EJS_player: '#game', EJS_core: c.core, EJS_gameUrl: c.romUrl, EJS_gameName: c.romName, EJS_gameID: c.id,
        EJS_pathtodata: '/ejs/', EJS_language: 'en-US', EJS_disableAutoLang: true, EJS_startOnLoaded: true, EJS_volume: 1,
        EJS_CacheLimit: 0, EJS_disableDatabases: true,
        EJS_Buttons: { playPause: false, restart: false, saveState: false, loadState: false, quickSave: false, quickLoad: false, cheat: false, netplay: false, exitEmulation: false, cacheManager: false, saveSavFiles: false, loadSavFiles: false, settings: false, screenRecord: false, mute: false, volume: false, fullscreen: false, gamepad: false },
        EJS_onGameStart: () => { gm = window.EJS_emulator.gameManager; applyCheats(); send({ k: 'started' }); }
      });
      if (c.biosUrl) window.EJS_biosUrl = c.biosUrl;
      const s = document.createElement('script'); s.src = '/ejs/loader.js'; s.onerror = () => fail('emulator missing'); document.body.appendChild(s);
    } catch (e) { fail(e); }
  };
  const warn = console.warn.bind(console);
  console.warn = (...a) => { if (/Failed to start game/.test(a.join(' '))) fail('the emulator couldn’t start this game'); warn(...a); };
  const log = console.log.bind(console);
  console.log = (...a) => { if (/Failed to start game/.test(a.join(' '))) fail('the emulator couldn’t start this game'); log(...a); };
})();
