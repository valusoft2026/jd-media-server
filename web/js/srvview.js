// Watching and playing a game that runs on the server: shows the stream, plays the sound,
// sends this player's keyboard and controller presses back.
(function () {
  const S = { pend: null, shown: 0, dropped: 0, statT: 0, on: false, send: null, info: null, tier: 0, dec: null, cv: null, ctx: null, ac: null, next: 0, needKey: true, pads: {}, keys: new Set(), raf: 0, frames: 0, slot: -1 };
  const KEYS = { x: 0, s: 1, v: 2, enter: 3, arrowup: 4, arrowdown: 5, arrowleft: 6, arrowright: 7, z: 8, a: 9, q: 10, e: 11, tab: 12, r: 13, h: 16, f: 17, g: 18, t: 19, l: 20, j: 21, k: 22, i: 23 };
  const PAD = { 0: 8, 1: 0, 2: 9, 3: 1, 4: 10, 5: 11, 6: 12, 7: 13, 8: 2, 9: 3, 10: 14, 11: 15, 12: 4, 13: 5, 14: 6, 15: 7 };
  const press = (i, v) => S.send && S.slot >= 0 && S.send({ type: 'si', i, v });

  function setupDecoder() {
    if (!S.info || !window.VideoDecoder) return;
    if (S.dec) try { S.dec.close(); } catch {}
    const t = S.info.tiers[S.tier];
    S.cv.width = t.w; S.cv.height = t.h;
    S.dec = new VideoDecoder({
      output: (f) => { if (S.pend) { S.pend.close(); S.dropped++; S.dropTotal = (S.dropTotal || 0) + 1; } S.pend = f; },
      error: (e) => { console.warn('stream decoder', e); S.err = String(e && e.message || e).slice(0, 120); S.needKey = true; setTimeout(setupDecoder, 200); S.send({ type: 'srv-key', tier: S.tier }); }
    });
    S.dec.configure({ codec: S.info.codec, codedWidth: t.w, codedHeight: t.h, optimizeForLatency: true, hardwareAcceleration: 'no-preference' });
    S.needKey = true;
    S.send({ type: 'srv-key', tier: S.tier });
  }

  function onVideo(buf) {
    S.bytes = (S.bytes || 0) + buf.byteLength;
    const dv = new DataView(buf), tier = dv.getUint8(1), key = dv.getUint8(2) === 1;
    S.got = (S.got || 0) + 1;
    if (!S.dec || tier !== S.tier || S.dec.state !== 'configured') return;
    if (S.needKey && !key) return;
    if (S.dec.decodeQueueSize > 2 && !key) { S.needKey = true; S.send({ type: 'srv-key', tier: S.tier }); return; }  // fell behind: jump to the next full picture
    S.needKey = false;
    S.dec.decode(new EncodedVideoChunk({ type: key ? 'key' : 'delta', timestamp: dv.getFloat64(4, true), data: new Uint8Array(buf, 12) }));
  }
  function onAudio(buf) {
    S.bytes = (S.bytes || 0) + buf.byteLength;
    if (!S.ac) return;
    if (S.ac.state === 'suspended') return;
    const dv = new DataView(buf), ch = dv.getUint8(3) || 2, rate = dv.getUint32(4, true);
    const pcm = new Int16Array(buf, 8), n = pcm.length / ch;
    const ab = S.ac.createBuffer(ch, n, rate);
    for (let c = 0; c < ch; c++) { const d = ab.getChannelData(c); for (let i = 0; i < n; i++) d[i] = pcm[i * ch + c] / 32768; }
    const src = S.ac.createBufferSource(); src.buffer = ab; src.connect(S.ac.destination);
    const now = S.ac.currentTime;
    if (S.next < now + 0.015 || S.next > now + 0.12) S.next = now + 0.035;   // keep sound ~35 ms behind, never pile up
    src.start(S.next); S.next += ab.duration;
  }

  const typing = () => /^(INPUT|TEXTAREA|SELECT)$/.test((document.activeElement || {}).tagName || '');
  function kd(e) {
    if (!S.on || typing()) return;
    const i = KEYS[e.key.toLowerCase()]; if (i === undefined) return;
    e.preventDefault(); unlock();
    if (S.keys.has(i)) return; S.keys.add(i); press(i, i >= 16 ? 0x7fff : 1);
  }
  function ku(e) {
    if (!S.on) return;
    const i = KEYS[e.key.toLowerCase()]; if (i === undefined || !S.keys.has(i)) return;
    e.preventDefault(); S.keys.delete(i); press(i, 0);
  }
  function paint() {
    if (!S.pend) return;
    const f = S.pend; S.pend = null;
    S.ctx.drawImage(f, 0, 0, S.cv.width, S.cv.height); f.close();
    S.frames++; S.shown++;
    if (S.frames === 1) S.onFirst && S.onFirst();
  }
  function poll() {
    S.raf = requestAnimationFrame(poll);
    paint();
    const now = performance.now();
    if (now - S.statT > 2000) {   // tell the host how this screen is doing
      const secs = (now - (S.statT || now)) / 1000 || 2;
      if (S.statT && S.send) S.send({ type: 'srv-stat', fps: Math.round(S.shown / secs), drop: Math.round(S.dropped / secs), tier: S.tier, q: S.dec ? S.dec.decodeQueueSize : 0, got: S.got || 0, shownAll: S.frames, info: !!S.info, dec: S.dec ? S.dec.state : 'none', codec: S.info?.codec || '', err: S.err || '', ua: navigator.userAgent.slice(0, 90) });
      S.statT = now; S.shown = 0; S.dropped = 0;
    }
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    const gp = [...pads].find((p) => p && p.connected);
    if (!gp) return;
    const last = S.pads;
    gp.buttons.forEach((b, n) => { const i = PAD[n]; if (i === undefined) return; const v = b.pressed ? 1 : 0; if (last['b' + n] !== v) { last['b' + n] = v; press(i, v); if (v) unlock(); } });
    for (let a = 0; a < Math.min(4, gp.axes.length); a++) {
      let v = gp.axes[a]; if (Math.abs(v) < 0.15) v = 0;
      const q = Math.round(v * 0x7fff / 2048) * 2048, plus = 16 + a * 2, minus = plus + 1;
      if (last['a' + a] === q) continue; last['a' + a] = q;
      press(plus, q > 0 ? Math.min(0x7fff, q) : 0); press(minus, q < 0 ? Math.min(0x7fff, -q) : 0);
    }
  }
  function unlock() { if (S.ac && S.ac.state !== 'running' && S.ac.state !== 'closed') S.ac.resume().catch(() => {}); }

  window.JDStream = {
    supported: () => !!window.VideoDecoder,
    start(o) {
      S.on = true; S.send = o.send; S.slot = o.slot; S.tier = o.tier || 0; S.frames = 0; S.onFirst = o.onFirst; S.pads = {}; S.keys.clear();
      S.cv = o.canvas; S.ctx = S.cv.getContext('2d', { alpha: false }); S.ctx.fillStyle = '#000'; S.ctx.fillRect(0, 0, S.cv.width, S.cv.height);
      try { S.ac = S.ac || new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' }); unlock(); } catch {}
      S.next = 0;
      addEventListener('keydown', kd, true); addEventListener('keyup', ku, true);
      for (const ev of ['pointerdown', 'pointerup', 'touchend', 'click']) addEventListener(ev, unlock, true);       // (iPhone and iPad only accept a finished tap)
      cancelAnimationFrame(S.raf); poll();
      S.send({ type: 'srv-watch', on: true });
      if (o.info) this.info(o.info);
    },
    info(info) { S.info = info; if (S.on) setupDecoder(); },
    press: (i, v) => { if (v) unlock(); press(i, v); },
    tap(i) { press(i, 1); setTimeout(() => press(i, 0), 110); },
    tier(t) { if (t === S.tier) return; S.tier = t; if (S.on) setupDecoder(); },
    slot(n) { if (n !== S.slot) { for (const i of S.keys) press(i, 0); S.keys.clear(); } S.slot = n; },
    data(buf) { if (!S.on) return; const k = new DataView(buf).getUint8(0); if (k === 1) onVideo(buf); else if (k === 2) onAudio(buf); },
    stop() {
      if (!S.on) return;
      for (const i of S.keys) press(i, 0);
      S.on = false; S.send && S.send({ type: 'srv-watch', on: false });
      removeEventListener('keydown', kd, true); removeEventListener('keyup', ku, true);
      cancelAnimationFrame(S.raf);
      if (S.dec) try { S.dec.close(); } catch {}
      if (S.pend) { S.pend.close(); S.pend = null; }
      S.dec = null; S.info = null;
    },
    get frames() { return S.frames; }, takeBytes() { const b = S.bytes || 0; S.bytes = 0; return b; }, get dropped() { return S.dropTotal || 0; }, get tierNow() { return S.tier; }, get on() { return S.on; }
  };
})();
