// JD Arcade player: boots EmulatorJS for one game, syncs saves with the hub,
// shows controllers as they join, and quits on Select+Start (hold).
(function () {
  const cfg = window.JD;
  const $ = (id) => document.getElementById(id);
  $('t').textContent = cfg.title;
  $('s').textContent = cfg.systemName;
  document.title = `${cfg.title} — JD Arcade`;
  document.documentElement.style.setProperty('--sys', cfg.color);
  // launch splash: box art + title while the emulator loads
  const artSrc = `/api/arcade/games/${cfg.id}/art`;
  $('spArt').src = artSrc;
  $('spBg').style.backgroundImage = `url("${cfg.snap ? artSrc + '?kind=snap' : artSrc}")`;
  $('spSys').textContent = cfg.systemName;
  $('spTitle').textContent = cfg.title;
  $('spMeta').textContent = [cfg.year, cfg.genre, cfg.players > 1 ? `1–${cfg.players} players` : ''].filter(Boolean).join(' · ');
  $('spMsg').textContent = cfg.resume ? 'Loading your save…' : cfg.arcade ? 'Press Select to insert a coin' : 'Loading…';
  const hideSplash = () => { $('splash').classList.add('gone'); setTimeout(() => $('splash').remove(), 700); };
  setTimeout(() => { if ($('splash')) $('spMsg').textContent = 'Still loading — big games take a moment…'; }, 8000);
  // If something is wrong, say what instead of spinning forever
  const fail = (msg) => { if (!$('splash')) return; $('spMsg').innerHTML = `${msg} <a href="/#/game/${cfg.id}" style="color:#fff;text-decoration:underline">Back</a>`; $('splash').classList.add('failed'); };
  if (window.JDNoGL) setTimeout(() => fail('This browser has its graphics (WebGL) turned off. In Chrome: Settings → System → turn on “Use graphics acceleration”, restart Chrome, try again.'), 500);
  fetch(cfg.rom, { headers: { Range: 'bytes=0-15' } }).then((r) => {
    if (r.status === 404) fail('The game file isn’t there anymore — is its drive or Pi image offline?');
    else if (!r.ok) fail(`The hub couldn’t read the game file (error ${r.status}).`);
  }).catch(() => fail('Can’t reach the hub.'));
  setTimeout(() => { if ($('splash')) { fail('This is taking too long. The emulator’s own message is underneath —'); setTimeout(hideSplash, 4000); } }, 40000);

  const toast = (msg, ms = 2600) => {
    const t = $('toast'); t.textContent = msg; t.classList.add('on');
    clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('on'), ms);
  };

  // ---- EmulatorJS configuration ----
  // a TV box draws a 4x bigger picture than an old game needs: one dot per dot is plenty, and leaves time for the sound
  if (/JDTV|AFT[A-Z0-9]|Android TV|GoogleTV/.test(navigator.userAgent)) try { Object.defineProperty(window, 'devicePixelRatio', { get: () => 1 }); } catch {}
  window.EJS_player = '#game';
  window.EJS_core = cfg.core;
  window.EJS_gameUrl = cfg.rom;
  window.EJS_gameName = cfg.romName.replace(/\.[^.]+$/, '');
  window.EJS_gameID = cfg.id;
  window.EJS_pathtodata = '/ejs/';
  window.EJS_language = 'en-US';
  window.EJS_disableAutoLang = true;
  window.EJS_startOnLoaded = true;
  window.EJS_color = cfg.color;
  window.EJS_backgroundColor = '#000';
  if (cfg.bios) window.EJS_biosUrl = cfg.bios;
  if (cfg.threads) {
    if (window.crossOriginIsolated) window.EJS_threads = true;
    else toast('This system needs HTTPS (open JD through your subdomain) to run.', 9000);
  }

  const post = (url, body) => fetch(url, { method: 'POST', body, headers: { 'Content-Type': 'application/octet-stream' } });

  // Saving from the emulator menu goes to the hub, so every TV sees it.
  window.EJS_onSaveState = async (e) => {
    try {
      await post(`/api/arcade/saves/${cfg.id}/state`, e.state);
      if (e.screenshot) post(`/api/arcade/saves/${cfg.id}/shot`, e.screenshot);
      toast('Saved to JD — resume on any TV');
    } catch { toast('Couldn’t reach the hub to save'); }
  };
  window.EJS_onLoadState = () => loadFromHub(true);

  async function loadFromHub(announce) {
    const r = await fetch(`/api/arcade/saves/${cfg.id}/state`, { cache: 'no-store' });
    if (!r.ok) { if (announce) toast('No save yet for this game'); return false; }
    const buf = new Uint8Array(await r.arrayBuffer());
    window.EJS_emulator.gameManager.loadState(buf);
    toast('Resumed from your last save');
    return true;
  }

  window.EJS_ready = () => {};
  window.EJS_onGameStart = () => {
    setTimeout(hideSplash, 250);
    window.JDAudio && window.JDAudio.check();
    fetch(`/api/arcade/games/${cfg.id}/played`, { method: 'POST' });
    started = true;
    setTimeout(wireCheats, 300);
    // phones and tablets: on-screen buttons made for this console
    if (window.JDTouch.touch) setTimeout(() => { try { window.EJS_emulator.menu.close(); } catch {} }, 250);
    window.JDTouch.mount({ system: cfg.ejs, core: cfg.core, color: cfg.color, menu: openMenu, press: (i, v) => { const g = window.EJS_emulator.gameManager; if (g && menu.hidden) g.simulateInput(0, i, v); else if (g && !v) g.simulateInput(0, i, 0); } });
    // Arcade: free play — pressing Start drops a coin in first, so nobody ever runs out of credits
    if (cfg.arcade && localStorage.getItem('jd.freeplay') !== '0') {
      const gm = window.EJS_emulator.gameManager, raw = gm.simulateInput.bind(gm);
      gm.simulateInput = (player, index, value) => {
        if (index === 3) { if (value) { raw(player, 2, 1); setTimeout(() => raw(player, 2, 0), 90); setTimeout(() => raw(player, 3, 1), 160); setTimeout(() => raw(player, 3, 0), 280); } return; }
        raw(player, index, value);
      };
      toast('Free play: Start adds a coin automatically');
    }
    if (cfg.resume) setTimeout(() => loadFromHub(false).catch(() => {}), 400);
  };
  let started = false;

  // ---- Save & quit ----
  let quitting = false;
  async function saveAndQuit(dest) {
    if (quitting) return;
    quitting = true;
    $('quit').hidden = false;
    try {
      const gm = window.EJS_emulator && window.EJS_emulator.gameManager;
      if (started && gm) {
        const state = gm.getState();
        await post(`/api/arcade/saves/${cfg.id}/state`, state.slice());
        try {
          const shot = await Promise.race([gm.screenshot(), new Promise((r) => setTimeout(r, 800))]);
          if (shot) await post(`/api/arcade/saves/${cfg.id}/shot`, shot);
        } catch {}
      }
    } catch (e) { console.warn('save on quit failed', e); }
    location.href = dest || `/#/game/${cfg.id}`;
  }
  $('exit').addEventListener('click', (e) => { e.preventDefault(); openMenu(); });

  // ---- Pause menu: Esc on a keyboard, hold Select + Start (or the Guide/Home button) on a controller ----
  const menu = document.createElement('div');
  menu.className = 'quit pmenu'; menu.hidden = true;
  menu.innerHTML = `<div class="quit-card"><b style="font-size:22px">Paused</b>
    <button data-a="resume">▶ Resume</button><button data-a="games">Save &amp; back to the game</button><button data-a="system">Save &amp; back to ${cfg.systemName.replace(/[<>&]/g, '')} games</button><button data-a="home">Save &amp; go Home</button><button data-a="nosave">Quit without saving</button>${window.JDTouch.touch ? '<button data-a="emu">Emulator options</button>' : '<span>Esc / B: resume · ↑ ↓ and Enter / A: choose</span>'}</div>`;
  document.body.appendChild(menu);
  const items = [...menu.querySelectorAll('button')];
  let sel = 0, wasPaused = false;
  const emu = () => window.EJS_emulator;
  const mark = () => items.forEach((b, i) => b.classList.toggle('on', i === sel));
  function openMenu() {
    if (!menu.hidden || quitting) return;
    const e = emu(); wasPaused = !!(e && e.paused);
    if (e && !e.paused && e.togglePlaying) e.togglePlaying();
    sel = 0; mark(); menu.hidden = false; try { document.activeElement && document.activeElement.blur(); } catch {} items[0].focus();
  }
  function closeMenu() { menu.hidden = true; const e = emu(); if (e && e.paused && !wasPaused && e.togglePlaying) e.togglePlaying(); }
  function choose(a) {
    if (a === 'resume') return closeMenu();
    if (a === 'emu') { closeMenu(); const e = emu(); if (e && e.menu) e.menu.open(true); return; }
    if (a === 'nosave') { location.href = `/#/game/${cfg.id}`; return; }
    menu.hidden = true;
    saveAndQuit(a === 'home' ? '/#/' : a === 'system' ? `/#/system/${cfg.system}` : `/#/game/${cfg.id}`);
  }
  items.forEach((b, i) => { b.onclick = () => choose(b.dataset.a); b.onmouseenter = () => { sel = i; mark(); }; });
  window.addEventListener('keydown', (e) => {
    if (menu.hidden) {
      if (e.key === 'Escape' && !e.ctrlKey) { e.preventDefault(); e.stopImmediatePropagation(); openMenu(); }
      return;
    }
    e.preventDefault(); e.stopImmediatePropagation();
    if (e.key === 'ArrowDown') { sel = (sel + 1) % items.length; mark(); items[sel].focus(); }
    else if (e.key === 'ArrowUp') { sel = (sel + items.length - 1) % items.length; mark(); items[sel].focus(); }
    else if (e.key === 'Enter' || e.key === ' ') choose(items[sel].dataset.a);
    else if (e.key === 'Escape' || e.key === 'Backspace') closeMenu();
  }, true);
  let padPrev = {};
  function padMenu(pads) {
    const b = (i) => pads.some((p) => p.buttons[i] && p.buttons[i].pressed);
    const edge = (i) => { const now = b(i), was = padPrev[i]; padPrev[i] = now; return now && !was; };
    if (b(16) && !padPrev[16]) { padPrev[16] = true; menu.hidden ? openMenu() : closeMenu(); return; }
    padPrev[16] = b(16);
    if (menu.hidden) { padPrev = { 16: padPrev[16] }; return; }
    if (edge(13)) { sel = (sel + 1) % items.length; mark(); }
    if (edge(12)) { sel = (sel + items.length - 1) % items.length; mark(); }
    if (edge(0)) choose(items[sel].dataset.a);
    if (edge(1)) closeMenu();
  }

  window.JDGameBack.wire({
    playing: () => true,
    tap: (i) => { const g = emu() && emu().gameManager; if (!menu.hidden) return closeMenu(); if (g) { g.simulateInput(0, i, 1); setTimeout(() => g.simulateInput(0, i, 0), 110); } },
    back: () => (menu.hidden ? openMenu() : closeMenu())
  });

  // ---- HUD shows on mouse move ----
  let hudTimer;
  const showHud = () => { document.body.classList.add('hud-on'); clearTimeout(hudTimer); hudTimer = setTimeout(() => document.body.classList.remove('hud-on'), 2500); };
  document.addEventListener('mousemove', showHud);
  showHud();

  // ---- Controllers: P1–P4 badges, join toasts, hold Select+Start to quit ----
  const COLORS = ['#4FD1C5', '#FFB547', '#A78BFA', '#F472B6'];
  const known = new Map();
  let comboSince = 0;
  function padName(id) {
    const n = id.replace(/\(.*?\)/g, '').replace(/STANDARD GAMEPAD/i, '').trim();
    return n.length > 26 ? n.slice(0, 26) + '…' : n || 'Controller';
  }
  let padsShown = '';
  function renderPads(list) {
    const key = list.map((p) => p.index + p.id).join('|');
    if (key === padsShown) return;                      // only when a controller comes or goes: this runs every frame
    padsShown = key;
    $('pads').innerHTML = list.map((p, i) => `<span class="pad" style="--c:${COLORS[i % 4]}"><b>P${i + 1}</b>${padName(p.id).replace(/[<>&]/g, '')}</span>`).join('');
  }
  function poll() {
    const pads = [...(navigator.getGamepads ? navigator.getGamepads() : [])].filter(Boolean);
    for (const p of pads) if (!known.has(p.index)) { known.set(p.index, p.id); toast(`Player ${known.size} joined — ${padName(p.id)}`); }
    for (const k of [...known.keys()]) if (!pads.some((p) => p.index === k)) { known.delete(k); toast('A controller disconnected'); }
    renderPads(pads);
    const combo = pads.some((p) => p.buttons[8] && p.buttons[9] && p.buttons[8].pressed && p.buttons[9].pressed);
    if (combo) { comboSince = comboSince || performance.now(); if (performance.now() - comboSince > 800 && menu.hidden) { openMenu(); comboSince = Infinity; } }
    else comboSince = 0;
    padMenu(pads);
    requestAnimationFrame(poll);
  }
  requestAnimationFrame(poll);

  // ---- cheats: the game's cheat list shows in the emulator's Cheats menu; the ones you
  // turned on last time (here or as host online) come back on ----
  let cheatList = [], cheatOn = new Set();
  async function loadCheats() {
    try {
      const r = await fetch(`/api/arcade/cheats/${cfg.id}`, { signal: AbortSignal.timeout(4000) }).then((x) => x.json());
      cheatList = r.cheats || []; cheatOn = new Set(r.enabled || []);
      window.EJS_cheats = cheatList.map((c) => [c.desc, c.code]);
    } catch {}
  }
  function wireCheats() {
    const emu = window.EJS_emulator;
    if (!emu || !cheatList.length) return;
    const orig = emu.cheatChanged.bind(emu);
    let saveT;
    emu.cheatChanged = (checked, code, i) => {
      orig(checked, code, i);
      const c = cheatList[i];
      if (!c || c.code !== code) return;
      if (checked) cheatOn.add(c.key); else cheatOn.delete(c.key);
      clearTimeout(saveT);
      saveT = setTimeout(() => fetch(`/api/arcade/cheats/${cfg.id}/enabled`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled: [...cheatOn] }) }), 500);
    };
    let any = false;
    cheatList.forEach((c, i) => { if (cheatOn.has(c.key) && emu.cheats[i]) { emu.cheats[i].checked = true; any = true; } });
    if (any) { emu.updateCheatUI(); toast(`${cheatOn.size} cheat${cheatOn.size === 1 ? '' : 's'} on — change them in the Cheats menu`); }
  }

  // ---- boot ----
  loadCheats().finally(() => {
    const s = document.createElement('script');
    s.src = '/ejs/loader.js';
    document.body.appendChild(s);
  });
})();
