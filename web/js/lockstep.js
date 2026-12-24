// JD online play — lockstep sync (runs inside the lobby page's game frame).
//
// Every player runs the same ROM. The host sends one save-state so everyone starts from the same
// moment. After that only button presses travel: each press is stamped with the frame it takes
// effect on (a few frames in the future, to cover the network delay), and every screen applies it
// on exactly that frame. A screen that is ahead waits for the others, so all screens stay identical.
// Every 10 seconds the screens compare a fingerprint of the game; if one drifted, the host re-syncs.
(function () {
  const parentMsg = (o) => parent.postMessage({ jd: 'out', msg: o }, location.origin);
  const status = (t, sub) => { const w = document.getElementById('wait'); if (t === null) { w.hidden = true; return; } w.hidden = false; w.firstChild.nodeValue = t; document.getElementById('waitSub').textContent = sub || ''; };

  let cfg = null;               // { game, romUrl, biosUrl, slot, host, slots:[active slots], autoCoin, delayHint }
  let emu = null, gm = null, raw = null;
  const N = 24;                 // retropad indexes 0..23 (buttons + analog)
  const local = new Int32Array(N);          // what this player is pressing now
  let lastSent = new Int32Array(N);
  let frame = 0, D = 4, running = false, waiting = false, applied = -1;
  let inputs = new Map();       // slot -> Map(frame -> delta array | null)
  let cur = new Map();          // slot -> Int32Array applied state
  let active = [];              // slots that must send inputs
  let macro = [];               // scheduled local presses (coin pulses): {at, idx, val}
  const hashes = new Map();     // frame -> my hash
  let cheatsNow = [], pendingCheats = null, cheatFrame = -1, resyncs = 0;   // cheat codes on right now; host's change waiting to be sent
  const cheatsAt = new Map();   // frame -> full list of cheat codes to switch to on that frame
  const HASH_EVERY = 600;
  let roster = [], away = new Set(), begun = false;   // host: who's seated, who switched away, has the game begun

  window.addEventListener('message', (e) => {
    if (e.origin !== location.origin || !e.data || e.data.jd !== 'in') return;
    const m = e.data.msg;
    if (m.k === 'boot') return boot(m.cfg);
    if (m.k === 'coin') return coin();
    if (m.k === 'tap') { if (gm) { gm.simulateInput(0, m.i, 1); setTimeout(() => gm.simulateInput(0, m.i, 0), 110); } return; }
    if (m.k === 'autocoin') { if (cfg) cfg.autoCoin = !!m.on; return; }
    if (m.k === 'active') { roster = m.slots.slice(); if (cfg && cfg.host && begun && String(roster) !== String(active.filter((x) => !away.has(x)))) resync('Players changed'); return; }
    if (m.k === 'names') { if (cfg) cfg.names = m.names; return; }
    if (m.k === 'cheats') { if (cfg && cfg.host) { if (running) pendingCheats = m.list.slice(); else cheatsNow = m.list.slice(); } return; }
    onNet(m);
  });

  // ---------- boot EmulatorJS ----------
  // The core reads preMainLoop/postMainLoop once at startup, so we add them to the options
  // EmulatorJS passes to the core. preMainLoop returning false skips that frame (= wait).
  let rt;
  Object.defineProperty(window, 'EJS_Runtime', {
    configurable: true,
    get: () => rt,
    set: (fn) => { rt = (opts) => fn(Object.assign(opts, { preMainLoop: beforeFrame, postMainLoop: afterFrame })); }
  });
  function boot(c) {
    cfg = c;
    cheatsNow = (c.cheats || []).slice();
    window.EJS_player = '#game';
    window.EJS_core = c.game.core;
    window.EJS_gameUrl = c.romUrl;
    window.EJS_gameName = c.game.romName; // keeps the extension: the game arrives as a blob, so this is its file name
    window.EJS_gameID = c.game.id;
    window.EJS_pathtodata = '/ejs/';
    window.EJS_language = 'en-US';
    window.EJS_disableAutoLang = true;
    window.EJS_startOnLoaded = true;
    window.EJS_color = c.game.color;
    window.EJS_CacheLimit = 0;
    window.EJS_disableDatabases = true;
    window.EJS_Buttons = { playPause: false, restart: false, saveState: false, loadState: false, quickSave: false, quickLoad: false, cheat: false,
      netplay: false, exitEmulation: false, cacheManager: false, saveSavFiles: false, loadSavFiles: false, settings: false, screenRecord: false };
    if (c.biosUrl) window.EJS_biosUrl = c.biosUrl;
    if (c.game.threads && window.crossOriginIsolated) window.EJS_threads = true;
    window.EJS_onGameStart = onStarted;
    const s = document.createElement('script');
    s.src = '/ejs/loader.js';
    document.body.appendChild(s);
  }

  function onStarted() {
    emu = window.EJS_emulator;
    gm = emu.gameManager;
    raw = gm.functions.simulateInput;
    // Local controls no longer press buttons directly — they're captured and sent through lockstep.
    gm.simulateInput = (player, index, value) => {
      if (player !== 0 || index >= N || cfg.slot < 0) return;
      if (index === 3 && value && !local[3] && cfg.game.arcade && cfg.autoCoin) coin();
      local[index] = value;
    };
    if (cfg.slot >= 0) window.JDTouch.mount({ system: cfg.game.system, core: cfg.game.core, color: cfg.game.color, press: (i, v) => gm.simulateInput(0, i, v), menu: () => parentMsg({ k: 'hud' }) });
    status('Getting everyone in sync…', 'Waiting for the other players to load');
    window.JDAudio && window.JDAudio.check();
    parentMsg({ k: 'ingame' });
    if (!cfg.host) parentMsg({ k: 'needsync', to: 'host' });   // if the game already began without us, the host syncs us in
  }

  // Arcade coin: press Select (coin) for a few frames
  function coin() {
    if (!running || cfg.slot < 0) return;
    macro.push({ at: frame + 1, idx: 2, val: 1 }, { at: frame + 5, idx: 2, val: 0 });
  }

  // ---------- network ----------
  function onNet(m) {
    switch (m.k) {
      case 'state': return startFrom(m);
      case 'i': {
        let q = inputs.get(m.from);
        if (!q) inputs.set(m.from, (q = new Map()));
        q.set(m.f, m.d);
        if (m.c) cheatsAt.set(m.f, m.c);
        return tryAdvance();
      }
      case 'hash':
        if (cfg.host && hashes.has(m.f) && hashes.get(m.f) !== m.h) resync('A screen drifted — re-syncing');
        return;
      case 'needsync':
        if (cfg.host && begun) { away.delete(m.from); resync('Syncing a player in'); }
        return;
      case 'away':   // a player switched tabs/windows: their game stops, so play on without them
        if (cfg.host && begun && m.from >= 0) { away.add(m.from); resync(`${who(m.from)} stepped away — playing on`); }
        return;
    }
  }

  // Host: pause, snapshot, send to everyone, all restart from frame 0
  function resync(reason) {
    if (!cfg.host || !gm) return;
    resyncs++;
    running = false;
    const st = gm.getState().slice();
    const slots = (roster.length ? roster : cfg.slots).filter((x) => !away.has(x));
    const msg = { k: 'state', data: b64(st), D: cfg.delay || D, slots, reason, cheats: cheatsNow };
    parentMsg(msg);
    startFrom(msg, st);
  }
  // Host calls this when everyone has loaded
  window.addEventListener('message', (e) => {
    if (e.origin === location.origin && e.data && e.data.jd === 'in' && e.data.msg.k === 'begin' && cfg.host) {
      cfg.delay = e.data.msg.D;
      if (!roster.length) roster = cfg.slots.slice();
      begun = true;
      resync();
    }
  });

  function startFrom(m, bytes) {
    status('Getting everyone in sync…', m.reason || 'Starting');
    running = false;
    gm.loadState(bytes || unb64(m.data));
    D = m.D || 4;
    active = (m.slots || cfg.slots).slice();
    frame = 0; applied = -1; statusHidden = false; inputs = new Map(); cur = new Map(); hashes.clear(); macro = []; cheatsAt.clear();
    applyCheats(m.cheats || cheatsNow);
    lastSent = new Int32Array(N);
    for (const s of active) {
      cur.set(s, new Int32Array(N));
      const q = new Map(); for (let f = 0; f < D; f++) q.set(f, null);
      inputs.set(s, q);
      for (let i = 0; i < N; i++) raw(s, i, 0); // everyone starts with nothing pressed
    }
    running = true;
    sendLocal();
  }

  // Send my input for frame F+D (called once per frame)
  function sendLocal() {
    if (cfg.slot < 0 || !active.includes(cfg.slot)) return;
    for (const mm of macro) if (mm.at <= frame + D && !mm.sent) { local[mm.idx] = mm.val; mm.sent = true; }
    macro = macro.filter((mm) => !mm.sent);
    const d = [];
    for (let i = 0; i < N; i++) if (local[i] !== lastSent[i]) { d.push([i, local[i]]); lastSent[i] = local[i]; }
    const f = frame + D, dd = d.length ? d : null;
    inputs.get(cfg.slot).set(f, dd);
    const out = { k: 'i', f, d: dd };
    // host's cheat changes ride along with its input, so every screen switches on the same frame
    if (cfg.host && pendingCheats) { out.c = pendingCheats; cheatsAt.set(f, pendingCheats); pendingCheats = null; }
    parentMsg(out);
  }

  // Runs before every emulator frame. Returning false skips the frame until everyone's input is here.
  function beforeFrame() {
    if (!cfg) return true;              // not online: run normally
    if (!running) return false;         // loaded, waiting for the host to start / re-sync
    if (applied !== frame) {
      for (const s of active) {
        const q = inputs.get(s);
        if (!q || !q.has(frame)) {
          if (!waiting) { waiting = true; waitT = setTimeout(showStall, 700); stalled(); }
          return false;
        }
      }
      if (frame % HASH_EVERY === 0 && frame > 0) {
        const h = fnv(gm.getState());
        hashes.set(frame, h);
        if (!cfg.host) parentMsg({ k: 'hash', f: frame, h, to: 'host' });
        for (const k of hashes.keys()) if (k < frame - HASH_EVERY * 3) hashes.delete(k);
      }
      if (cheatsAt.has(frame)) { applyCheats(cheatsAt.get(frame)); cheatsAt.delete(frame); }
      for (const s of active) {
        const q = inputs.get(s), d = q.get(frame), c = cur.get(s) || new Int32Array(N);
        cur.set(s, c);
        if (d) for (const [i, v] of d) if (c[i] !== v) { c[i] = v; raw(s, i, v); }
        q.delete(frame);
      }
      applied = frame;
      if (waiting) { waiting = false; clearTimeout(waitT); }
      if (!statusHidden) { status(null); statusHidden = true; }
    }
    return true;
  }
  let waitT, statusHidden = false, stalls = [];
  // Host: if play keeps hitching, give everyone's button presses a little more head start
  function stalled() {
    if (!cfg.host || !begun) return;
    const now = performance.now();
    stalls = stalls.filter((t) => now - t < 8000); stalls.push(now);
    if (stalls.length >= 6 && (cfg.delay || D) < 12) { stalls = []; cfg.delay = Math.min(12, (cfg.delay || D) + 2); resync('Smoothing out the connection'); }
  }
  const showStall = () => {
    if (!waiting) return;
    const late = active.filter((x) => x !== cfg.slot && !(inputs.get(x) || new Map()).has(frame));
    status(late.length ? `Waiting for ${late.map(who).join(', ')}…` : 'Waiting for a player…', 'Their game is paused or still catching up — it continues as soon as they’re back');
    statusHidden = false;
  };
  const who = (s) => (cfg && cfg.names && cfg.names[s]) || `Player ${s + 1}`;
  // A hidden tab stops its game, which would freeze everyone. Step out while away, sync back in on return.
  document.addEventListener('visibilitychange', () => {
    if (!cfg || cfg.host || cfg.slot < 0 || !gm) return;
    parentMsg(document.hidden ? { k: 'away', to: 'host' } : { k: 'needsync', to: 'host' });
  });
  function tryAdvance() {}   // frames are gated in beforeFrame

  function afterFrame() {
    if (!cfg || !running || applied !== frame) return;
    frame++; window.JDLockFrame = frame;
    sendLocal();
  }

  function applyCheats(list) {
    cheatsNow = (list || []).slice();
    cheatFrame = frame;
    if (!gm) return;
    try { gm.resetCheat(); cheatsNow.forEach((code, i) => gm.setCheat(i, 1, code)); } catch (e) { console.warn('cheats', e); }
    parentMsg({ k: 'cheats-on', n: cheatsNow.length });
  }

  // ---------- helpers ----------
  function fnv(u8) { let h = 0x811c9dc5; for (let i = 0; i < u8.length; i += 7) { h ^= u8[i]; h = Math.imul(h, 16777619); } return (h >>> 0).toString(16); }
  function b64(u8) { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); }
  function unb64(s) { const b = atob(s), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; }

  // debugging/testing hook
  window.JDCheat = () => ({ n: cheatsNow.length, f: cheatFrame, resyncs });
  window.JDLock = { dbg: () => ({ active, have: [...inputs].map(([k, q]) => [k, [...q.keys()].slice(0, 6)]), paused: emu && emu.paused, hook: !!(emu && (emu.Module || gm.Module).postMainLoop), modSame: emu && emu.Module === gm.Module, slot: cfg && cfg.slot }), get frame() { return frame; }, get D() { return D; }, get running() { return running; }, get waiting() { return waiting; }, hash: () => gm && fnv(gm.getState()) };
  parent.postMessage({ jd: 'out', msg: { k: 'frame-ready' } }, location.origin);
})();
