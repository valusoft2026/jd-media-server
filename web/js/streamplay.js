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
  let gameId = null, players = [];

  async function open() {
    try {
      const o = await api(`/api/stream/${P}/open`, { method: 'POST' });
      gameId = o.gameId;
      $('#title').textContent = o.title;
      document.title = `JD · ${o.title}`;
      $('#stopBtn').hidden = !o.mine; $('#invBtn').hidden = !o.mine;
      players = o.players || [];
      if (o.slot >= 2) $('#title').textContent = `${o.title} · Player ${o.slot}`; else if (o.slot === 0) $('#title').textContent = `${o.title} · watching`;
      frame.src = o.url;
      frame.onload = () => { msg.hidden = true; touchPad(o); frame.focus(); setTimeout(hideBar, 2500); };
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
      system: P, color: '#374151', menu: () => (bar.classList.contains('hide') ? showBar() : hideBar()),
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
  $('#tab').onclick = showBar; $('#tab').onmouseenter = showBar;
  bar.onmouseenter = () => clearTimeout(t);
  bar.onmouseleave = () => { t = setTimeout(hideBar, 1500); };
  addEventListener('keydown', (e) => { if (e.key === 'Escape') showBar(); });
  frame.addEventListener('mouseenter', () => { if (!bar.matches(':hover')) t = setTimeout(hideBar, 800); });

  if (!window.JDPageFull) $('#fsBtn').hidden = true;
  $('#fsBtn').onclick = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {});
  $('#backBtn').onclick = () => { location.href = gameId ? `/#/game/${gameId}` : '/'; };
  $('#stopBtn').onclick = async () => {
    if (!confirm('Stop the game? Anything not saved in the game is lost.')) return;
    await api(`/api/stream/${P}/stop`, { method: 'POST' }).catch(() => {});
    frame.src = 'about:blank';
    location.href = gameId ? `/#/game/${gameId}` : '/';
  };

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

  open();
})();
