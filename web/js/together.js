// Watch together (videos and photo slideshows) — the client side.
(function () {
  const JD = window.JD;
  const { api, toast, esc, $, $$, view, setCrumbs, backdrop } = JD;
  const M = window.JDMedia;
  let ws = null, room = null, skew = 0, quietUntil = 0, P = null, retry = 0;
  const now = () => Date.now() + skew;
  const quiet = (ms = 900) => (quietUntil = Date.now() + ms);

  // what the player tells us
  const party = {
    local(kind, pos) {
      if (!ws || Date.now() < quietUntil) return;
      ws.send(JSON.stringify({ t: 'state', playing: kind !== 'pause', pos, why: kind }));
    },
    closed() { if (!M.switching) leave(); },
    react(e) { ws?.send(JSON.stringify({ t: 'react', text: e })); fly(e); },
    chat(t) { ws?.send(JSON.stringify({ t: 'chat', text: t })); }
  };
  function target(st) { return st.pos + (st.playing ? (now() - st.at) / 1000 : 0); }
  async function apply(st) {
    if (!room) return;
    if (room.item.type === 'photos') { M.photos?.showIndex?.(st.i); return; }
    const pl = M.player;
    if (!pl || pl.id !== room.item.id) return;
    const t = target(st);
    quiet();
    if (Math.abs(pl.cur() - t) > 1.5) pl.seek(t);
    if (st.playing && pl.v.paused) pl.v.play().catch(() => {});
    if (!st.playing && !pl.v.paused) pl.v.pause();
  }
  function connect(code) {
    return new Promise((resolve, reject) => {
      ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws/watch?room=${code}`);
      ws.onmessage = async (e) => {
        const m = JSON.parse(e.data);
        if (m.t === 'welcome') { room = m.room; skew = m.now - Date.now(); retry = 0; resolve(room); }
        else if (m.t === 'state') { room.state = m.state; if (m.why) toast(`${esc(m.by)} ${m.why === 'pause' ? 'paused' : m.why === 'play' ? 'pressed play' : 'skipped'}`, 1800); apply(m.state); }
        else if (m.t === 'item') { room.item = m.item; room.state = m.state; toast(`${esc(m.by)} started ${esc(m.item.title)}`); quiet(2000); await M.play(m.item.id, { from: 0, party }); badge(); }
        else if (m.t === 'people') { room.people = m.people; if (m.joined) toast(`${esc(m.joined)} joined`); if (m.left) toast(`${esc(m.left)} left`); badge(); }
        else if (m.t === 'react') fly(m.text);
        else if (m.t === 'chat') toast(`<b>${esc(m.from)}</b> ${esc(m.text)}`, 5000);
      };
      ws.onerror = () => reject(new Error('Could not join'));
      ws.onclose = () => { if (room && retry++ < 5) setTimeout(() => connect(room.code).catch(() => {}), 1500); };
    });
  }
  function leave() { const w = ws; ws = null; room = null; try { w?.close(); } catch {} }
  function badge() {
    const b = $('#vplayer .vtop .state'); if (!b || !room) return;
    b.textContent = `WATCHING TOGETHER · ${room.people.length}`;
    if (!$('#vReact')) b.insertAdjacentHTML('afterend', `<span id="vReact" class="reacts">${['👍', '😂', '😮', '❤️', '👏'].map((e) => `<button class="vb" data-re="${e}">${e}</button>`).join('')}<button class="vb" id="vChat">Chat</button><button class="vb" id="vInv">Invite</button></span>`);
    $$('[data-re]').forEach((x) => x.onclick = () => party.react(x.dataset.re));
    $('#vChat').onclick = () => { const t = prompt('Message'); if (t) party.chat(t); };
    $('#vInv').onclick = () => invite(room.code);
  }
  function fly(e) {
    const host = $('#vplayer') || $('#pviewer') || document.body;
    const d = document.createElement('div'); d.className = 'flyemoji'; d.textContent = e; d.style.left = 10 + Math.random() * 70 + '%';
    host.appendChild(d); setTimeout(() => d.remove(), 2600);
  }
  async function invite(code) {
    const u = `${location.origin}/#/together/${code}`;
    try { await navigator.clipboard.writeText(u); toast('Invite link copied — anyone signed in to JD can join'); } catch { prompt('Invite link', u); }
  }

  M.party = {
    async start(item) {
      const pos = M.player && M.player.id === item.id ? M.player.cur() : 0;
      const r = await api('/api/media/together', { method: 'POST', body: JSON.stringify({ ...item, pos }) });
      await connect(r.code);
      invite(r.code);
      await M.play(item.id, { party, from: pos });
      badge();
    },
    async startPhotos(ids, i) {
      const r = await api('/api/media/together', { method: 'POST', body: JSON.stringify({ type: 'photos', ids, title: `${ids.length} photos` }) });
      await connect(r.code);
      room.state.i = i;
      ws.send(JSON.stringify({ t: 'state', playing: false, i }));
      M.photos.onStep = (n) => ws?.send(JSON.stringify({ t: 'state', playing: false, i: n }));
      invite(r.code);
      toast('Showing together — whoever has the remote moves everyone’s photo', 5000);
    },
    async join(code) {
      try {
        leave();
        const r = await connect(code);
        location.hash = '#/videos';
        if (r.item.type === 'photos') { location.hash = '#/photos'; setTimeout(() => { M.photos.openIds(r.item.ids, r.state.i || 0); M.photos.onStep = (n) => ws?.send(JSON.stringify({ t: 'state', playing: false, i: n })); }, 600); return; }
        if (r.item.type === 'video') { quiet(2000); await M.play(r.item.id, { party, from: target(r.state) }); badge(); setTimeout(() => apply(room.state), 1200); }
      } catch (e) { toast('That watch party has ended'); location.hash = '#/videos/party'; }
    },
    async page() {
      setCrumbs([['Movies & TV', '#/videos'], ['Watch together', '']]); backdrop('');
      const list = await api('/api/media/together');
      view.innerHTML = `<div class="listhead"><h1>Watch together</h1></div>
        <div class="tip" style="max-width:720px">Start any movie, show or home video with <b>Watch together</b> on its page, then send the invite link. Everyone sees the same moment — anyone can pause or skip, and JD keeps every screen in step. Works across the house and over the internet (everyone needs a JD account). Cameras come with the TV apps.</div>
        <div class="list" style="margin-top:16px">${list.map((r) => `<div class="li"><span class="state ok">LIVE</span><div class="grow"><b>${esc(r.item.title)}</b><div class="tip">${esc(r.host)} · ${r.people.map((p) => esc(p.name)).join(', ')}</div></div><a class="btn small primary nav" href="#/together/${r.code}">Join</a></div>`).join('') || '<div class="tip">Nobody is watching together right now.</div>'}</div>`;
    },
    party,
    next(n) { ws?.send(JSON.stringify({ t: 'item', item: { type: 'video', id: n.id, title: n.title } })); }
  };
})();
