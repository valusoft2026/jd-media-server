// Streamed console page: the game runs on the server (its own emulator container) and JD relays it here.
(() => {
  const $ = (s) => document.querySelector(s);
  const P = new URLSearchParams(location.search).get('p') || 'ps2';
  const frame = $('#game'), bar = $('#bar'), msg = $('#msg'), stats = $('#stats');
  const api = async (u, o = {}) => {
    const r = await fetch(u, { ...o, headers: { 'Content-Type': 'application/json' } });
    if (r.status === 401) { location.href = '/login?next=' + encodeURIComponent(location.pathname + location.search); throw new Error('login'); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || r.statusText);
    return j;
  };
  const show = (t, sub) => { msg.innerHTML = `${t}${sub ? `<small>${sub}</small>` : ''}`; msg.hidden = false; };
  let gameId = null, players = [], live = false;

  async function open() {
    try {
      const o = await api(`/api/stream/${P}/open`, { method: 'POST' });
      gameId = o.gameId;
      $('#title').textContent = o.title;
      document.title = `JD · ${o.title}`;
      $('#stopBtn').hidden = !o.mine; $('#invBtn').hidden = !o.mine; $('#chBtn').hidden = !o.mine; live = !!o.live; buildMenu(o);
      players = o.players || [];
      if (o.slot >= 2) $('#title').textContent = `${o.title} · Player ${o.slot}`; else if (o.slot === 0) $('#title').textContent = `${o.title} · watching`;
      frame.src = o.url;
      const early = setInterval(holdPads, 10); setTimeout(() => clearInterval(early), 15000);        // before the stream's own scripts, so Esc never gets to the emulator
      if (o.cheats) toast(`${o.cheats} cheat${o.cheats === 1 ? '' : 's'} on — change them under Cheats in the game menu`);
      frame.onload = () => { msg.hidden = true; holdPads(); touchPad(o); frame.focus(); setTimeout(hideBar, 2500); };
    } catch (e) { show('No game is running', e.message === 'login' ? '' : 'Start one from a game page in JD'); }
  }

  // Phones and tablets: the on-screen buttons show up to the stream as an ordinary controller
  function touchPad(o) {
    if (!window.JDTouch.touch || o.slot === 0) return;
    let w; try { w = frame.contentWindow; if (!w.navigator) return; } catch { return; }
    const B = { 0: 0, 8: 1, 1: 2, 9: 3, 10: 4, 11: 5, 12: 6, 13: 7, 2: 8, 3: 9, 14: 10, 15: 11, 4: 12, 5: 13, 6: 14, 7: 15 };       // RetroArch number → standard controller button
    const val = new Array(24).fill(0);
    const pad = { jd: true, id: 'JD touch controls (STANDARD GAMEPAD Vendor: 045e Product: 028e)', index: 0, connected: true, mapping: 'standard', timestamp: 0, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })) };
    const real = w.navigator.getGamepads.bind(w.navigator);
    w.navigator.getGamepads = () => { const l = [...real()].filter(Boolean); return l.length ? real() : [pad, null, null, null]; };
    const ev = new w.Event('gamepadconnected'); Object.defineProperty(ev, 'gamepad', { value: pad }); w.dispatchEvent(ev);
    window.JDTouch.mount({
      system: P === 'x360' ? 'xbox360' : P, color: '#374151', menu: openMenu,
      press(i, v) {
        val[i] = v; pad.timestamp = performance.now();
        if (i >= 16) { const a = (i - 16) >> 1, b = 16 + a * 2; pad.axes[a] = (val[b] - val[b + 1]) / 0x7fff; return; }
        const n = B[i]; if (n === undefined) return; pad.buttons[n] = { pressed: !!v, touched: !!v, value: v ? 1 : 0 };
      }
    });
  }

  // The bar slides away while you play; move the mouse to the top (or press Esc twice) to bring it back
  let t = 0;
  const hideBar = () => bar.classList.add('hide');
  const showBar = () => { bar.classList.remove('hide'); clearTimeout(t); t = setTimeout(hideBar, 4000); };
  $('#hot').onmouseenter = showBar;
  $('#tab').onclick = () => openMenu(); $('#tab').onmouseenter = showBar;
  bar.onmouseenter = () => clearTimeout(t);
  bar.onmouseleave = () => { t = setTimeout(hideBar, 1500); };
  frame.addEventListener('mouseenter', () => { if (!bar.matches(':hover')) t = setTimeout(hideBar, 800); });

  if (!window.JDPageFull) $('#fsBtn').hidden = true;
  $('#fsBtn').onclick = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {});
  $('#backBtn').onclick = () => { location.href = gameId ? `/#/game/${gameId}` : '/'; };
  $('#stopBtn').onclick = () => { openMenu(); ask('stop'); };
  async function stopGame() {
    await api(`/api/stream/${P}/stop`, { method: 'POST' }).catch(() => {});
    frame.src = 'about:blank';
    location.href = gameId ? `/#/game/${gameId}` : '/';
  }

  // Stats: what the server reports. Encoder, frame rate and bitrate are in the stream's own panel (its sidebar).
  let st = 0;
  async function drawStats() {
    try {
      const s = await api(`/api/stream/${P}/status`);
      const up = s.session ? Math.round((Date.now() - s.session.started) / 60000) : 0;
      stats.innerHTML = `<div><span class="k">Game</span> ${s.session?.title || '—'}</div>
        <div><span class="k">Started by</span> ${s.session?.by || '—'} · ${up} min</div>
        <div><span class="k">Connections</span> ${s.session?.viewers ?? 0}</div>
        <div><span class="k">Players</span> ${players.map((x) => `${x.name}${x.slot ? ' (P' + x.slot + ')' : ' (watching)'}`).join(', ') || '—'}</div>
        <div><span class="k">Console</span> ${s.container ? (s.container.running ? 'running' : s.container.gaveUp ? 'stopped (crashed)' : 'idle') : 'not answering'}</div>
        <div><span class="k">Runs on</span> the server</div>
        <div style="opacity:.6;margin-top:6px">Encoder, frame rate and bitrate: open the stream's side panel</div>`;
    } catch (e) { stats.textContent = e.message; }
  }
  $('#stBtn').onclick = () => { stats.hidden = !stats.hidden; clearInterval(st); if (!stats.hidden) { drawStats(); st = setInterval(drawStats, 3000); } };

  // Invite: each person gets their own controller (Player 2-4, using the stream's player sharing) or watches
  const inv = $('#inv');
  async function drawInvite() {
    const [{ users }, me] = await Promise.all([api('/api/core/profiles'), api(`/api/stream/${P}/open`, { method: 'POST' })]);
    players = me.players || [];
    const mine = new Map(players.map((x) => [x.id, x.slot]));
    inv.innerHTML = `<b>Invite into this game</b><div style="opacity:.6;font-size:12px;margin:4px 0 8px">They get a “Join” prompt in JD. Players use their own controller or keyboard.</div>` +
      users.map((u) => { const sl = mine.get(u.id); const me_ = players.find((x) => x.id === u.id && x.slot === 1);
        return `<div class="r"><b>${u.name.replace(/[<>&]/g, '')}</b>${me_ ? '<small>Player 1 (you)</small>' : sl !== undefined ? `<small>${sl ? 'Player ' + sl : 'Watching'}</small><button data-rm="${u.id}">Remove</button>` : `<button data-inv="${u.id}">Player</button><button data-watch="${u.id}">Watch</button>`}</div>`; }).join('') +
      `<div style="margin-top:10px;text-align:right"><button id="invX">Done</button></div>`;
    inv.querySelectorAll('[data-inv],[data-watch],[data-rm]').forEach((b) => b.onclick = async () => {
      const id = Number(b.dataset.inv || b.dataset.watch || b.dataset.rm);
      try { await api(`/api/stream/${P}/invite`, { method: 'POST', body: JSON.stringify({ userId: id, watch: !!b.dataset.watch, remove: !!b.dataset.rm }) }); drawInvite(); } catch (e) { alert(e.message); }
    });
    $('#invX').onclick = () => { inv.hidden = true; frame.focus(); };
  }
  $('#invBtn').onclick = () => { inv.hidden = !inv.hidden; if (!inv.hidden) drawInvite(); };

  // ---- Game menu: hold Select + Start (or press Guide) on a controller, Back on a remote, Esc or ☰ Menu ----
  // The game runs on the server and carries on behind it; the controller only moves the menu while it's open.
  const esc = (t) => String(t).replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
  let toastT; function toast(t) { const el = $('#toast'); el.textContent = t; el.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => el.classList.remove('on'), 4500); }
  const menu = document.createElement('div'); menu.className = 'quit pmenu'; menu.hidden = true; document.body.appendChild(menu);
  const box = document.createElement('div'); box.className = 'quit cheats'; box.hidden = true; document.body.appendChild(box);
  let mine = false, sel = 0, waitRelease = false;
  const isOpen = () => !menu.hidden || !box.hidden;
  const btns = () => [...(box.hidden ? menu : box).querySelectorAll('button')].filter((b) => !b.hidden);
  function focusAt(i) { const l = btns(); sel = Math.max(0, Math.min(l.length - 1, i)); l.forEach((b, n) => b.classList.toggle('on', n === sel)); const b = l[sel]; if (b) { b.focus({ preventScroll: true }); b.scrollIntoView({ block: 'nearest' }); } }
  function buildMenu(o) { mine = !!o.mine; items(); }
  const rows = () => (mine
    ? [['resume', '▶ Resume'], ['cheats', 'Cheats'], ['restart', 'Restart game'], ['invite', 'Invite players'], ['leave', 'Back to JD, keep the game running'], ['stop', 'Stop the game']]
    : [['resume', '▶ Resume'], ['leave', 'Back to JD']]);
  function items(head = 'Game menu', note = 'The game keeps running behind this. Save inside the game before you stop or restart it.', list = rows()) {
    menu.innerHTML = `<div class="quit-card"><b style="font-size:22px">${esc(head)}</b>${list.map(([a, t]) => `<button data-a="${a}">${esc(t)}</button>`).join('')}<span style="max-width:340px;text-align:center">${esc(note)}</span></div>`;
  }
  function openMenu() { if (isOpen() || !gameId) return; hideBar(); inv.hidden = true; items(); menu.hidden = false; focusAt(0); }
  function closeMenu() { menu.hidden = true; box.hidden = true; waitRelease = true; hideBar(); frame.focus(); }
  function ask(what) {
    items(what === 'stop' ? 'Stop the game?' : 'Restart the game?', 'Anything not saved inside the game is lost.', what === 'stop' ? [['back', 'Go back'], ['stop!', 'Stop the game']] : [['back', 'Go back'], ['restart!', 'Restart the game']]);
    focusAt(0);
  }
  async function restart() {
    closeMenu(); show('Restarting the game…');
    try { const r = await api(`/api/stream/${P}/cheats`, { method: 'POST', body: JSON.stringify({ restart: true }) }); dirty = false; toast(r.on ? `Restarted with ${r.on} cheat${r.on === 1 ? '' : 's'}` : 'Restarted'); }
    catch (e) { toast(e.message); }
    setTimeout(() => { msg.hidden = true; frame.focus(); }, 1500);
  }
  menu.onclick = (e) => {
    const a = e.target.closest('button')?.dataset.a; if (!a) return;
    if (a === 'resume') closeMenu();
    if (a === 'cheats') openCheats();
    if (a === 'restart' || a === 'stop') ask(a);
    if (a === 'back') { items(); focusAt(0); }
    if (a === 'stop!') { menu.hidden = true; stopGame(); }
    if (a === 'restart!') restart();
    if (a === 'invite') { closeMenu(); inv.hidden = false; drawInvite(); }
    if (a === 'leave') $('#backBtn').click();
  };

  // ---- cheats: every one found for this game, and the ones you turn on are remembered ----
  let list = [], on = new Set(), got = false, dirty = false, saving = Promise.resolve(), saveT;
  const HINT = () => (live ? 'They switch on while you play. If one doesn’t take, or stays on after you turn it off, choose Restart with cheats.' : 'They come on when the game starts, so choose Restart with cheats. Save inside the game first.');
  box.innerHTML = `<div class="cheat-card"><div class="ch-top"><b>Cheats</b><span id="chInfo"></span></div><input id="chFind" placeholder="Search cheats" autocomplete="off"><div class="ch-list" id="chRows"></div><div id="chHint" style="opacity:.75;font-size:14px;flex:none"></div>
    <div class="ch-act"><button data-c="resume">▶ Resume</button><button data-c="restart">Restart with cheats</button><button data-c="off">Turn all off</button><button data-c="again">Look online again</button><button data-c="back">Back</button></div></div>`;
  const find = box.querySelector('#chFind'), chRows = box.querySelector('#chRows');
  const info = (t) => { box.querySelector('#chInfo').textContent = t ?? `${on.size ? on.size + ' on · ' : ''}${list.length} for this game`; };
  const draw = () => { const q = find.value.trim().toLowerCase(); chRows.innerHTML = list.filter((c) => !q || c.desc.toLowerCase().includes(q)).slice(0, 600).map((c) => `<button data-k="${esc(c.key)}" class="${on.has(c.key) ? 'is' : ''}"><i></i><span>${esc(c.desc)}</span></button>`).join('') || '<p>Nothing matches.</p>'; };
  async function openCheats(fresh) {
    menu.hidden = true; box.hidden = false; find.hidden = true; box.querySelector('#chHint').textContent = HINT();
    if (!got || fresh) {
      chRows.innerHTML = '<p>Looking for cheats for this game…</p>'; info(' '); focusAt(0);
      let r = null; try { r = await api(`/api/arcade/cheats/${gameId}${fresh ? '?fresh=1' : ''}`); } catch {}
      if (box.hidden) return;
      list = r?.cheats || []; on = new Set(r?.enabled || []); got = !!list.length;
      if (!got) {
        chRows.innerHTML = `<p>${!r ? 'Couldn’t reach the hub.' : r.source === 'offline' ? 'The hub couldn’t get online to look for cheats. Try again in a moment.' : r.source === 'unread' ? 'Couldn’t tell yet which version of the game this is. Give it a minute to start, then choose Look online again.' : 'No cheats found for this game.'}</p>`;
        info(' '); return focusAt(0);
      }
    }
    find.value = ''; find.hidden = list.length < 12; draw(); info(); focusAt(0);
  }
  const apply = () => { if (live) reloadKey(); };
  function changed() {
    dirty = true; info(); clearTimeout(saveT);
    saveT = setTimeout(save, 350);
  }
  function save() {
    clearTimeout(saveT); if (!dirty) return saving;
    dirty = false;
    saving = saving.then(async () => {
      await api(`/api/arcade/cheats/${gameId}/enabled`, { method: 'PUT', body: JSON.stringify({ enabled: [...on] }) });
      if (live) { await api(`/api/stream/${P}/cheats`, { method: 'POST', body: '{}' }); apply(); }
    }).catch((e) => toast(e.message));
    return saving;
  }
  // PCSX2 reads its cheats again when it gets this key (set up by JD); sent through the stream like any other key
  function reloadKey() {
    try {
      const w = frame.contentWindow, k = { key: 'F7', code: 'F7', keyCode: 118, which: 118, bubbles: true, cancelable: true }, at = w.document.body;
      at.dispatchEvent(new w.KeyboardEvent('keydown', k)); setTimeout(() => at.dispatchEvent(new w.KeyboardEvent('keyup', k)), 90);
    } catch (e) { console.warn('cheat key', e); }
  }
  box.onclick = async (e) => {
    const b = e.target.closest('button'); if (!b) return;
    focusAt(btns().indexOf(b));
    if (b.dataset.k) { const k = b.dataset.k, was = on.has(k); was ? on.delete(k) : on.add(k); b.classList.toggle('is', !was); return changed(); }
    const c = b.dataset.c;
    if (c === 'resume') { save(); closeMenu(); }
    if (c === 'restart') { await save(); restart(); }
    if (c === 'off') { on.clear(); chRows.querySelectorAll('.is').forEach((x) => x.classList.remove('is')); changed(); }
    if (c === 'again') openCheats(true);
    if (c === 'back') back();
  };
  find.oninput = () => { draw(); };
  function back() { if (!box.hidden) { save(); box.hidden = true; items(); menu.hidden = false; return focusAt(1); } closeMenu(); }
  function move(d) {
    const l = btns(), n = box.hidden ? l.length : l.filter((b) => b.dataset.k).length, act = !box.hidden && sel >= n;
    if (d === 'down') focusAt(act ? sel : box.hidden && sel === n - 1 ? 0 : sel + 1);
    if (d === 'up') focusAt(act && n ? n - 1 : box.hidden && !sel ? n - 1 : sel - 1);
    if (d === 'right' && !box.hidden) focusAt(act ? sel + 1 : n);
    if (d === 'left' && act) focusAt(sel > n ? sel - 1 : n ? n - 1 : sel);
  }
  const KEYS = { ArrowDown: 'down', ArrowUp: 'up', ArrowLeft: 'left', ArrowRight: 'right' };
  addEventListener('keydown', (e) => {
    if (!isOpen()) { if (e.key === 'Escape') { e.preventDefault(); openMenu(); } return; }
    const typing = document.activeElement === find, d = KEYS[e.key];
    if (e.key === 'Escape') { e.preventDefault(); return back(); }
    if (typing) { if (d === 'down' || e.key === 'Enter') { e.preventDefault(); focusAt(0); } return; }
    if (d) { e.preventDefault(); if (d === 'up' && !sel && !box.hidden && !find.hidden) return find.focus(); move(d); }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (!e.repeat) btns()[sel]?.click(); }
    else if (e.key === 'Backspace') { e.preventDefault(); back(); }
  }, true);
  window.JDGameBack.wire({ playing: () => !!gameId, tap: () => {}, back: () => (isOpen() ? back() : openMenu()) });

  // The stream reads the controllers itself: while the menu is open (and until its buttons are let go) it's told nothing is pressed
  const idle = (p) => p && { id: p.id, index: p.index, connected: true, mapping: p.mapping, timestamp: performance.now(), axes: p.axes.map(() => 0), buttons: p.buttons.map(() => ({ pressed: false, touched: false, value: 0 })), vibrationActuator: p.vibrationActuator };
  function holdPads() {
    try {
      const w = frame.contentWindow, nav = w.navigator; if (!w.location.pathname.startsWith('/stream/') || !nav.getGamepads || nav.jdHeld) return;
      const real = nav.getGamepads.bind(nav); nav.jdHeld = true;
      nav.getGamepads = () => { const l = [...real()]; return isOpen() || waitRelease ? l.map(idle) : l; };
      w.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !e.ctrlKey) { e.preventDefault(); e.stopImmediatePropagation(); openMenu(); } }, true);
    } catch {}
  }
  let was = {}, since = 0, hold = 0;
  (function poll() {
    requestAnimationFrame(poll);
    const pads = navigator.getGamepads ? [...navigator.getGamepads()].filter(Boolean) : []; if (!pads.length) { waitRelease = false; return; }
    const b = (i) => pads.some((p) => p.buttons[i]?.pressed), edge = (i) => { const n = b(i), o = was[i]; was[i] = n; return n && !o; }, now = performance.now();
    if (waitRelease && !pads.some((p) => p.buttons.some((x) => x.pressed))) waitRelease = false;
    if (edge(16)) return isOpen() ? closeMenu() : openMenu();
    if (!isOpen()) {
      if (b(8) && b(9)) { since = since || now; if (now - since > 800) { since = Infinity; openMenu(); was = { 0: true, 1: true, 16: was[16] }; } } else since = 0;
      return;
    }
    let any = false;
    for (const [i, d] of [[13, 'down'], [12, 'up'], [14, 'left'], [15, 'right']]) { const e = edge(i); if (!b(i)) continue; any = true; if (e) { move(d); hold = now + 400; } else if (i < 14 && now > hold) { move(d); hold = now + 90; } }
    if (!any) hold = 0;
    if (edge(0)) btns()[sel]?.click();
    if (edge(1)) back();
  })();
  $('#chBtn').onclick = () => openCheats();

  open();
})();
