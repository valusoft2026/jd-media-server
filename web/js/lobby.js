// JD online lobby: join, see the host's screen, auto-download the chosen game, play in lockstep.
(function () {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const slug = decodeURIComponent(location.pathname.split('/').pop());
  const preselect = Number(new URLSearchParams(location.search).get('game')) || null;
  // One player on a TV that can't run this console itself: the server runs it, the game starts by itself, and leaving goes back to its page
  const solo = new URLSearchParams(location.search).get('solo') === '1' && !!preselect; let soloStarted = false, soloAt = 0;
  const SLOTC = ['#4FD1C5', '#FFB547', '#A78BFA', '#F472B6'];
  const toast = (msg, ms = 3500) => { const t = document.createElement('div'); t.className = 'toast'; t.innerHTML = msg; $('#toasts').appendChild(t); setTimeout(() => t.remove(), ms); };

  const L = { info: null, token: null, ws: null, me: null, room: null, systems: [], games: {}, rom: null, rtt: 0, inGame: false, begun: false };
  const isHost = () => L.me && L.me.host;
  const api = async (u, o = {}) => { const r = await fetch(u, { ...o, headers: { 'Content-Type': 'application/json', 'x-jd-lobby': L.token || '', ...(o.headers || {}) } }); const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || r.statusText); return j; };
  const gUrl = (p) => `/api/party/guest/${encodeURIComponent(slug)}/${p}${p.includes('?') ? '&' : '?'}t=${encodeURIComponent(L.token)}`;

  // ---------- join ----------
  async function start() {
    try { L.info = await api(`/api/party/guest/${encodeURIComponent(slug)}/info`); }
    catch (e) { $('#join').hidden = false; $('#joinForm').innerHTML = `<h1>Lobby not found</h1><p class="tip">${esc(e.message)}. Check the link with whoever sent it.</p>`; return; }
    $('#lobbyName').textContent = L.info.name;
    document.title = `${L.info.name} — JD Online`;
    if (!L.info.user) $('#homeLink').removeAttribute('href');
    const saved = sessionStorage.getItem('jd.lobby.' + slug);
    if (saved) { L.token = saved; return connect(); }
    if (L.info.isOwner) return join({});
    $('#join').hidden = false;
    $('#joinTitle').textContent = `Join ${L.info.name}`;
    $('#joinSub').textContent = `Hosted by ${L.info.owner}${L.info.hostOnline ? ' — they’re here now' : ' — they’re not in the lobby yet, you can wait inside'}.`;
    if (L.info.user) { $('#jName').value = L.info.user.name; $('#jName').readOnly = true; }
    else $('#jName').value = localStorage.getItem('jd.guestName') || '';
    $('#jPassRow').hidden = !L.info.hasPassword || !!L.info.user;
    $('#joinForm').onsubmit = (e) => { e.preventDefault(); join({ name: $('#jName').value, password: $('#jPass').value, agree: $('#jAgree').checked }); };
    ($('#jName').value ? $('#jPass').offsetParent ? $('#jPass') : $('#jAgree') : $('#jName')).focus();
  }
  async function join(body) {
    try {
      const r = await api(`/api/party/guest/${encodeURIComponent(slug)}/join`, { method: 'POST', body: JSON.stringify(body) });
      if (body.name) localStorage.setItem('jd.guestName', body.name);
      L.token = r.token;
      sessionStorage.setItem('jd.lobby.' + slug, r.token);
      $('#join').hidden = true;
      connect();
    } catch (e) { $('#jErr').textContent = e.message; }
  }

  // ---------- connection ----------
  let retry = 0, pingT;
  function connect() {
    const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws/party?t=${encodeURIComponent(L.token)}`);
    L.ws = ws;
    net('Connecting…', 'var(--warn)');
    ws.onopen = () => { retry = 0; clearInterval(pingT); pingT = setInterval(() => send({ type: 'ping', t: performance.now() }), 2000); };
    ws.onclose = (e) => {
      clearInterval(pingT);
      if (e.code === 4000) return net('Opened in another window', 'var(--bad)');
      if (e.code === 1006 && !L.me && retry === 0) { sessionStorage.removeItem('jd.lobby.' + slug); }
      net('Reconnecting…', 'var(--bad)');
      setTimeout(connect, Math.min(8000, 500 * 2 ** retry++));
    };
    ws.binaryType = 'arraybuffer';
    ws.onmessage = (e) => { if (typeof e.data !== 'string') return window.JDStream && JDStream.data(e.data); onMsg(JSON.parse(e.data)); };
  }
  // What this device can handle; the server uses it to decide where the game runs
  function deviceCaps() {
    const c = document.createElement('canvas');
    let gl2 = false, gl = false;
    try { gl2 = !!c.getContext('webgl2'); } catch {}
    try { gl = gl2 || !!(document.createElement('canvas').getContext('webgl')); } catch {}
    const ua = navigator.userAgent, cores = navigator.hardwareConcurrency || 0, mem = navigator.deviceMemory;
    const tv = /AFT[A-Z0-9]|Silk\/|Android TV|GoogleTV|BRAVIA|Tizen|Web0S|webOS|SMART-TV|CrKey|Roku|armv7l|aarch64/i.test(ua) || !!window.JDApp;
    const mobile = /iPhone|iPad|Android.+Mobile/i.test(ua) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(ua) && !matchMedia('(pointer:fine)').matches);
    const strong = gl2 && cores >= 4 && !tv && !mobile && (mem == null || mem >= 4);
    return { ua, cores, mem: mem == null ? null : mem, gl, gl2, tv, mobile, strong };
  }
  const send = (o) => { if (L.ws && L.ws.readyState === 1) L.ws.send(JSON.stringify(o)); };
  const net = (t, c) => { $('#net').textContent = t; $('#net').style.setProperty('--c', c); };

  function onMsg(m) {
    switch (m.type) {
      case 'welcome':
        L.me = m.you; L.room = m.room;
        send({ type: 'caps', caps: deviceCaps() });
        $('#lobby').hidden = false; $('#copyLink').hidden = false; $('#voiceBtn').hidden = false;
        if (L.info.discord) { $('#discordBtn').href = L.info.discord; $('#discordBtn').hidden = false; }
        if (V.on) { send({ type: 'g', k: 'rtc-hello' }); send({ type: 'voice', mode: 'jd' }); }
        renderLan();
        document.body.classList.toggle('guest', !isHost());
        loadCatalog().then(() => {
          renderAll(); renderVotes();
          if (isHost() && preselect && (solo ? !L.room.playing && L.room.members.length === 1 && L.room.game?.id !== preselect : !L.room.game)) send({ type: 'select', gameId: preselect });
          if (L.room.game) needRom();
          if (L.room.playing && !L.inGame && L.room.streaming) enterGame({ mode: 'server', game: L.room.game, why: L.room.mode && L.room.mode.why });
          else if (L.room.playing && !L.inGame) toast('A game is in progress — you’ll join the next one.');
        });
        return;
      case 'members': L.room.members = m.members; me(); if (L.stream) { JDStream.slot(L.me.slot); updateWho(); } renderPlayers(); renderChosen(); hostCheckBegin(); toFrame({ k: 'active', slots: activeSlots() }, true); toFrame({ k: 'names', names: slotNames() }, true); return;
      case 'votes': L.room.votes = m.votes; renderVotes(); return;
      case 'chat': L.room.chat.push(m.chat); renderChat(m.chat); return;
      case 'view': L.room.view = m.view; renderPicker(); return;
      case 'game': L.room.game = m.game; L.room.members = m.members; renderPlayers(); renderChosen(); if (!m.game) { dropRom(); renderPicker(); } return;      // (the 'mode' message right behind this says whether this device needs the game)
      case 'share': L.room.shareRoms = m.on; renderPlayers(); if (m.on && L.room.game) needRom(); return;
      case 'lan': L.room.lan = m.lan; renderLan(); return;
      case 'turns': L.room.turns = m.on; renderPlayers(); return;
      case 'autocoin': L.room.autoCoin = m.on; toFrame({ k: 'autocoin', on: m.on }); renderPlayers(); return;
      case 'mode': L.room.playMode = m.playMode; L.room.mode = m.mode; L.room.srvAvailable = m.srvAvailable; if (L.room.game) needRom(); renderChosen(); renderPlayers(); return;
      case 'srv-info': L.room.srvInfo = m.info; if (L.stream) JDStream.info(m.info); return;
      case 'srv-tier': if (L.stream) JDStream.tier(m.tier); return;
      case 'srv-stat': L.sstat = m; if (L.stream) drawStats(); return;
      case 'start': L.room.playing = true; L.room.members = m.members; enterGame(m); return;
      case 'end': L.room.playing = false; leaveGame(m.reason); if (solo && soloStarted && Date.now() - soloAt > 8000) location.replace(`/#/game/${preselect}`); return;
      case 'g':
        if (typeof m.k === 'string' && m.k.startsWith('rtc')) return voiceMsg(m);
        if (m.k === 'cheats-on') { L.cheatsOn = m.n; updateWho(); }
        toFrame(m); return;
      case 'pong': L.rtt = Math.round(performance.now() - m.t); (L.rtts = L.rtts || []).push(L.rtt); if (L.rtts.length > 15) L.rtts.shift(); send({ type: 'rtt', ms: L.rtt }); net(`${L.rtt} ms`, L.rtt < 80 ? 'var(--ok)' : L.rtt < 160 ? 'var(--warn)' : 'var(--bad)'); updateWho(); return;
      case 'swapask': {
        const ok = confirm(`${m.name} would like to be Player ${m.slot + 1} (your seat). Swap? You'd become ${m.yours >= 0 ? 'Player ' + (m.yours + 1) : 'a watcher'}.`);
        send({ type: ok ? 'swapok' : 'swapno', id: m.from });
        return;
      }
      case 'kicked': sessionStorage.removeItem('jd.lobby.' + slug); alert('The host removed you from the lobby.'); location.href = '/'; return;
      case 'error': toast(esc(m.error)); return;
    }
  }
  function me() { const x = L.room.members.find((p) => p.id === L.me.id); if (x) L.me.slot = x.slot; }

  // ---------- catalog (host's library, browser-playable systems) ----------
  async function loadCatalog() { L.systems = await api(gUrl('systems')); }
  async function games(view) {
    const key = JSON.stringify([view.system || '', view.players || '', view.q || '']);
    if (!L.games[key]) L.games[key] = await api(gUrl(`games?system=${encodeURIComponent(view.system || '')}&players=${view.players || ''}&q=${encodeURIComponent(view.q || '')}`));
    return L.games[key];
  }
  const art = (g, kind) => gUrl(`art/${g.id}${kind ? '?kind=' + kind : ''}`);

  function renderAll() { renderPlayers(); renderChat(); renderPicker(); renderChosen(); }

  // ---------- the picker (host drives, everyone sees it) ----------
  // Same browsing as the library at home: a cover flow of consoles, then shelves by number of
  // players and kind of game. Search looks in the console in front, or in every console.
  let pickToken = 0, flowSys = null;
  const SHELF_MAX = 30;
  const boxHtml = (g, v) => `<button class="box nav${v.focus === g.id ? ' hostfocus' : ''}" data-id="${g.id}" style="--c:${(L.systems.find((s) => s.id === g.system) || {}).color}" aria-label="${esc(g.title)}">
        <div class="art"><img loading="lazy" src="${art(g)}" alt=""></div>${g.players >= 2 ? `<span class="badge">${g.players}P</span>` : ''}<span class="lbl">${esc(g.title)}</span></button>`;
  const shelf = (title, list, v, all) => list.length ? `<section class="shelf"><div class="shelf-h"><h2>${esc(title)}</h2><span class="pill">${list.length}</span>${all && list.length > SHELF_MAX && isHost() ? `<button class="seeall nav" data-pl="${all}">See all</button>` : ''}</div>
      <div class="shelf-wrap"><div class="shelf-row">${list.slice(0, SHELF_MAX).map((g) => boxHtml(g, v)).join('')}</div></div></section>` : '';
  async function renderPicker() {
    const sys = L.systems.slice().sort((a, b) => (a.year || 0) - (b.year || 0));
    const v = L.room.view || { system: sys[0]?.id || '', players: '', q: '', scope: 'sys' };
    if (!v.system && sys[0]) v.system = sys[0].id;
    if (!L.room.view && isHost()) { L.room.view = v; send({ type: 'view', view: v }); }
    const host = isHost(), box = $('#picker');
    const cur = sys.find((s) => s.id === v.system) || sys[0];
    const searching = !!(v.q || '').trim();
    const my = ++pickToken;
    if ($('#lflow') && flowSys === sys.map((s) => s.id).join()) pointFlow(sys, cur);
    const list = !sys.length ? [] : await games({ system: searching && v.scope === 'all' ? '' : (cur && cur.id), players: v.players, q: v.q });
    if (my !== pickToken) return;
    // the flow only needs building when the console list changes; otherwise just re-point it
    const flowKey = sys.map((s) => s.id).join();
    if (!$('#lflow') || flowSys !== flowKey) {
      flowSys = flowKey;
      box.innerHTML = `${host ? '' : `<div class="watching">You’re seeing ${esc(L.info.owner)}’s screen — they pick the game. Click a game to vote for it.</div>`}
        <div class="cflow nav" id="lflow" tabindex="0">${sys.map((s, k) => `<button class="cc" data-k="${k}" tabindex="-1" style="--c:${s.color}"><img src="${gUrl('sysphoto/' + s.id)}" alt="" onerror="this.remove()"><b>${esc(s.name)}</b><small>${s.year || ''} · ${s.games} game${s.games === 1 ? '' : 's'}</small></button>`).join('')}</div>
        <div class="pickbar" id="pbar"></div>
        <div id="pbody"></div>`;
      wireFlow(sys);
    }
    pointFlow(sys, cur);
    $('#pbar').innerHTML = `
        <label class="search"><span class="sr">Search</span><input id="pq" class="nav" placeholder="${v.scope === 'all' ? 'Search every console' : `Search ${esc(cur ? cur.name : '')} games`}" value="${esc(v.q || '')}" ${host ? '' : 'disabled'}></label>
        <div class="seg"><button class="chip nav${v.scope !== 'all' ? ' on' : ''}" data-scope="sys" ${host ? '' : 'disabled'}>${esc(cur ? cur.name : 'This console')}</button><button class="chip nav${v.scope === 'all' ? ' on' : ''}" data-scope="all" ${host ? '' : 'disabled'}>All consoles</button></div>
        ${[['', 'Any players'], ['2', '2'], ['3', '3'], ['4', '4+']].map(([k, n]) => `<button class="chip nav${String(v.players || '') === k ? ' on' : ''}" data-pl="${k}" ${host ? '' : 'disabled'}>${n}${k ? ' players' : ''}</button>`).join('')}`;
    let body;
    if (searching || v.players) {
      body = `<div class="section-h"><h2>${searching ? `“${esc(v.q)}”` : `${v.players === '4' ? '4+' : v.players} players`}${searching && v.scope === 'all' ? ' in every console' : cur ? ` · ${esc(cur.name)}` : ''}</h2><span class="muted">${list.length} game${list.length === 1 ? '' : 's'}</span></div>
        <div class="lgrid">${list.slice(0, 300).map((g) => boxHtml(g, v)).join('') || '<div class="tip">No games match.</div>'}</div>`;
    } else {
      const multi = (n) => list.filter((g) => (n === 4 ? g.players >= 4 : g.players === n));
      const cats = {};
      for (const g of list) (cats[g.category || 'Other'] = cats[g.category || 'Other'] || []).push(g);
      const catRows = Object.entries(cats).filter(([k]) => k !== 'Other').sort((a, b) => b[1].length - a[1].length);
      body = shelf('2 players', multi(2), v, 2) + shelf('3 players', multi(3), v, 3) + shelf('4+ players', multi(4), v, 4) +
        catRows.map(([k, l]) => shelf(k, l, v)).join('') +
        `<div class="section-h"><h2>All ${esc(cur ? cur.name : '')} games A–Z</h2><span class="muted">${list.length}</span></div><div class="lgrid">${list.slice(0, 300).map((g) => boxHtml(g, v)).join('') || '<div class="tip">No games yet.</div>'}</div>`;
    }
    $('#pbody').innerHTML = body;
    const pbody = $('#pbody');
    if (!host) {
      const f = $('.box.hostfocus', pbody); if (f) f.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
      $$('.box', pbody).forEach((b) => b.addEventListener('click', () => { send({ type: 'vote', gameId: Number(b.dataset.id), on: true }); toast('Voted — the host sees the votes'); }));
      return;
    }
    const setView = (patch) => { L.room.view = { ...L.room.view, ...patch }; send({ type: 'view', view: L.room.view }); renderPicker(); };
    $$('[data-pl]').forEach((b) => b.onclick = () => setView({ players: b.dataset.pl, focus: null }));
    $$('[data-scope]').forEach((b) => b.onclick = () => setView({ scope: b.dataset.scope, focus: null }));
    let qT; $('#pq').oninput = (e) => { clearTimeout(qT); qT = setTimeout(() => { L.room.view = { ...L.room.view, q: e.target.value, focus: null }; send({ type: 'view', view: L.room.view }); const pos = e.target.selectionStart; renderPicker().then(() => { const i = $('#pq'); i.focus(); i.setSelectionRange(pos, pos); }); }, 300); };
    $$('.box', pbody).forEach((b) => {
      const id = Number(b.dataset.id);
      const focusIt = () => { if (L.room.view.focus === id) return; L.room.view.focus = id; send({ type: 'view', view: L.room.view }); };
      b.addEventListener('focus', focusIt); if (matchMedia('(hover: hover)').matches) b.addEventListener('mouseenter', focusIt);      // on a phone this would eat the first tap
      b.addEventListener('click', () => { if (!isHost()) { send({ type: 'vote', gameId: id, on: true }); return toast('Voted — the host sees the votes'); } if (L.room.playing) return toast('Finish the current game first'); send({ type: 'select', gameId: id }); window.scrollTo({ top: 0, behavior: 'smooth' }); });
    });
  }
  // ---- game votes ----
  function renderVotes() {
    const v = L.room.votes || [], box = $('#votes'), pan = $('#votesPanel');
    if (!box) return;
    pan.hidden = !v.length && isHost();
    const total = v.reduce((a, x) => a + x.voters.length, 0) || 1;
    box.innerHTML = (v.length ? v.map((x) => { const mine = x.voters.some((p) => p.id === L.me.id); return `<div class="vote${mine ? ' mine' : ''}"><div class="vt"><b>${esc(x.title)}</b><span class="tip">${esc(x.systemName)} · ${x.voters.map((p) => esc(p.name)).join(', ')}</span><i class="vbar"><b style="width:${Math.round((x.voters.length / total) * 100)}%"></b></i></div>
      <span class="vn">${x.voters.length}</span><button class="btn small" data-vote="${x.id}">${mine ? '✓ Voted' : 'Vote'}</button>${isHost() ? `<button class="btn small primary" data-vplay="${x.id}">Play</button>` : ''}</div>`; }).join('') : '<div class="tip">Pick a game below to vote for it. The host sees the votes and starts the winner.</div>')
      + (isHost() && v.length ? '<button class="btn small" id="vClear" style="margin-top:6px">Clear votes</button>' : '');
    $$('[data-vote]', box).forEach((b) => b.onclick = () => send({ type: 'vote', gameId: Number(b.dataset.vote) }));
    $$('[data-vplay]', box).forEach((b) => b.onclick = () => { if (L.room.playing) return toast('Finish the current game first'); send({ type: 'select', gameId: Number(b.dataset.vplay) }); });
    if ($('#vClear')) $('#vClear').onclick = () => send({ type: 'vote', clear: true });
  }
  // ---- room settings (the lobby's owner): name, password, size — change any time ----
  function roomSettings() {
    const p = $('#roomSet'); if (!p) return;
    p.hidden = !p.hidden; if (p.hidden) return;
    p.innerHTML = `<label class="tip">Room name</label><input class="inp" id="rsName" maxlength="50" value="${esc(L.info.name)}">
      <label class="tip">Password ${L.info.hasPassword ? '(set — type a new one to change it)' : '(none — anyone with the link can join)'}</label><input class="inp" id="rsPass" type="password" autocomplete="new-password" placeholder="${L.info.hasPassword ? 'Leave blank to keep it' : 'Leave blank for no password'}">
      ${L.info.hasPassword ? '<label class="switch"><input type="checkbox" id="rsNoPass">Remove the password</label>' : ''}
      <label class="tip">Most players</label><select class="inp" id="rsMax">${[2, 3, 4, 5, 6, 8].map((n) => `<option ${n === L.room.max ? 'selected' : ''}>${n}</option>`).join('')}</select>
      <div class="tip">People signed in to JD (your family) never need the password — it's for guests from outside.</div>
      <button class="btn small primary" id="rsSave">Save</button>`;
    $('#rsSave').onclick = async () => {
      const body = { name: $('#rsName').value.trim(), maxPlayers: Number($('#rsMax').value) };
      if ($('#rsNoPass')?.checked) body.password = ''; else if ($('#rsPass').value) body.password = $('#rsPass').value;
      try {
        const r = await fetch(`/api/party/lobbies/${L.info.lobbyId}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        const j = await r.json(); if (!r.ok) throw new Error(j.error || r.status);
        L.info.name = j.name; L.info.hasPassword = j.hasPassword; $('#lobbyName').textContent = j.name; document.title = `${j.name} — JD Online`;
        toast(body.password === '' ? 'Password removed' : body.password ? 'Password changed — new guests need it' : 'Saved'); p.hidden = true;
      } catch (e) { toast(esc(e.message)); }
    };
  }
  function pointFlow(sys, cur) {
    const i = Math.max(0, sys.indexOf(cur));
    $$('#lflow .cc').forEach((c, k) => {
      const d = k - i, ad = Math.abs(d), sg = Math.sign(d);
      if (ad > 6) { c.style.display = 'none'; return; }
      c.style.display = '';
      c.style.transform = d === 0 ? 'translateZ(80px)' : `translateX(${sg * (250 + (ad - 1) * 130)}px) translateZ(-${110 + ad * 30}px) rotateY(${-sg * 58}deg)`;
      c.style.zIndex = 100 - ad;
      c.style.filter = ad ? `brightness(${ad > 3 ? .4 : .65})` : 'none';
      c.classList.toggle('on', d === 0);
    });
  }
  function wireFlow(sys) {
    const flow = $('#lflow');
    const go = (k) => { if (!isHost()) return; k = Math.max(0, Math.min(sys.length - 1, k)); if (sys[k].id === L.room.view.system) return; L.room.view = { ...L.room.view, system: sys[k].id, focus: null, players: '' }; pointFlow(sys, sys[k]); send({ type: 'view', view: L.room.view }); renderPicker(); };
    const idx = () => Math.max(0, sys.findIndex((s) => s.id === L.room.view.system));
    $$('.cc', flow).forEach((c) => c.onclick = () => go(Number(c.dataset.k)));
    $$('.cc', flow).forEach((c) => c.addEventListener('click', () => flow.focus({ preventScroll: true })));
    flow.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); $('#pbody .box')?.focus(); } };
    // arrows/controller left-right turn the console flow instead of jumping to other parts of the page
    if (!wireFlow.hooked) {
      wireFlow.hooked = true;
      document.addEventListener('nav:dir', (e) => {
        const f = $('#lflow');
        if (!f || !f.contains(document.activeElement)) return;
        if (e.detail === 'left' || e.detail === 'right') { e.preventDefault(); const list = L.systems.slice().sort((a, b) => (a.year || 0) - (b.year || 0)); const k = Math.max(0, list.findIndex((s) => s.id === L.room.view.system)); if (isHost()) { const n = Math.max(0, Math.min(list.length - 1, k + (e.detail === 'left' ? -1 : 1))); if (list[n].id !== L.room.view.system) { L.room.view = { ...L.room.view, system: list[n].id, focus: null, players: '' }; pointFlow(list, list[n]); send({ type: 'view', view: L.room.view }); renderPicker(); } } f.focus({ preventScroll: true }); }
        else if (e.detail === 'down') { e.preventDefault(); ($('#pq') || $('#pbody .box'))?.focus(); }
      });
    }
    let wheelT = 0;
    flow.addEventListener('wheel', (e) => { if (Math.abs(e.deltaX) + Math.abs(e.deltaY) < 8 || Date.now() - wheelT < 120) return; e.preventDefault(); wheelT = Date.now(); go(idx() + ((e.deltaX || e.deltaY) > 0 ? 1 : -1)); }, { passive: false });
    let x0 = null; flow.addEventListener('touchstart', (e) => (x0 = e.touches[0].clientX), { passive: true });
    flow.addEventListener('touchend', (e) => { if (x0 === null) return; const dx = e.changedTouches[0].clientX - x0; if (Math.abs(dx) > 40) go(idx() + (dx < 0 ? 1 : -1)); x0 = null; });
  }

  // ---------- chosen game + downloads ----------
  function renderChosen() {
    const box = $('#pick'), g = L.room.game;
    box.hidden = !g;
    if (!g) return;
    $('#picker').hidden = false;
    const players = L.room.members.filter((p) => p.slot >= 0);
    const onServer = L.room.mode && L.room.mode.now === 'server';
    const ready = onServer || players.every((p) => p.romReady);
    if (solo && !soloStarted && isHost() && ready && !L.room.playing && L.room.members.length === 1 && g.id === preselect) { soloStarted = true; soloAt = Date.now(); setTimeout(() => send({ type: 'start' }), 300); }
    const tooMany = g.players && players.length > g.players;
    const starting = L.room.playing, pct = Math.round((L.rom?.progress || 0) * 100);
    const html = `<span class="tag">${esc(g.systemName)}</span>${g.year ? ` <span class="tag">${g.year}</span>` : ''}${g.genre ? ` <span class="tag">${esc(g.genre)}</span>` : ''}${g.players ? ` <span class="tag mp">1–${g.players} players</span>` : ''}
        <h2>${esc(g.title)}</h2>
        <div class="dl">${L.room.members.map((p) => { const mine = p.id === L.me.id, ok = onServer || p.romReady; return `<div class="row"><b style="color:${p.slot >= 0 ? SLOTC[p.slot] : 'var(--muted)'}">${p.slot >= 0 ? 'P' + (p.slot + 1) : 'Watching'}</b><span style="width:120px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(p.name)}</span>
          <div class="bar"><i ${!ok && mine ? 'data-mydl' : ''} style="width:${ok ? 100 : mine ? 0 : 8}%"></i></div><span class="tip">${ok ? 'Ready' : mine && L.rom?.error ? esc(L.rom.error) : 'Downloading…'}</span></div>`; }).join('')}</div>
        <div class="modeline">${onServer ? '🖥 <b>Runs on the server</b>' : '💻 <b>Runs on each device</b>'}<span>${esc((L.room.mode && L.room.mode.why) || '')}</span></div>
        ${tooMany ? `<div class="tip" style="color:var(--warn);margin-top:8px">This game is for up to ${g.players} players — extra players will only watch.</div>` : ''}
        <div class="actions">${isHost() ? `<button class="btn primary nav" id="startBtn" ${ready && !starting ? '' : 'disabled'}>▶  ${starting ? 'Starting…' : ready ? 'Start game' : 'Waiting for downloads…'}</button><button class="btn nav" id="changeBtn" ${starting ? 'disabled' : ''}>Change game</button>`
          : `<span class="tip">${starting ? 'Starting…' : ready ? `Waiting for ${esc(L.info.owner)} to start…` : 'Downloading the game to this device…'}</span>`}</div>`;
    // Only what changed is drawn again: rebuilding the whole card (cover and all) made TVs flicker while a game downloads
    let card = box.querySelector('.chosen');
    if (!card || card.dataset.g !== String(g.id)) {
      box.innerHTML = `<div class="chosen" data-g="${g.id}" style="--c:${g.color}"><img src="${art(g)}" alt=""><div id="chBody"></div></div>`;
      card = box.querySelector('.chosen'); card._html = '';
    }
    if (card._html !== html) {
      card._html = html;
      const had = card.contains(document.activeElement) && document.activeElement.id;
      $('#chBody').innerHTML = html;
      if ($('#startBtn')) $('#startBtn').onclick = () => { if (!L.room.playing) send({ type: 'start' }); };
      if ($('#changeBtn')) $('#changeBtn').onclick = () => send({ type: 'select', gameId: null });
      const f = had && ([$('#' + had), $('#startBtn'), $('#changeBtn')].find((x) => x && !x.disabled)); if (f) f.focus({ preventScroll: true });
    }
    const my = card.querySelector('[data-mydl]'); if (my) my.style.width = `${pct}%`;
  }
  // The device only needs the game's file when it runs the game itself; the server streams it otherwise
  function dropRom() { if (L.rom?.stop) L.rom.stop.abort(); if (L.rom?.url) URL.revokeObjectURL(L.rom.url); L.rom = null; }
  function needRom() {
    if (!L.room.mode || L.room.playing && L.stream) return;
    if (L.room.mode.now === 'server') { if (L.rom?.loading) dropRom(); return; }
    fetchRom(L.room.game);
  }
  async function fetchRom(g) {
    if (L.rom && L.rom.gameId === g.id && (L.rom.url || L.rom.loading)) { if (L.rom.url) send({ type: 'rom-ready', gameId: g.id }); return; }
    if (L.rom?.url) URL.revokeObjectURL(L.rom.url);
    if (L.rom?.stop) L.rom.stop.abort();
    const rom = L.rom = { gameId: g.id, progress: 0, loading: true, stop: new AbortController() };
    renderChosen();
    const key = `/jd-cache/rom/${g.id}-${g.size || 0}`;
    const store = self.caches ? await caches.open('jd-games').catch(() => null) : null;   // keeps games on this device (needs https)
    try {
      const hit = store && await store.match(key).catch(() => null);
      if (hit) {
        const b = await hit.blob();
        if (L.rom !== rom || !L.room.game || L.room.game.id !== g.id) return;
        rom.url = URL.createObjectURL(b); rom.loading = false; rom.progress = 1; rom.cached = true;
        send({ type: 'rom-ready', gameId: g.id });
        return;
      }
      const r = await fetch(gUrl('rom'), { signal: rom.stop.signal });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Download failed');
      const total = Number(r.headers.get('Content-Length')) || 0;
      const reader = r.body.getReader(); const parts = []; let got = 0, lastDraw = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        parts.push(value); got += value.length;
        if (total) rom.progress = got / total;
        if (performance.now() - lastDraw > 250) { lastDraw = performance.now(); renderChosen(); }
      }
      if (L.rom !== rom || !L.room.game || L.room.game.id !== g.id) return;
      const blob = new Blob(parts);
      if (store && blob.size < 1.5e9) store.put(key, new Response(blob)).catch(() => {});
      rom.url = URL.createObjectURL(blob);
      rom.loading = false; rom.progress = 1;
      send({ type: 'rom-ready', gameId: g.id });
    } catch (e) { if (L.rom !== rom) return; rom.error = e.message; rom.loading = false; renderChosen(); }
  }

  // ---------- players + host tools ----------
  const slotNames = () => Object.fromEntries((L.room.members || []).filter((p) => p.slot >= 0).map((p) => [p.slot, p.name]));
  const activeSlots = () => (L.room.members || []).filter((p) => p.slot >= 0).map((p) => p.slot).sort();
  let playersHtml = '';
  function renderPlayers() {
    const ms = L.room.members.slice().sort((a, b) => (a.slot < 0) - (b.slot < 0) || a.slot - b.slot);
    const rows = [];
    for (let s = 0; s < L.room.max; s++) {
      const p = ms.find((x) => x.slot === s);
      rows.push(p ? playerRow(p) : `<div class="prow open"><span class="slot" style="background:${SLOTC[s]}">P${s + 1}</span><span class="nm">Open — share the link</span>${L.room.playing ? '' : `<button class="btn small" data-sit="${s}">Sit here</button>`}</div>`);
    }
    const watchers = ms.filter((x) => x.slot < 0).sort((a, b) => (a.queue || 99) - (b.queue || 99));
    if (watchers.length) rows.push(`<div class="tip" style="margin:10px 2px 4px">Watching${watchers.some((w) => w.queue) ? ' · up next in order' : ''}</div>`);
    for (const p of watchers) rows.push(playerRow(p));
    const meW = ms.find((x) => x.id === L.me.id);
    if (meW && meW.slot < 0) rows.push(`<label class="switch" style="margin-top:8px"><input type="checkbox" id="wantTurn" ${meW.wantsTurn ? 'checked' : ''}>I want a turn</label>`);
    const same = rows.join('') + isHost() + [L.room.shareRoms, L.room.srvAvailable, L.room.autoCoin, L.room.turns, L.room.max, !!L.room.lan, L.room.playMode]; if (same === playersHtml) return; playersHtml = same;
    $('#players').innerHTML = rows.join('');
    $$('[data-move]').forEach((sel) => sel.onchange = () => send({ type: 'slot', id: sel.dataset.move, slot: Number(sel.value) }));
    if ($('#wantTurn')) $('#wantTurn').onchange = (e) => send({ type: 'turn-pref', play: e.target.checked });
    $$('[data-sit]').forEach((b) => b.onclick = () => send({ type: 'slot', id: L.me.id, slot: Number(b.dataset.sit) }));
    $$('[data-kick]').forEach((b) => b.onclick = () => { if (confirm('Remove this player?')) send({ type: 'kick', id: b.dataset.kick }); });
    $('#hostTools').innerHTML = isHost() ? `<div class="list" style="margin-top:10px">
      <label class="switch"><input type="checkbox" id="shareSw" ${L.room.shareRoms ? 'checked' : ''}>Send the game to players (I have the right to share it)</label>
      <label class="row" style="display:flex;gap:8px;align-items:center">Where games run <select class="inp" id="modeSel" style="width:auto"><option value="auto">Auto</option><option value="local">Each device</option><option value="server"${L.room.srvAvailable === false ? ' disabled' : ''}>Server (streamed)</option></select></label>
      <label class="switch"><input type="checkbox" id="coinSw" ${L.room.autoCoin ? 'checked' : ''}>Arcade: Start also inserts a coin</label>
      <label class="switch"><input type="checkbox" id="turnSw" ${L.room.turns ? 'checked' : ''}>Take turns: after each game the next people in line play</label>
      <div class="row" style="display:flex;gap:6px;flex-wrap:wrap"><button class="btn small" id="nextTurn">Next turn ▸</button>${[...Array(L.room.max).keys()].map((n) => `<button class="btn small" data-keep="${n}">P${n + 1} stays</button>`).join('')}</div>
      ${L.info.isOwner && L.info.lobbyId ? '<button class="btn small" id="roomSetBtn">Room settings (name, password)</button><div class="roomset" id="roomSet" hidden></div>' : ''}
      <button class="btn small" id="lanBtn">${L.room.lan ? 'Change LAN party game' : 'Start a LAN party (PS2, PS3, Xbox, 360, GameCube, Wii)'}</button></div>` : '';
    if ($('#lanBtn')) $('#lanBtn').onclick = lanPicker;
    if ($('#roomSetBtn')) $('#roomSetBtn').onclick = roomSettings;
    if ($('#turnSw')) $('#turnSw').onchange = (e) => send({ type: 'turns', on: e.target.checked });
    if ($('#nextTurn')) $('#nextTurn').onclick = () => send({ type: 'rotate' });
    $$('[data-keep]').forEach((b) => b.onclick = () => send({ type: 'rotate', keep: Number(b.dataset.keep) }));
    if ($('#shareSw')) $('#shareSw').onchange = (e) => send({ type: 'share', on: e.target.checked });
    if ($('#modeSel')) { $('#modeSel').value = L.room.playMode || 'auto'; $('#modeSel').onchange = (e) => send({ type: 'playmode', mode: e.target.value }); }
    if ($('#coinSw')) $('#coinSw').onchange = (e) => send({ type: 'autocoin', on: e.target.checked });
  }
  function playerRow(p) {
    const canMove = !L.room.playing && (isHost() || p.id === L.me.id);
    const holder = (n) => L.room.members.find((x) => x.slot === n && x.id !== p.id);
    const slotSel = canMove ? `<select data-move="${esc(p.id)}" aria-label="Choose player number">${[...Array(L.room.max).keys()].map((s) => `<option value="${s}"${p.slot === s ? ' selected' : ''}>P${s + 1}${holder(s) ? (isHost() ? ` (swap with ${esc(holder(s).name)})` : ` (ask ${esc(holder(s).name)})`) : ''}</option>`).join('')}<option value="-1"${p.slot < 0 ? ' selected' : ''}>Watch</option></select>` : '';
    const kick = isHost() && !p.host ? `<button class="x" data-kick="${esc(p.id)}" aria-label="Remove ${esc(p.name)}">✕</button>` : '';
    return `<div class="prow${V.talking.has(p.id) ? ' talking' : ''}" data-pid="${esc(p.id)}"><span class="slot${p.slot < 0 ? ' watch' : ''}" style="${p.slot >= 0 ? `background:${SLOTC[p.slot]}` : ''}">${p.slot >= 0 ? 'P' + (p.slot + 1) : p.queue ? '#' + p.queue : 'TV'}</span>
      <span class="nm">${esc(p.name)}${p.host ? ' (host)' : ''}${p.id === L.me.id ? ' — you' : ''}${p.voice === 'jd' ? '<span class="vo">🎙 JD voice</span>' : p.voice === 'discord' ? '<span class="vo dc">🎧 Discord</span>' : ''}</span><span class="st${p.romReady ? ' ok' : ''}">${L.room.game ? (p.romReady ? 'READY' : '…') : p.rtt ? p.rtt + ' ms' : ''}</span>${slotSel}${kick}</div>`;
  }

  // ---------- chat ----------
  function renderChat(one) {
    const box = $('#chat');
    const line = (c) => c.from ? `<div><b style="color:${c.slot >= 0 ? SLOTC[c.slot] : 'var(--muted)'}">${esc(c.from)}</b>${esc(c.text)}</div>` : `<div class="sys">${esc(c.text)}</div>`;
    if (one) { box.insertAdjacentHTML('beforeend', line(one)); if (L.inGame && one.from) gameChat(one); }
    else box.innerHTML = L.room.chat.map(line).join('');
    box.scrollTop = box.scrollHeight;
  }
  $('#chatForm').onsubmit = (e) => { e.preventDefault(); const t = $('#chatIn').value.trim(); if (t) send({ type: 'chat', text: t }); $('#chatIn').value = ''; };
  function gameChat(c) { const d = document.createElement('div'); d.textContent = `${c.from}: ${c.text}`; $('#gchat').appendChild(d); setTimeout(() => d.remove(), 6000); }

  $('#copyLink').onclick = async () => { const u = `${location.origin}/lobby/${slug}`; try { await navigator.clipboard.writeText(u); toast('Invite link copied'); } catch { prompt('Invite link', u); } };

  // ---------- the game ----------
  let startMsg = null;
  function enterGame(m) {
    if (m.mode === 'server') return enterStream(m);
    if (!L.rom?.url) { toast('The game hasn’t finished downloading here — you’ll watch the next one.'); return; }
    startMsg = m; L.inGame = true; L.begun = false;
    const fr = $('#gameFrame');
    fr.src = '/party-play';
    $('#gameLayer').hidden = false;
    const g = m.game;
    $('#coinBtn').hidden = !(g.arcade && L.me.slot >= 0);
    $('#cheatBtn').hidden = !isHost();
    $('#micBtn').hidden = !V.on;
    $('#statBtn').hidden = false;
    L.cheatsOn = 0;
    L.cheatP = isHost() ? loadCheats(g) : Promise.resolve();
    $('#leaveGame').textContent = isHost() ? 'End game' : 'Leave game';
    updateWho();
    hudFlash();
  }
  // The server runs the game; this device shows the stream and sends button presses
  function enterStream(m) {
    if (!JDStream.supported()) { toast('This browser can’t show the server’s video — update it, or use Chrome.'); return; }
    startMsg = m; L.inGame = true; L.stream = true; L.begun = true;
    $('#gameFrame').hidden = true; $('#streamView').hidden = false; $('#streamWait').hidden = false;
    $('#gameLayer').hidden = false;
    const g = m.game;
    $('#coinBtn').hidden = !(g.arcade && L.me.slot >= 0);
    $('#cheatBtn').hidden = !isHost();
    $('#micBtn').hidden = !V.on;
    L.cheatsOn = 0;
    L.cheatP = isHost() ? loadCheats(g).then(() => send({ type: 'srv-cheats', list: cheatCodes() })) : Promise.resolve();
    $('#leaveGame').textContent = isHost() ? 'End game' : 'Leave game';
    const caps = deviceCaps();
    JDStream.start({ canvas: $('#streamView'), send, slot: L.me.slot, tier: caps.strong ? 0 : 1, info: L.room.srvInfo, onFirst: () => { $('#streamWait').hidden = true; } });
    if (m.why) toast(esc(m.why));
    if (L.me.slot >= 0) JDTouch.mount({ system: g.system, core: g.core, color: g.color, into: $('#gameLayer'), full: $('#gameLayer'), press: (i, v) => JDStream.press(i, v), menu: hudToggle });
    updateWho();
    hudFlash();
  }
  // Stream health for everyone in the game: the server's frame rate, and how each screen is keeping up
  function drawStats() {
    const box = $('#sstats'); if (!box || box.hidden || !L.sstat) return;
    const st = L.sstat, sv = st.server || {};
    const ok = (p) => (p.fps >= 50 && !p.q ? 'ok' : p.fps >= 30 ? 'warn' : 'bad');
    const inf = L.room.srvInfo || {};
    const gpuName = /swiftshader|llvmpipe/i.test(inf.renderer || '') ? 'processor' : (inf.renderer || '').replace(/^ANGLE \(|\)$/g, '').replace(/AMD, |, OpenGL.*$/g, '').slice(0, 40) || '';
    box.innerHTML = `<div class="ss-h"><b>Server</b><span class="${sv.fps >= 50 ? 'ok' : sv.fps >= 30 ? 'warn' : 'bad'}">${sv.fps || 0} fps</span><span class="tip">Draws on: ${esc(gpuName || '…')} · encodes on: ${esc(inf.encoder || '…')}${sv.skipped ? ` · ${sv.skipped}/s skipped` : ''}</span></div>
      ${(st.players || []).map((p) => `<div class="ss-r"><span>${esc(p.name)}${p.slot >= 0 ? ` · P${p.slot + 1}` : ' · watching'}</span><span class="${ok(p)}">${p.fps ?? '–'} fps</span><span class="tip">${p.rtt != null ? p.rtt + ' ms' : ''}${p.tier ? ' · light' : ''}${p.drop ? ` · ${p.drop} late/s` : ''}</span></div>`).join('')}
      <div class="tip" style="margin-top:6px">60 fps everywhere = smooth and in step. A low number shows whose device or Wi-Fi is struggling.</div>`;
  }
  // ---- your own frame rate + connection, on screen (each person switches it on for themselves) ----
  const netov = $('#netov');
  let netT = 0, lastF = null, lastT = 0;
  function netTick() {
    clearTimeout(netT);
    if (netov.hidden) return;
    const now = performance.now(), dt = (now - (lastT || now)) / 1000 || 1;
    let fps = null, mbps = null, late = null;
    if (L.stream && window.JDStream?.on) {
      const f = JDStream.frames; if (lastF !== null) fps = Math.round((f - lastF) / dt); lastF = f;
      mbps = (JDStream.takeBytes() * 8) / 1e6 / dt;
      const d = JDStream.dropped; late = netTick.d != null ? Math.round((d - netTick.d) / dt) : 0; netTick.d = d;
    } else {
      try { const f = $('#gameFrame').contentWindow.JDLockFrame; if (typeof f === 'number') { if (lastF !== null) fps = Math.max(0, Math.round((f - lastF) / dt)); lastF = f; } } catch {}
    }
    lastT = now;
    const r = L.rtts || [], avg = r.length ? r.reduce((a, b) => a + b, 0) / r.length : L.rtt;
    const jit = r.length > 1 ? Math.round(r.slice(1).reduce((a, x, i) => a + Math.abs(x - r[i]), 0) / (r.length - 1)) : 0;
    // one plain verdict from ping, jitter, frame rate and late frames
    let score = 100 - Math.max(0, avg - 30) * 0.4 - jit * 1.5 - (fps != null ? Math.max(0, 58 - fps) * 1.5 : 0) - (late || 0) * 2;
    const q = score >= 85 ? ['Excellent', 'var(--ok)'] : score >= 65 ? ['Good', 'var(--ok)'] : score >= 40 ? ['Fair', 'var(--warn)'] : ['Poor', 'var(--bad)'];
    const bars = score >= 85 ? 4 : score >= 65 ? 3 : score >= 40 ? 2 : 1;
    netov.innerHTML = `<div class="no-q" style="color:${q[1]}"><span class="no-bars">${[1, 2, 3, 4].map((i) => `<i class="${i <= bars ? 'on' : ''}" style="height:${i * 4 + 2}px"></i>`).join('')}</span>${q[0]}</div>
      <div><b>${fps ?? '–'}</b> fps</div><div><b>${Math.round(avg)}</b> ms ping</div><div><b>±${jit}</b> ms jitter</div>${mbps != null ? `<div><b>${mbps.toFixed(1)}</b> Mb/s</div>` : ''}${late ? `<div><b>${late}</b> late/s</div>` : ''}`;
    netT = setTimeout(netTick, 1000);
  }
  const netSet = (on) => { netov.hidden = !on; $('#netBtn').classList.toggle('on', on); try { localStorage.setItem('jd.netov', on ? '1' : '0'); } catch {} lastF = null; lastT = 0; netTick(); };
  $('#netBtn').onclick = () => netSet(netov.hidden);
  if (localStorage.getItem('jd.netov') === '1') setTimeout(() => netSet(true), 500);
  $('#statBtn').onclick = () => { const b = $('#sstats'); b.hidden = !b.hidden; drawStats(); };
  function updateWho() {
    if (!L.inGame) return;
    const n = activeSlots().length;
    $('#gwho').textContent = `${L.me.slot >= 0 ? `You are Player ${L.me.slot + 1}` : 'Watching'} · ${n} player${n === 1 ? '' : 's'} · ${L.stream ? 'on the server · ' : ''}${L.rtt} ms${L.cheatsOn ? ` · ${L.cheatsOn} cheat${L.cheatsOn === 1 ? '' : 's'} on` : ''}`;
  }
  function leaveGame(reason) {
    clearTimeout(L.syncT); L.syncT = null;
    if (!L.inGame) return;
    L.inGame = false; closeAsk(); JDTouch.unmount();
    $('#statBtn').hidden = true; $('#sstats').hidden = true;
    if (L.stream) { JDStream.stop(); L.stream = false; $('#streamView').hidden = true; $('#streamWait').hidden = true; $('#gameFrame').hidden = false; L.room.srvInfo = null; }
    $('#gameFrame').src = 'about:blank';
    $('#gameLayer').hidden = true;
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    if (reason) toast(esc(reason));
    renderAll();
  }
  $('#leaveGame').onclick = () => { if (isHost()) send({ type: 'end' }); else leaveGame('You left the game — you can rejoin the next one.'); };
  // Back, Esc, or holding Select + Start on a controller: ask before leaving, so no single button ends the game
  window.JDGameOn = () => !!L.inGame;
  const closeAsk = () => { const m = $('#modal'); if (m) m.remove(); };
  function askLeave() {
    if ($('#modal')) return closeAsk();
    const m = document.createElement('div'); m.id = 'modal'; m.className = 'gask';
    m.innerHTML = `<div class="panel"><h2>${isHost() ? 'End the game?' : 'Leave the game?'}</h2><p class="tip">${isHost() && activeSlots().length > 1 ? 'It ends for everyone.' : 'The game keeps running until you choose.'}</p><button class="btn primary nav" data-stay>Keep playing</button> ${isHost() ? '<button class="btn nav" data-cheats>Cheats</button> ' : ''}<button class="btn nav" data-go>${isHost() ? 'End game' : 'Leave game'}</button></div>`;
    $('#gameLayer').appendChild(m);
    m.querySelector('[data-stay]').onclick = closeAsk;
    m.querySelector('[data-go]').onclick = () => { closeAsk(); $('#leaveGame').click(); };
    if (isHost()) m.querySelector('[data-cheats]').onclick = askCheats;
    m.querySelector('[data-stay]').focus();
  }
  // The cheat list for a controller or remote (the side panel is made for a mouse)
  async function askCheats() {
    const m = $('#modal'); if (!m) return;
    m.classList.add('gcheats');
    m.innerHTML = '<div class="panel"><h2>Cheats</h2><p class="tip">Looking for cheats for this game…</p></div>';
    if (!C.list.length || C.game !== startMsg.game.id) await loadCheats(startMsg.game);
    if (!m.isConnected) return;
    m.innerHTML = `<div class="panel"><h2>Cheats</h2>${C.list.length ? '' : `<p class="tip">${C.source === 'offline' ? 'The hub couldn’t get online to look for cheats.' : 'No cheats found for this game.'}</p>`}
      <button class="btn primary nav" data-done>Keep playing</button><div class="gclist">${C.list.slice(0, 400).map((c) => `<button class="btn nav ${C.on.has(c.key) ? 'is' : ''}" data-gc="${esc(c.key)}"><i></i>${esc(c.desc)}</button>`).join('')}</div></div>`;
    m.querySelector('[data-done]').onclick = closeAsk;
    m.querySelectorAll('[data-gc]').forEach((b) => b.onclick = () => { const c = C.list.find((x) => x.key === b.dataset.gc), on = !C.on.has(c.key); b.classList.toggle('is', on); setCheat(c, on); });
    m.querySelector('[data-gc], [data-done]').focus();
  }
  window.JDGameBack.wire({ playing: () => L.inGame, tap: (i) => (L.stream ? JDStream.tap(i) : toFrame({ k: 'tap', i })), back: askLeave });
  let comboAt = 0;
  setInterval(() => {
    const on = L.inGame && navigator.getGamepads && [...navigator.getGamepads()].some((p) => p && p.buttons[8]?.pressed && p.buttons[9]?.pressed);
    if (!on) comboAt = 0; else if (!comboAt) comboAt = Date.now(); else if (Date.now() - comboAt > 800 && comboAt !== Infinity) { comboAt = Infinity; if (!$('#modal')) askLeave(); }
  }, 100);
  $('#coinBtn').onclick = () => { if (L.stream) { send({ type: 'si', i: 2, v: 1 }); setTimeout(() => send({ type: 'si', i: 2, v: 0 }), 120); } else toFrame({ k: 'coin' }); };
  $('#fsBtn').onclick = () => (document.fullscreenElement ? document.exitFullscreen() : $('#gameLayer').requestFullscreen()).catch(() => {});
  if (!window.JDPageFull) $('#fsBtn').hidden = true;        // iPhone: a page can't go full screen, and the game already fills it
  let hudT;
  function hudToggle() { const G = $('#gameLayer'); clearTimeout(hudT); if (G.classList.toggle('hud')) hudT = setTimeout(() => G.classList.remove('hud'), 7000); }
  function hudFlash() { $('#gameLayer').classList.add('hud'); clearTimeout(hudT); hudT = setTimeout(() => $('#gameLayer').classList.remove('hud'), 3000); }
  $('#gameLayer').addEventListener('mousemove', hudFlash);

  // frame <-> lobby
  function toFrame(msg, quiet) {
    const fr = $('#gameFrame');
    if (!L.inGame || !fr.contentWindow) return;
    fr.contentWindow.postMessage({ jd: 'in', msg }, location.origin);
  }
  window.addEventListener('message', (e) => {
    if (e.origin !== location.origin || !e.data || e.data.jd !== 'out' || !L.inGame) return;
    const m = e.data.msg;
    if (m.k === 'hud') return hudToggle();
    if (m.k === 'frame-ready') {
      const g = startMsg.game;
      (L.cheatP || Promise.resolve()).then(() => toFrame({ k: 'boot', cfg: { game: g, romUrl: L.rom.url, biosUrl: needsBios(g) ? gUrl(`bios/${g.system}`) : '', slot: L.me.slot, host: isHost(), slots: activeSlots(), names: slotNames(), autoCoin: startMsg.autoCoin, cheats: isHost() ? cheatCodes() : [] } }));
      return;
    }
    if (m.k === 'cheats-on') { L.cheatsOn = m.n; updateWho(); }
    send({ type: 'g', ...m });
  });
  const needsBios = (g) => ['atari5200', 'fds', 'lynx', 'segaCD', '3do', 'pcfx', 'psx', 'segaSaturn'].includes(g.system);

  // Host: when every player's game has loaded, pick the delay and begin
  function hostCheckBegin() {
    if (!isHost() || !L.inGame || L.begun) return;
    if (!L.syncT && !L.stream) L.syncT = setTimeout(() => {
      L.syncT = null;
      if (!isHost() || !L.inGame || L.begun || L.stream || L.room.srvAvailable === false) return;
      toast('Couldn’t get everyone in sync — moving the game to the server');
      send({ type: 'end' });
      setTimeout(() => send({ type: 'start', force: 'server' }), 800);
    }, 20000);
    const act = L.room.members.filter((p) => p.slot >= 0);
    if (!act.every((p) => p.inGame)) return;
    const rtts = act.map((p) => p.rtt || 40).sort((a, b) => b - a);
    const oneWay = ((rtts[0] || 40) + (rtts[1] || rtts[0] || 40)) / 2;
    const D = Math.max(5, Math.min(20, Math.ceil(oneWay / 16.7) + 4));
    L.begun = true; clearTimeout(L.syncT); L.syncT = null;
    toFrame({ k: 'begin', D });
  }

  // ---------- cheats (host) ----------
  // The host turns cheats on; the change is sent with the host's controller input so every
  // player's game switches at the same frame and the games stay identical.
  const C = { game: null, list: [], on: new Set(), source: '' };
  async function loadCheats(g) {
    C.game = g.id; C.list = []; C.on = new Set();
    try {
      const r = await fetch(`/api/arcade/cheats/${g.id}`).then((x) => x.json());
      C.list = r.cheats || []; C.on = new Set((r.enabled || []).filter((k) => C.list.some((c) => c.key === k))); C.source = r.source;
    } catch {}
    $('#cheatBtn').textContent = C.on.size ? `Cheats (${C.on.size})` : 'Cheats';
  }
  const cheatCodes = () => C.list.filter((c) => C.on.has(c.key)).map((c) => c.code);
  function setCheat(c, on) {
    if (on) C.on.add(c.key); else C.on.delete(c.key);
    toFrame({ k: 'cheats', list: cheatCodes() });
    if (L.stream) { send({ type: 'srv-cheats', list: cheatCodes() }); L.cheatsOn = cheatCodes().length; updateWho(); }
    send({ type: 'chat', text: `${on ? 'turned on' : 'turned off'} cheat: ${c.desc}` });
    fetch(`/api/arcade/cheats/${C.game}/enabled`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled: [...C.on] }) });
    $('#cheatBtn').textContent = C.on.size ? `Cheats (${C.on.size})` : 'Cheats';
  }
  function renderCheats() {
    const q = $('#cheatQ').value.trim().toLowerCase();
    const list = C.list.filter((c) => !q || c.desc.toLowerCase().includes(q));
    $('#cheatSrc').textContent = C.list.length ? `${C.list.length} for this game` : C.source === 'offline' ? 'Internet is off — add your own' : 'None found — add your own';
    $('#cheatList').innerHTML = list.slice(0, 400).map((c) => `<label class="${C.on.has(c.key) ? 'on' : ''}"><input type="checkbox" data-ck="${esc(c.key)}" ${C.on.has(c.key) ? 'checked' : ''}><span>${esc(c.desc)}</span>${c.custom && c.mine ? `<button class="x" data-del="${esc(c.key)}" title="Delete">✕</button>` : ''}</label>`).join('') || '<div class="tip">Nothing matches.</div>';
    $$('#cheatList [data-ck]').forEach((b) => b.onchange = () => {
      const c = C.list.find((x) => x.key === b.dataset.ck);
      b.parentElement.classList.toggle('on', b.checked); setCheat(c, b.checked);
    });
    $$('#cheatList [data-del]').forEach((b) => b.onclick = async (e) => { e.preventDefault(); await fetch(`/api/arcade/cheats/${C.game}/${b.dataset.del.slice(2)}`, { method: 'DELETE' }); C.on.delete(b.dataset.del); await loadCheats({ id: C.game }); renderCheats(); toFrame({ k: 'cheats', list: cheatCodes() }); });
  }
  $('#cheatBtn').onclick = () => { $('#cheatPanel').hidden = !$('#cheatPanel').hidden; if (!$('#cheatPanel').hidden) { renderCheats(); $('#cheatQ').focus(); } };
  $('#cheatClose').onclick = () => { $('#cheatPanel').hidden = true; $('#gameFrame').focus(); };
  $('#cheatQ').oninput = renderCheats;
  $('#cheatAdd').onsubmit = async (e) => {
    e.preventDefault();
    const r = await fetch(`/api/arcade/cheats/${C.game}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ desc: $('#caDesc').value, code: $('#caCode').value }) });
    if (!r.ok) return toast(esc((await r.json().catch(() => ({}))).error || 'Could not add that'));
    $('#caDesc').value = ''; $('#caCode').value = '';
    await loadCheats({ id: C.game }); renderCheats();
  };

  // ---------- voice chat (built in, like a console party) ----------
  // Everyone in voice talks to everyone else directly (WebRTC); the lobby only passes the
  // connection details along. Needs the https:// address (browsers only allow microphones there).
  const V = { on: false, stream: null, muted: false, peers: new Map(), inVoice: new Set(), talking: new Set(), ice: null, ctx: null };
  async function iceServers() { if (!V.ice) { try { V.ice = (await fetch('/api/party/ice').then((r) => r.json())).iceServers; } catch { V.ice = []; } } return V.ice; }
  async function joinVoice() {
    if (!window.isSecureContext || !navigator.mediaDevices) return toast('Voice chat needs the https:// address of JD (your subdomain) — browsers only allow microphones there.', 7000);
    try { V.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); }
    catch { return toast('No microphone, or it was blocked. Allow the microphone for this site and try again.', 6000); }
    V.on = true; V.muted = false;
    send({ type: 'voice', mode: 'jd' });
    watchLevel(L.me.id, V.stream);
    send({ type: 'g', k: 'rtc-hello' });
    voiceUi();
  }
  function leaveVoice() {
    send({ type: 'g', k: 'rtc-bye' });
    for (const id of [...V.peers.keys()]) dropPeer(id);
    V.stream?.getTracks().forEach((t) => t.stop());
    V.on = false; V.stream = null; V.talking.clear();
    send({ type: 'voice', mode: null });
    voiceUi();
  }
  function voiceUi() {
    $('#voiceBtn').textContent = V.on ? 'Leave voice' : 'Join voice';
    $('#voiceBtn').classList.toggle('on', V.on);
    $('#micBtn').hidden = !V.on || !L.inGame;
    $('#micBtn').textContent = V.muted ? 'Mic off' : 'Mic on';
    if (L.room) renderPlayers();
  }
  $('#voiceBtn').onclick = () => (V.on ? leaveVoice() : joinVoice());
  // Discord instead of (or as well as) JD voice: opens the lobby's Discord channel and shows it in the player list
  $('#discordBtn').addEventListener('click', () => { if (V.on) leaveVoice(); send({ type: 'voice', mode: 'discord' }); });
  $('#micBtn').onclick = () => { V.muted = !V.muted; V.stream?.getAudioTracks().forEach((t) => (t.enabled = !V.muted)); voiceUi(); };
  async function peer(id, initiator) {
    if (V.peers.has(id)) return V.peers.get(id);
    const pc = new RTCPeerConnection({ iceServers: await iceServers() });
    const p = { pc, audio: null };
    V.peers.set(id, p);
    V.stream.getTracks().forEach((t) => pc.addTrack(t, V.stream));
    pc.onicecandidate = (e) => { if (e.candidate) send({ type: 'g', k: 'rtc-ice', to: id, c: e.candidate.toJSON() }); };
    pc.ontrack = (e) => {
      if (!p.audio) { p.audio = new Audio(); p.audio.autoplay = true; $('#voiceAudio').appendChild(p.audio); }
      p.audio.srcObject = e.streams[0];
      p.audio.play().catch(() => toast('Click anywhere to hear voice chat'));
      watchLevel(id, e.streams[0]);
    };
    pc.onconnectionstatechange = () => { if (['failed', 'closed'].includes(pc.connectionState)) dropPeer(id); };
    if (initiator) {
      await pc.setLocalDescription(await pc.createOffer());
      send({ type: 'g', k: 'rtc-offer', to: id, sdp: pc.localDescription.toJSON() });
    }
    return p;
  }
  function dropPeer(id) { const p = V.peers.get(id); if (!p) return; try { p.pc.close(); } catch {} p.audio?.remove(); V.peers.delete(id); V.inVoice.delete(id); V.talking.delete(id); if (L.room) renderPlayers(); }
  async function voiceMsg(m) {
    const from = m.fid;
    if (!from || from === L.me?.id) return;
    try {
      switch (m.k) {
        case 'rtc-hello': V.inVoice.add(from); renderPlayers(); if (V.on) { await peer(from, true); send({ type: 'g', k: 'rtc-here', to: from }); } return;
        case 'rtc-here': V.inVoice.add(from); renderPlayers(); return;
        case 'rtc-bye': dropPeer(from); V.inVoice.delete(from); renderPlayers(); return;
        case 'rtc-offer': {
          V.inVoice.add(from);
          if (!V.on) return;
          const p = await peer(from, false);
          await p.pc.setRemoteDescription(m.sdp);
          await p.pc.setLocalDescription(await p.pc.createAnswer());
          send({ type: 'g', k: 'rtc-answer', to: from, sdp: p.pc.localDescription.toJSON() });
          return;
        }
        case 'rtc-answer': { const p = V.peers.get(from); if (p) await p.pc.setRemoteDescription(m.sdp); return; }
        case 'rtc-ice': { const p = V.peers.get(from); if (p && m.c) await p.pc.addIceCandidate(m.c).catch(() => {}); return; }
      }
    } catch (e) { console.warn('voice', e); }
  }
  // green ring on whoever is talking
  function watchLevel(id, stream) {
    try {
      V.ctx = V.ctx || new AudioContext();
      const src = V.ctx.createMediaStreamSource(stream), an = V.ctx.createAnalyser();
      an.fftSize = 512; src.connect(an);
      const buf = new Uint8Array(an.fftSize);
      const tick = () => {
        if (id === L.me?.id ? !V.on : !V.peers.has(id)) { V.talking.delete(id); return; }
        an.getByteTimeDomainData(buf);
        let peak = 0; for (const v of buf) peak = Math.max(peak, Math.abs(v - 128));
        const talk = peak > 18 && !(id === L.me.id && V.muted);
        if (talk !== V.talking.has(id)) { talk ? V.talking.add(id) : V.talking.delete(id); $$(`.prow[data-pid="${CSS.escape(id)}"]`).forEach((r) => r.classList.toggle('talking', talk)); }
        setTimeout(tick, 120);
      };
      tick();
    } catch {}
  }
  window.addEventListener('beforeunload', () => { if (V.on) send({ type: 'g', k: 'rtc-bye' }); });

  // ---------- LAN party ----------
  // Games from the PS2 / PS3 / Xbox / 360 / GameCube / Wii era run in an emulator on each person's PC.
  // JD picks the game, shares it if the host allows, and gives everyone the connection details
  // (a relay on the hub for xemu, RPCN for PS3, Dolphin's host code, XLink Kai for system-link games).
  async function lanPicker() {
    const box = $('#lanPanel'); box.hidden = false;
    const systems = await api(gUrl('lan-systems'));
    if (!systems.length) { box.innerHTML = '<h3>LAN party</h3><div class="tip">No PS2, PS3, Xbox, Xbox 360, GameCube, Wii or Dreamcast games in the library yet.</div><div class="row"><button class="btn small" id="lanX">Close</button></div>'; $('#lanX').onclick = () => renderLan(); return; }
    let sys = systems[0].id;
    const draw = async () => {
      const games = await api(gUrl(`lan-games?system=${sys}&q=${encodeURIComponent($('#lanQ')?.value || '')}`));
      $('#lanG').innerHTML = games.map((g) => `<button data-lg="${g.id}"><b>${esc(g.title)}</b><div class="tip">${g.year || ''} ${g.players ? '· ' + g.players + 'P' : ''}</div></button>`).join('') || '<div class="tip">No games.</div>';
      $$('[data-lg]').forEach((b) => b.onclick = () => send({ type: 'lan-select', gameId: Number(b.dataset.lg) }));
    };
    box.innerHTML = `<h3>Pick a LAN party game</h3><div class="row">${systems.map((s, i) => `<button class="chip${i ? '' : ' on'}" data-ls="${s.id}" style="--c:${s.color}">${esc(s.name)} <small>${s.games}</small></button>`).join('')}</div>
      <div class="row"><input class="inp" id="lanQ" placeholder="Search"><button class="btn small" id="lanX">Cancel</button></div><div class="langames" id="lanG"></div>`;
    $$('[data-ls]').forEach((b) => b.onclick = () => { sys = b.dataset.ls; $$('[data-ls]').forEach((x) => x.classList.toggle('on', x === b)); draw(); });
    let qT; $('#lanQ').oninput = () => { clearTimeout(qT); qT = setTimeout(draw, 250); };
    $('#lanX').onclick = () => renderLan();
    draw();
  }
  let lanT;
  async function renderLan() {
    const box = $('#lanPanel');
    clearTimeout(lanT);
    const lan = L.room?.lan;
    if (!lan) { box.hidden = true; box.innerHTML = ''; return; }
    let info = {};
    try { info = await api(gUrl('lan-info')); } catch {}
    const l = info.lan || lan;
    const home = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(info.you || '');
    const addr = home && info.homeAddr ? info.homeAddr : info.hostAddr || location.hostname;
    const relay = l.relay ? `${addr}:${l.relay.port}` : '';
    const steps = {
      xbox: `<ol><li>Open <b>xemu</b> → Machine → Settings → <b>Network</b>: turn it on, choose <b>UDP Tunnel</b>.</li><li>Remote address: <code>${esc(relay)}</code> · Local address: <code>0.0.0.0:9368</code></li><li>Start the game and pick <b>System Link</b>.</li></ol>${home ? '' : '<div class="tip">Playing from outside the house? The host’s router must forward UDP port ' + (l.relay?.port || '') + ' to the server.</div>'}`,
      x360: '<ol><li>Use <b>Xenia Canary Netplay</b> (the online build of Xenia).</li><li>Games with online modes: just pick Xbox Live/online in the game — Xenia’s public server finds the other players.</li><li>System-link (LAN) games: open the free <b>XLink Kai</b> app on each PC and join the game’s arena, then pick System Link in the game.</li></ol>',
      ps3: '<ol><li>In <b>RPCS3</b>: Configuration → <b>Network</b> → Network status <b>Connected</b>, PSN status <b>RPCN</b>. Make a free RPCN account (one each).</li><li>Add each other as friends by RPCN name, then use the game’s online menu.</li><li>LAN-only games: the free <b>XLink Kai</b> app (Windows) joins RPCS3 players as if on one network.</li></ol>',
      ps2: '<ol><li>In <b>PCSX2</b>: Settings → <b>Network &amp; HDD</b> → enable Ethernet, device type <b>PCAP Bridged</b>.</li><li>Open the free <b>XLink Kai</b> app on each PC and join the game’s arena.</li><li>Pick LAN / network play in the game. (Games with fan-run online servers: ask in chat — the JD app will set those up for you.)</li></ol>',
      gc: '<ol><li>Host: in <b>Dolphin</b> → Tools → <b>Start NetPlay</b> → Host → Connection: <b>Traversal Server</b> → pick the game → Host. Paste the <b>Host Code</b> below.</li><li>Everyone else: Tools → Start NetPlay → Connect → paste the code.</li></ol>',
      wii: '<ol><li>Host: in <b>Dolphin</b> → Tools → <b>Start NetPlay</b> → Host → Connection: <b>Traversal Server</b> → pick the game → Host. Paste the <b>Host Code</b> below.</li><li>Everyone else: Tools → Start NetPlay → Connect → paste the code.</li></ol>',
      dc: '<ol><li>In <b>Flycast</b>: Settings → <b>Network</b> → enable <b>DCNet</b> for games with online modes.</li><li>Pick the online mode in the game.</li></ol>'
    }[l.system] || '';
    const codeBox = ['gc', 'wii'].includes(l.system) || l.code ? (isHost() ? `<div class="row"><input class="inp" id="lanCode" placeholder="Paste the host code" value="${esc(l.code || '')}"><button class="btn small" id="lanCodeB">Share code</button></div>` : l.code ? `<div class="row">Host code: <code>${esc(l.code)}</code></div>` : '<div class="tip">Waiting for the host’s code…</div>') : '';
    box.hidden = false;
    box.style.setProperty('--c', l.color);
    box.innerHTML = `<div class="tip">LAN PARTY · ${esc(l.systemName)} · ${esc(l.emulator || '')}</div><h2>${esc(l.title)}</h2>
      <div class="tip">Everyone plays in the emulator on their own PC (the JD app will do all of this automatically).${l.relay ? ` Relay: ${l.relay.peers} connected.` : ''}</div>
      ${steps}${codeBox}
      <div class="row">${isHost() || L.room.shareRoms ? `<a class="btn small" href="${gUrl('lan-rom')}" download>Download the game${l.size ? ` (${l.size >= 1e9 ? (l.size / 1e9).toFixed(1) + ' GB' : Math.max(1, Math.round(l.size / 1e6)) + ' MB'})` : ''}</a>` : '<span class="tip">Use your own copy of the game.</span>'}${isHost() ? '<button class="btn small danger" id="lanEnd">End LAN party</button>' : ''}</div>`;
    if ($('#lanCodeB')) $('#lanCodeB').onclick = () => send({ type: 'lan-code', code: $('#lanCode').value });
    if ($('#lanEnd')) $('#lanEnd').onclick = () => send({ type: 'lan-select', gameId: null });
    lanT = setTimeout(() => { if (L.room?.lan && !$('#lanCode:focus')) renderLan(); }, 8000);
  }

  start();
})();
