// Live TV: a preview player on top, the guide grid below (channels down the side, time across).
(function () {
  const JD = window.JD;
  const { api, toast, esc, $, $$, view, setCrumbs, backdrop, setGlow, isAdmin } = JD;
  const M = window.JDMedia;
  const T = (M.tv = {});
  const SLOT = 30 * 60e3;               // one column = 30 minutes
  const PX = 240;                       // width of 30 minutes
  let hls = null, cur = null, groups = null, timer = null;
  const st = { group: sessionStorage.getItem('jd.tvg') || '', fav: false, q: '', offset: 0, channels: [], start: 0 };

  function stop() { if (hls) { hls.destroy(); hls = null; } const v = $('#tvV'); if (v) { v.removeAttribute('src'); v.load(); } }
  T.leave = () => { stop(); clearInterval(timer); };

  // in the Android / Fire TV app, channels play full screen in the app's own player
  const native = () => document.documentElement.classList.contains('native') && !!M.nativeLive;
  async function playChannel(id, big) {
    if (native()) return M.nativeLive(id);
    const v = $('#tvV');
    if (!v) return;
    stop();
    const c = await api(`/api/tv/channels/${id}/play`);
    cur = c;
    $('#tvNow').innerHTML = nowHtml(c);
    $$('.gch').forEach((x) => x.classList.toggle('on', Number(x.dataset.ch) === c.id));
    const fallback = () => { stop(); v.src = c.fallback; v.play().catch(() => {}); };
    if (c.type === 'hls' && !v.canPlayType('application/vnd.apple.mpegurl') && window.Hls?.isSupported()) {
      hls = new window.Hls({ lowLatencyMode: true, backBufferLength: 30 });
      hls.loadSource(c.url); hls.attachMedia(v);
      let tries = 0;
      hls.on(window.Hls.Events.ERROR, (e, d) => { if (!d.fatal) return; if (d.type === 'networkError' && tries++ < 2) hls.startLoad(); else { toast('That channel isn’t answering — trying another way'); fallback(); } });
    } else v.src = c.url;
    v.onerror = () => { if (v.src && !v.src.includes('/remux')) fallback(); else toast(`${esc(c.name)} is off the air right now`); };
    v.play().catch(() => {});
    if (big) $('#tvPlayer').requestFullscreen?.().catch(() => {});
  }
  // Guide times are stored in UTC and shown in this screen's time zone (or the one chosen in Settings → General)
  const tz = () => JD.S.info?.settings?.timezone || undefined;
  const fmtT = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', timeZone: tz() });
  function nowHtml(c) {
    const ch = st.channels.find((x) => x.id === c.id) || c;
    const now = Date.now();
    const p = (ch.programs || []).find((x) => x.start <= now && x.stop > now);
    const n = (ch.programs || []).find((x) => x.start >= (p ? p.stop : now));
    return `<div class="tvch">${c.logo ? `<img src="${esc(c.logo)}" alt="" onerror="this.remove()">` : ''}<b>${esc(c.name)}</b>${c.number ? `<span class="pill">${c.number}</span>` : ''}<button class="chip nav" id="tvFav">${c.favorite ? '★ Favorite' : '☆ Favorite'}</button><button class="chip nav" id="tvRec">● Record</button></div>
      ${p ? `<h2>${esc(p.title)}</h2><div class="tip">${fmtT(p.start)} – ${fmtT(p.stop)}${p.sub ? ' · ' + esc(p.sub) : ''}</div><i class="pbar big"><b style="width:${Math.round(((now - p.start) / (p.stop - p.start)) * 100)}%"></b></i><p>${esc((p.descr || '').slice(0, 280))}</p>` : '<h2>Live</h2><div class="tip">No guide information for this channel.</div>'}
      ${n ? `<div class="tip">Next: <b>${esc(n.title)}</b> at ${fmtT(n.start)}</div>` : ''}`;
  }
  // ---- DVR: record what you're watching: until the show is over, or until you stop it ----
  async function recordLive(ch) {
    if (document.fullscreenElement) await document.exitFullscreen().catch(() => {});
    const d = await api(`/api/dvr/now?channel=${ch.id}`), p = d.program, on = d.recording;
    const opt = (k, label, main) => `<button class="btn${main ? ' primary' : ''} nav" data-now="${k}"${main ? ' data-autofocus' : ''}>${label}</button>`;
    const m = JD.modal(`<h2>${on ? 'Recording now' : 'Record'}</h2><div class="tip">${esc(ch.name)}${p ? ` · ${esc(p.title)} · ends ${fmtT(p.stop)}` : ''}${on ? `<br>${on.open ? 'Records until you stop it' : `Records until ${fmtT(on.stop)}`}` : ''}</div>
      <div class="actions" style="margin-top:16px;flex-wrap:wrap">
        ${on ? opt('end', '■ Stop recording', true) : ''}
        ${p && !(on && !on.open) ? opt('show', 'Until this show is over', !on) : ''}
        ${!p && !on ? opt('60', 'For 1 hour', true) : ''}
        ${on && on.open ? '' : opt('stop', 'Keep recording until I stop it')}
        ${p && !on ? opt('new', 'Series: new episodes only') + opt('all', 'Series: every episode') : ''}<button class="btn nav" data-close>Cancel</button></div>`);
    JD.$$('[data-now]', m).forEach((b) => b.onclick = async () => {
      const k = b.dataset.now; JD.closeModal();
      try {
        if (k === 'end') { await api(`/api/dvr/${on.id}`, { method: 'DELETE' }); return toast('Recording stopped. It’s in Live TV → Recordings'); }
        if (k === 'new' || k === 'all') return await recordSeries(ch.id, ch.name, p.title, k);
        const j = await api('/api/dvr/now', { method: 'POST', body: JSON.stringify({ channelId: ch.id, until: k }) });
        toast(j.open ? 'Recording until you stop it (8 hours at most)' : `Recording until ${fmtT(j.stop)}`, 5000);
        setTimeout(async () => { const x = (await api(`/api/dvr/now?channel=${ch.id}&job=${j.id}`)).job; if (x && x.status === 'failed') toast(`The recording didn’t work: ${esc(x.error || '')}`, 8000); }, 8000);
      } catch (e) { toast(esc(e.message), 6000); }
    });
  }
  async function recordSeries(channelId, channel, title, mode) {
    const r = await api('/api/dvr', { method: 'POST', body: JSON.stringify({ channelId, title, series: true, mode }) });
    toast(`${mode === 'all' ? 'Every episode' : 'New episodes'} of “${esc(title)}” on ${esc(channel)} will be recorded. ${r.coming ? `${r.coming} in the guide so far` : 'None in the guide yet'}`, 6000);
  }
  // ---- DVR: record one showing or a series ----
  function recordMenu(ch, p) {
    if (!p || (p.start <= Date.now() && p.stop > Date.now())) return recordLive(ch);
    const m = JD.modal(`<h2>Record</h2><div class="tip">${esc(ch.name)}</div>
      ${p ? `<h3 style="margin:10px 0 2px">${esc(p.title)}</h3><div class="tip">${new Date(p.start).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', timeZone: tz() })} · ${fmtT(p.start)} – ${fmtT(p.stop)}${p.sub ? ' · ' + esc(p.sub) : ''}</div>` : '<div class="tip" style="margin-top:8px">No guide information — record the channel for a set time.</div>'}
      <div class="actions" style="margin-top:16px;flex-wrap:wrap">
        ${p ? `<button class="btn primary nav" data-rec="one">● Record this</button><button class="btn nav" data-rec="new">Series: new episodes only</button><button class="btn nav" data-rec="all">Series: every episode</button>` : `${[30, 60, 120].map((n) => `<button class="btn nav" data-rec="${n}">Next ${n < 60 ? n + ' min' : n / 60 + ' hr'}</button>`).join('')}`}
        ${p && p.start <= Date.now() ? '' : `<button class="btn nav" data-rec="watch">Watch channel</button>`}<button class="btn nav" data-close>Cancel</button></div>`);
    JD.$$('[data-rec]', m).forEach((b) => b.onclick = async () => {
      const k = b.dataset.rec;
      if (k === 'watch') { JD.closeModal(); return playChannel(ch.id); }
      if (k === 'new' || k === 'all') { JD.closeModal(); return recordSeries(ch.id, ch.name, p.title, k).catch((e) => toast(esc(e.message), 6000)); }
      const body = k === 'one' ? { channelId: ch.id, title: p.title, sub: p.sub, start: p.start, stop: p.stop } : { channelId: ch.id, title: ch.name, start: Date.now(), stop: Date.now() + Number(k) * 60e3 };
      try { await api('/api/dvr', { method: 'POST', body: JSON.stringify(body) }); JD.closeModal(); toast('Recording scheduled. JD records it even if this device is off'); } catch (e) { toast(esc(e.message), 6000); }
    });
  }
  T.recordMenu = recordMenu;
  // the app on a TV: whatever is highlighted in the guide is described on top; ☰ on a channel = favorite / record
  document.addEventListener('focusin', (e) => {
    const b = native() && e.target.closest?.('#guide [data-ch]'); if (!b) return;
    const ch = st.channels.find((x) => x.id === Number(b.dataset.ch)); if (!ch) return;
    const now = Date.now(), at = Number(b.dataset.later) || now, p = (ch.programs || []).find((x) => x.start <= at && x.stop > at);
    $('#tvNow').innerHTML = `<h2>${esc(p ? p.title : ch.name)}</h2><div class="tip">${ch.number ? ch.number + ' · ' : ''}${esc(ch.name)}${ch.favorite ? ' ★' : ''}${p ? ` · ${fmtT(p.start)} – ${fmtT(p.stop)}` : ''} &nbsp; ${b.dataset.later ? 'OK to record' : 'OK to watch · ☰ favorite or record'}</div>${p?.descr ? `<div class="tip">${esc(p.descr.slice(0, 140))}</div>` : ''}`;
  });
  document.addEventListener('keydown', (e) => {
    const b = e.key === 'ContextMenu' && native() && document.activeElement?.closest?.('#guide [data-ch], #favs [data-ch]'); if (!b) return;
    e.preventDefault(); e.stopPropagation();
    const ch = st.channels.find((x) => x.id === Number(b.dataset.ch)), now = Date.now(); if (!ch) return;
    const m = JD.modal(`<h2>${esc(ch.name)}</h2><div class="actions" style="margin-top:14px;flex-wrap:wrap"><button class="btn nav" data-o="fav" data-autofocus>${ch.favorite ? 'Remove from favorites' : '★ Add to favorites'}</button><button class="btn nav" data-o="rec">● Record</button><button class="btn nav" data-close>Cancel</button></div>`);
    $$('[data-o]', m).forEach((x) => x.onclick = async () => {
      JD.closeModal();
      if (x.dataset.o === 'rec') return recordMenu(ch, (ch.programs || []).find((y) => y.start <= now && y.stop > now));
      ch.favorite = (await api(`/api/tv/channels/${ch.id}/favorite`, { method: 'POST' })).favorite; toast(ch.favorite ? `${esc(ch.name)} is in your favorites` : `${esc(ch.name)} removed from favorites`); b.focus();
    });
  }, true);
  document.addEventListener('click', (e) => {
    if (!/^tvRec2?$/.test(e.target.id) || !cur) return;
    const ch = st.channels.find((x) => x.id === cur.id) || cur, now = Date.now();
    recordMenu(ch, (ch.programs || []).find((x) => x.start <= now && x.stop > now));
  });
  document.addEventListener('click', async (e) => {
    if (e.target.id !== 'tvFav' || !cur) return;
    const r = await api(`/api/tv/channels/${cur.id}/favorite`, { method: 'POST' });
    cur.favorite = r.favorite; $('#tvFav').textContent = r.favorite ? '★ Favorite' : '☆ Favorite';
  });

  // All channels load at once, and what's on them fills in by itself.
  // Only the rows on (and near) the screen are drawn, so thousands of channels stay quick, even on a small TV box.
  const ROW = 64, PAGE = 500;
  let turn = 0, drawn = new Map();
  /** shift = same channels, another time: stay on the same row. */
  async function load(shift) {
    const me = ++turn, box = $('#guide'); if (!box) return;
    const here = () => me === turn && $('#guide') === box;
    const get = async (url, body) => {
      for (let i = 0; ; i++) {
        try { return await api(url, body && { method: 'POST', body: JSON.stringify(body) }); }
        catch (e) { if (i > 2 || !here()) throw e; await new Promise((r) => setTimeout(r, 1500 * (i + 1))); }
      }
    };
    try {
      if (shift === true && st.channels.length) { st.channels.forEach((c) => { c.programs = null; }); frame(); }
      else {
        const qs = { names: 1 };
        if (st.group) qs.group = st.group;
        if (st.fav) qs.fav = '1';
        if (st.q) qs.q = st.q;
        const g = await get(`/api/tv/guide?${new URLSearchParams(qs)}`); if (!here()) return;
        st.channels = g.channels; box.scrollTop = 0; frame();
      }
      // then what's on, for all of them: always the part you're looking at first
      const list = st.channels, start = st.start;
      for (;;) {
        const top = Math.max(0, Math.floor(box.scrollTop / ROW) - 10), ids = [];
        for (let k = 0; k < list.length && ids.length < (list[top] && !list[top].programs ? 60 : PAGE); k++) { const c = list[(top + k) % list.length]; if (!c.programs) ids.push(c.id); }
        if (!ids.length) break;
        const p = (await get('/api/tv/guide/programs', { ids, start, hours: 3 })).programs; if (!here()) return;
        const at = new Set(ids); for (const c of list) if (at.has(c.id)) c.programs = p[c.id] || [];
        draw(true);
      }
    } catch (e) { if (here()) toast(`Couldn’t load the guide: ${esc(e.message)}`, 6000); }
  }
  function frame() {
    const s = st.start, cols = [...Array(6)].map((_, i) => `<span style="width:${PX}px">${fmtT(s + i * SLOT)}</span>`).join('');
    const nowX = ((Date.now() - s) / SLOT) * PX, box = $('#guide'), f = document.activeElement?.closest?.('#guide .grow2'), y = box.scrollTop, x = box.scrollLeft;
    const had = f && { i: Number(f.dataset.i), id: document.activeElement.dataset.ch };
    box.innerHTML = `<div class="ghead"><span class="gcorner">${new Date(s).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', timeZone: tz() })}<small id="gCount"></small></span><div class="gtimes">${cols}</div></div>
      <div class="gbody" id="gBody"><i class="gnow" style="left:calc(var(--chw) + ${nowX}px)"></i>${st.channels.length ? '' : `<div class="empty-state"><p>No channels${st.q ? ' match' : ''}.</p></div>`}</div>`;
    drawn = new Map(); size(); box.scrollTop = y; box.scrollLeft = x; draw();
    if (had) $(`#guide .gch[data-ch="${had.id}"]`)?.focus({ preventScroll: true });
    box.onscroll = () => draw();
  }
  function size() {
    const b = $('#gBody'), n = st.channels.length, c = $('#gCount'); if (!b) return;
    if (n) b.style.height = `${n * ROW}px`;
    if (c) c.textContent = `${n.toLocaleString()} channel${n === 1 ? '' : 's'}`;
  }
  function rowHtml(c) {
    const s = st.start, end = s + 6 * SLOT;
    const progs = (c.programs || []).filter((p) => p.stop > s && p.start < end).map((p) => {
      const a = Math.max(p.start, s), b = Math.min(p.stop, end);
      const now = p.start <= Date.now() && p.stop > Date.now();
      return `<button class="gp nav${now ? ' now' : ''}" data-ch="${c.id}"${p.start > Date.now() ? ` data-later="${p.start}"` : ''} style="left:${((a - s) / SLOT) * PX}px;width:${Math.max(18, ((b - a) / SLOT) * PX - 4)}px" title="${esc(p.title)} · ${fmtT(p.start)}–${fmtT(p.stop)}"><b>${esc(p.title)}</b><span>${fmtT(p.start)}${p.sub ? ' · ' + esc(p.sub) : ''}</span></button>`;
    }).join('') || `<button class="gp nav empty" data-ch="${c.id}" style="left:0;width:${6 * PX - 4}px"><b>${esc(c.name)}</b><span>${c.programs ? 'Live · no guide information' : 'Loading…'}</span></button>`;
    return `<button class="gch nav${cur?.id === c.id ? ' on' : ''}" data-ch="${c.id}">${c.logo ? `<img loading="lazy" src="${esc(c.logo)}" alt="" onerror="this.remove()">` : ''}<span>${c.number ? `<small>${c.number}</small>` : ''}${esc(c.name)}</span>${c.favorite ? '<i>★</i>' : ''}</button><div class="glane">${progs}</div>`;
  }
  /** Draw the rows around what's on screen; `again` = the programs changed. */
  function draw(again) {
    const box = $('#guide'), body = $('#gBody'); if (!box || !body) return;
    wireApp();
    const near = Math.max(box.clientHeight, 500), a = Math.max(0, Math.floor((box.scrollTop - near) / ROW)), z = Math.min(st.channels.length, Math.ceil((box.scrollTop + box.clientHeight + near) / ROW));
    const f = document.activeElement?.closest?.('#guide .grow2');
    const need = new Set(), fi = f ? Number(f.dataset.i) : -1;
    for (let i = a; i < z; i++) need.add(i);
    if (fi >= 0) for (let i = Math.max(0, fi - 10); i < Math.min(st.channels.length, fi + 11); i++) need.add(i);     // the next rows are there before you get to them
    for (const [i, el] of drawn) if (!need.has(i)) { el.remove(); drawn.delete(i); }
    for (const i of need) {
      const c = st.channels[i]; let el = drawn.get(i);
      if (el && (!again || el._p === c.programs)) continue;
      const foc = el && el === f ? document.activeElement : null;
      if (!el) { el = document.createElement('div'); el.className = 'grow2'; el.dataset.i = i; el.style.top = `${i * ROW}px`; body.append(el); drawn.set(i, el); }
      el.innerHTML = rowHtml(c); el._p = c.programs;
      if (foc) (el.querySelector(foc.classList.contains('gch') ? '.gch' : '.gp') || el.querySelector('.gch')).focus({ preventScroll: true });
    }
  }
  document.addEventListener('focusin', (e) => { if (e.target.closest?.('#guide .grow2')) draw(); });
  // Back, deep in the channels: the first one goes to the top of the list, the next one leaves Live TV
  document.addEventListener('nav:back', (e) => {
    const box = $('#guide'); if (!box || !location.hash.startsWith('#/tv') || $('#modal') || $('#spine.wide')) return;
    e.stopImmediatePropagation();
    if (M.back?.()) return;
    const row = document.activeElement?.closest?.('#guide .grow2');
    if (box.scrollTop < ROW && !(row && Number(row.dataset.i) > 0)) { location.hash = '#/'; return; }
    document.activeElement?.blur(); box.scrollTo({ top: 0, left: 0, behavior: 'instant' }); draw();
    const f = $('#guide .grow2[data-i="0"] .gch'); if (f) window.JDNav ? window.JDNav.focus(f) : f.focus();
  }, true);
  document.addEventListener('click', (e) => {
    const b = e.target.closest?.('#guide [data-ch]'); if (!b) return;
    const id = Number(b.dataset.ch);
    if (b.dataset.later) { const ch = st.channels.find((x) => x.id === id); return recordMenu(ch, ch.programs.find((x) => x.start === Number(b.dataset.later))); }
    return cur?.id === id ? $('#tvPlayer').requestFullscreen?.().catch(() => {}) : playChannel(id);
  });
  /** The TV app: Up/Down in its player goes through the whole list, and coming back lands on the channel you were on. */
  function wireApp() {
    const N = window.JDNative; if (!M.nativeLive || M.nativeLive.all || !N || !N.playLive) return;
    const one = M.nativeLive, done = M.nativeDone;
    M.nativeLive = function (id, name) {
      const l = $('#guide') || $('#favs') ? st.channels : [], i = l.findIndex((c) => c.id === id);
      if (i < 0) return one(id, name);
      if (M.tv && M.tv.leave) M.tv.leave();
      N.playLive(JSON.stringify({ kind: 'live', channels: l.map((c) => ({ id: c.id, number: c.number ? String(c.number) : '', name: c.name })), index: i }));
    };
    M.nativeLive.all = true;
    M.nativeDone = function (r) {
      const box = $('#guide'), i = r && r.channel && box ? st.channels.findIndex((c) => c.id === r.channel) : -1;
      if (i >= 0 && !drawn.has(i)) { box.scrollTop = Math.max(0, i * ROW - box.clientHeight / 2); draw(); }
      return done.apply(this, arguments);
    };
  }

  async function guidePage(opts = {}) {
    setCrumbs([['Live TV', '']]); setGlow(null); backdrop('');
    const srcs = await api('/api/tv/sources');
    if (!srcs.length) {
      view.innerHTML = `<div class="empty-state"><h2>No channels yet</h2><p>Add a channel list (an M3U link). JD includes the popular free ones — Free-TV, iptv-org, Pluto, Samsung TV Plus and more.</p>${isAdmin() ? '<a class="btn primary nav" href="#/settings/livetv">Add channels</a>' : ''}</div>`;
      return;
    }
    groups = await api('/api/tv/groups');
    st.fav = !!opts.fav; st.offset = 0;
    st.start = Math.floor((Date.now() - 15 * 60e3) / SLOT) * SLOT;
    view.innerHTML = `<section class="tvtop">
        <div class="tvplayer" id="tvPlayer"><video id="tvV" playsinline autoplay></video><button class="tvfs tvrec nav" id="tvRec2">● Record</button><button class="tvfs nav" id="tvFs" title="Full screen (F)">⛶ Full screen</button><div class="tvbanner" id="tvBanner" hidden></div></div>
        <div class="tvnow" id="tvNow"><h2>Pick a channel</h2><div class="tip">${native() ? 'OK to watch. ☰ on a channel to favorite or record it.' : 'Click a channel to watch it here. Click it again (or press Enter twice) for full screen.'}</div></div>
      </section>
      <div class="tvbar"><button class="chip nav tvonly" id="tvFs2">⛶ Full screen</button><button class="chip nav${!st.fav && !st.group ? ' on' : ''}" data-gr="">All</button><button class="chip nav${st.fav ? ' on' : ''}" data-gr="★">★ Favorites</button>
        ${groups.filter((g) => g.name).slice(0, 40).map((g) => `<button class="chip nav${st.group === g.name ? ' on' : ''}" data-gr="${esc(g.name)}">${esc(g.name)} <small>${g.n}</small></button>`).join('')}
        <label class="search small"><input id="tvQ" class="nav" placeholder="Find a channel" value="${esc(st.q)}"></label>
        <a class="chip nav" href="#/tv/find">🔍 Find a show</a><a class="chip nav" href="#/tv/recordings">● Recordings</a><button class="chip nav" id="gPrev">◂ Earlier</button><button class="chip nav" id="gNowB">Now</button><button class="chip nav" id="gNext">Later ▸</button></div>
      <div class="guide" id="guide"><div class="tip" style="padding:20px">Loading the guide…</div></div>`;
    $$('[data-gr]').forEach((b) => b.onclick = () => {
      if (b.dataset.gr === '★') { st.fav = true; st.group = ''; } else { st.fav = false; st.group = b.dataset.gr; }
      sessionStorage.setItem('jd.tvg', st.group);
      $$('[data-gr]').forEach((x) => x.classList.toggle('on', x === b)); load();
    });
    let qT; $('#tvQ').oninput = (e) => { clearTimeout(qT); qT = setTimeout(() => { st.q = e.target.value.trim(); load(); }, 300); };
    $('#gPrev').onclick = () => { st.start -= 2 * SLOT; load(true); };
    $('#gNext').onclick = () => { st.start += 2 * SLOT; load(true); };
    $('#gNowB').onclick = () => { st.start = Math.floor((Date.now() - 15 * 60e3) / SLOT) * SLOT; load(true); };
    $('#tvV').ondblclick = () => $('#tvPlayer').requestFullscreen?.().catch(() => {});
    wireApp(); st.channels = [];
    // carry on as soon as the channels show; what's on comes in right behind them
    await new Promise((r) => { load().then(r, r); const t = setInterval(() => { if (st.channels.length || !$('#guide')) { clearInterval(t); r(); } }, 50); });
    clearInterval(timer);
    timer = setInterval(() => { if (!$('#guide')) return clearInterval(timer); const n = $('.gnow'); if (n) n.style.left = `calc(var(--chw) + ${((Date.now() - st.start) / SLOT) * PX}px)`; if (cur && !native()) $('#tvNow').innerHTML = nowHtml(cur); }, 30000);
    if (opts.channel) playChannel(opts.channel);
    else if (!native()) { const last = (await api('/api/tv/now'))[0]; if (last) playChannel(last.id); }
    $('.gch')?.focus({ preventScroll: true });
  }
  // ---------- Favorites: big tiles with what's on now; click to watch ----------
  async function favPage() {
    setCrumbs([['Live TV', '#/tv'], ['Favorites', '']]); setGlow(null); backdrop('');
    st.start = Math.floor((Date.now() - 15 * 60e3) / SLOT) * SLOT;
    const g = await api(`/api/tv/guide?fav=1&hours=4&limit=200&start=${Date.now() - 3 * 3600e3}`);
    turn++; st.channels = g.channels; wireApp();
    view.innerHTML = `<section class="tvtop">
        <div class="tvplayer" id="tvPlayer"><video id="tvV" playsinline autoplay></video><button class="tvfs tvrec nav" id="tvRec2">● Record</button><button class="tvfs nav" id="tvFs" title="Full screen (F)">⛶ Full screen</button><div class="tvbanner" id="tvBanner" hidden></div></div>
        <div class="tvnow" id="tvNow"><h2>Your favorite channels</h2><div class="tip">Pick one below. Click it again for full screen.</div></div>
      </section>
      <div class="section-h"><h2>★ Favorites</h2><span class="muted">${g.channels.length} channel${g.channels.length === 1 ? '' : 's'}</span><a class="chip nav" href="#/tv" style="margin-left:auto">Full guide</a></div>
      <div class="favgrid" id="favs"></div>`;
    const tiles = () => {
      const now = Date.now();
      $('#favs').innerHTML = st.channels.map((c) => {
        const p = (c.programs || []).find((x) => x.start <= now && x.stop > now);
        const n = (c.programs || []).find((x) => x.start >= (p ? p.stop : now));
        return `<div class="favt${cur?.id === c.id ? ' on' : ''}"><button class="favb nav" data-ch="${c.id}">
            <div class="favlogo">${c.logo ? `<img loading="lazy" src="${esc(c.logo)}" alt="" onerror="this.replaceWith(Object.assign(document.createElement('b'),{textContent:${esc(JSON.stringify(c.name.slice(0, 2)))}}))">` : `<b>${esc(c.name.slice(0, 2))}</b>`}</div>
            <div class="favtx"><span class="favname">${c.number ? `<small>${c.number}</small> ` : ''}${esc(c.name)}</span>
              <b class="favon">${p ? esc(p.title) : 'Live'}</b>
              ${p ? `<i class="pbar"><b style="width:${Math.round(((now - p.start) / (p.stop - p.start)) * 100)}%"></b></i><span class="tip">${fmtT(p.start)} – ${fmtT(p.stop)}${n ? ` · Next: ${esc(n.title)}` : ''}</span>` : '<span class="tip">No guide information</span>'}</div></button>
          <button class="favx nav" data-unfav="${c.id}" title="Remove from favorites">★</button></div>`;
      }).join('') || '<div class="empty-state"><h2>No favorites yet</h2><p>In the guide, pick a channel and press ☆ Favorite. They’ll all show up here.</p><a class="btn nav" href="#/tv">Open the guide</a></div>';
      $$('#favs [data-ch]').forEach((b) => b.onclick = () => { const id = Number(b.dataset.ch); if (cur?.id === id) $('#tvPlayer').requestFullscreen?.().catch(() => {}); else playChannel(id).then(tiles); });
      $$('#favs [data-unfav]').forEach((b) => b.onclick = async () => { await api(`/api/tv/channels/${b.dataset.unfav}/favorite`, { method: 'POST' }); st.channels = st.channels.filter((c) => c.id !== Number(b.dataset.unfav)); tiles(); });
    };
    tiles();
    $('#tvV').ondblclick = () => $('#tvPlayer').requestFullscreen?.().catch(() => {});
    clearInterval(timer);
    timer = setInterval(() => { if (!$('#favs')) return clearInterval(timer); tiles(); if (cur) $('#tvNow').innerHTML = nowHtml(cur); }, 30000);
    const last = (await api('/api/tv/now')).find((c) => c.favorite) || st.channels[0];
    if (last && !native()) { await playChannel(last.id); tiles(); }
    $('#favs .favb')?.focus({ preventScroll: true });
  }

  // ---------- full screen: button, F key, double-click; Up/Down change channel while full screen ----------
  const fs = () => { const p = $('#tvPlayer'); if (!p) return; if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); else p.requestFullscreen?.().catch(() => {}); };
  document.addEventListener('click', (e) => { if (e.target.closest && e.target.closest('#tvFs, #tvFs2')) fs(); });
  document.addEventListener('keydown', (e) => {
    if (!$('#tvPlayer') || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '')) return;
    if (e.key === 'f' || e.key === 'F') { e.preventDefault(); fs(); return; }
    // TV remote: Play/Pause or the ☰ menu button = full screen from anywhere on the Live TV page
    if (document.documentElement.classList.contains('tv') && cur && (e.key === 'MediaPlayPause' || e.key === 'ContextMenu' || e.key === 'MediaPlay') && document.fullscreenElement !== $('#tvPlayer')) { e.preventDefault(); e.stopPropagation(); fs(); return; }
    if (document.fullscreenElement !== $('#tvPlayer') || !cur || !st.channels.length) return;
    const step = e.key === 'ArrowUp' || e.key === 'ChannelUp' || e.key === 'PageUp' ? -1 : e.key === 'ArrowDown' || e.key === 'ChannelDown' || e.key === 'PageDown' ? 1 : 0;
    if (!step) return;
    e.preventDefault(); e.stopPropagation();
    const i = st.channels.findIndex((c) => c.id === cur.id);
    const next = st.channels[(i + step + st.channels.length) % st.channels.length];
    playChannel(next.id).then(() => { const b = $('#tvBanner'); if (!b) return; const now = Date.now(); const p = (next.programs || []).find((x) => x.start <= now && x.stop > now); b.innerHTML = `<b>${next.number ? next.number + ' · ' : ''}${esc(next.name)}</b>${p ? `<span>${esc(p.title)}</span>` : ''}`; b.hidden = false; clearTimeout(b._t); b._t = setTimeout(() => (b.hidden = true), 3500); });
  }, true);

  // ---- Recordings ----
  const gb = (n) => (n >= 1e12 ? (n / 1e12).toFixed(1) + ' TB' : n >= 1e10 ? Math.round(n / 1e9) + ' GB' : (n / 1e9).toFixed(1) + ' GB');
  const when = (t) => `${new Date(t).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', timeZone: tz() })} ${fmtT(t)}`;
  function spaceHtml(x) {
    if (!x.online) return '<div class="dspace bad"><b>The recording drive isn’t connected</b><div class="tip">Nothing can be recorded until it’s back.</div></div>';
    const cap = x.limit || (x.left === null ? x.used + x.free : x.used + x.left), pc = cap ? Math.min(100, Math.round((x.used / cap) * 100)) : 100;
    const short = x.left !== null && x.need > x.left && !x.full;
    const h = x.hours === null ? '' : x.hours >= 1 ? `about ${Math.floor(x.hours)} more hour${Math.floor(x.hours) === 1 ? '' : 's'} of TV` : 'less than an hour of TV';
    return `<div class="dspace${x.full ? ' bad' : short || pc >= 90 ? ' warn' : ''}"><b>${x.full ? (x.why === 'disk' ? 'The drive is full' : 'Recording space is full') : `${gb(x.used)} of ${gb(cap)} used`}</b>
      <i class="dbar${pc >= 90 ? ' hot' : ''}"><b style="width:${pc}%"></b></i>
      <div class="tip">${x.full ? (x.whenFull === 'oldest' ? 'Everything left is marked Keep. ' : '') + 'New recordings can’t start until you delete some.' : `Room for ${h}. ${gb(x.free)} free on the drive.`}${short ? ` <b>The shows coming up need about ${gb(x.need)}. ${x.whenFull === 'oldest' ? 'The oldest recordings will be deleted to fit them.' : 'Delete some to fit them all.'}</b>` : ''}</div></div>`;
  }
  const rec = { sort: sessionStorage.getItem('jd.recsort') || 'new', open: new Set() };
  function recPlayer(j, url, at) {
    const rec = at !== undefined;
    const m = JD.modal(`<h2>${esc(j.title)}${rec ? ' <span class="state warn">REC</span>' : ''}</h2><video controls autoplay playsinline style="width:min(80vw,1100px);max-width:100%;max-height:62vh;border-radius:12px;background:#000"></video>
      <div class="actions" style="flex-wrap:wrap"><button class="btn nav" data-by="-30">−30 s</button><button class="btn primary nav" data-pp>Pause</button><button class="btn nav" data-by="30">+30 s</button><button class="btn nav" data-by="300">+5 min</button>${rec ? '<button class="btn nav" data-live>Go to live</button>' : ''}<button class="btn nav" data-close>Close</button></div>`);
    m.classList.add('wide');
    const v = $('video', m), end = () => (v.seekable.length ? v.seekable.end(v.seekable.length - 1) : v.duration || 0), pp = $('[data-pp]', m);
    let hls = null;
    if (rec && window.Hls?.isSupported()) {
      hls = new window.Hls({ startPosition: at, maxBufferLength: 40, backBufferLength: 60 });
      let tries = 0; hls.on(window.Hls.Events.ERROR, (e, d) => { if (!d.fatal) return; if (tries++ > 5) return toast('This recording can’t be played here until it’s finished', 6000); d.type === 'mediaError' ? hls.recoverMediaError() : setTimeout(() => hls.startLoad(), 2000); });
      hls.loadSource(url); hls.attachMedia(v);
    } else { v.src = url; if (rec) v.addEventListener('loadedmetadata', () => { v.currentTime = at; }, { once: true }); }
    v.onplay = v.onpause = () => { pp.textContent = v.paused ? 'Play' : 'Pause'; };
    pp.onclick = () => (v.paused ? v.play().catch(() => {}) : v.pause());
    $$('[data-by]', m).forEach((b) => b.onclick = () => { v.currentTime = Math.max(0, Math.min(end() - (rec ? 8 : 1), v.currentTime + Number(b.dataset.by))); });
    if (rec) $('[data-live]', m).onclick = () => { v.currentTime = Math.max(0, end() - 8); v.play().catch(() => {}); };
    pp.focus();
    new MutationObserver((l, o) => { if (m.isConnected) return; o.disconnect(); if (hls) hls.destroy(); v.pause(); v.removeAttribute('src'); v.load(); }).observe(document.body, { childList: true });
  }
  async function recordingsPage(focus) {
    if (typeof focus !== 'string') { setCrumbs([['Live TV', '#/tv'], ['Recordings', '']]); setGlow(null); backdrop(''); }
    const d = await api('/api/dvr'), y = scrollY;
    if (!location.hash.startsWith('#/tv/recordings')) return;
    const STATE = { recording: ['REC', 'warn'], saving: ['SAVING', ''], scheduled: ['SCHEDULED', ''], done: ['READY', 'ok'], failed: ['FAILED', 'warn'] };
    const item = (j, sub) => `<div class="li${sub ? ' sub' : ''}"><span class="state ${STATE[j.status]?.[1] || ''}">${STATE[j.status]?.[0] || j.status}</span><div class="grow"><b>${esc(j.title)}</b><div class="tip">${esc(j.channel || '')} · ${when(j.start)}${j.sub ? ' · ' + esc(j.sub) : ''}${j.res ? ' · ' + esc(j.res) : ''}${j.status === 'done' && j.size ? ' · ' + gb(j.size) : ''}${j.error ? ` · <span style="color:var(--warn)">${esc(j.error)}</span>` : ''}</div></div>
      ${j.watch ? `<button class="btn small primary nav" data-watch="${j.id}" data-at="0">▶ Watch from start</button><button class="btn small nav" data-watch="${j.id}" data-at="live">Watch live</button>` : ''}${j.hasFile ? `<button class="btn small primary nav" data-play="${j.id}">▶ Play</button>${native() ? '' : `<a class="btn small nav" href="/api/dvr/${j.id}/file" download>Download</a>`}${j.mine ? `<button class="btn small nav${j.locked ? ' on' : ''}" data-lock="${j.id}" title="Never deleted automatically">${j.locked ? '★ Kept' : '☆ Keep'}</button>` : ''}` : ''}${j.mine && j.status !== 'saving' ? `<button class="btn small nav" data-del="${j.id}">${j.status === 'recording' ? 'Stop' : j.status === 'scheduled' ? 'Cancel' : j.status === 'failed' ? 'Clear' : 'Delete'}</button>` : ''}</div>`;
    const of = (...s) => d.jobs.filter((j) => s.includes(j.status));
    const sec = (t, l) => (l.length ? `<h3 class="svh">${t}</h3><div class="list">${l.map((j) => item(j)).join('')}</div>` : '');
    // what's recorded, one line per show
    const g = new Map(); for (const j of of('done')) { if (!g.has(j.title)) g.set(j.title, []); g.get(j.title).push(j); }
    const sum = (l) => l.reduce((n, j) => n + (j.size || 0), 0);
    const shows = [...g.values()].sort((a, b) => (rec.sort === 'big' ? sum(b) - sum(a) : rec.sort === 'old' ? Math.min(...a.map((j) => j.start)) - Math.min(...b.map((j) => j.start)) : rec.sort === 'az' ? a[0].title.localeCompare(b[0].title) : b[0].start - a[0].start));
    const done = shows.map((l) => { const t = l[0].title, o = rec.open.has(t); return l.length === 1 ? item(l[0]) : `<div class="li"><span class="state ok">${l.length}</span><div class="grow"><b>${esc(t)}</b><div class="tip">${l.length} recordings · ${gb(sum(l))} · newest ${when(l[0].start)}</div></div><button class="btn small nav" data-open="${esc(t)}">${o ? 'Hide' : 'Show'} episodes</button><button class="btn small nav" data-delall="${esc(t)}">Delete all</button></div>${o ? l.map((j) => item(j, true)).join('') : ''}`; }).join('');
    const mode = (r, v, t) => `<button class="nav${(r.mode === 'all' ? 'all' : 'new') === v ? ' on' : ''}" data-mode="${v}" data-rid="${r.id}">${t}</button>`;
    view.innerHTML = `<div class="listhead"><h1>Recordings</h1><a class="chip nav" href="#/tv/find">🔍 Find a show to record</a><a class="chip nav" href="#/tv">Guide</a>${isAdmin() ? '<a class="chip nav" href="#/tv/dvr">Drive & space</a>' : ''}</div>
      ${spaceHtml(d.space)}
      <div class="tip">Your JD server does the recording, so shows are recorded even when the app or browser is closed.</div>
      ${sec('Recording now', of('recording', 'saving'))}
      ${done ? `<div class="section-h"><h3 class="svh">Recorded</h3><div class="seg" id="recSort">${[['new', 'Newest'], ['old', 'Oldest'], ['big', 'Biggest'], ['az', 'A–Z']].map(([k, t]) => `<button class="nav${rec.sort === k ? ' on' : ''}" data-sort="${k}">${t}</button>`).join('')}</div></div><div class="list">${done}</div>` : ''}
      ${sec('Coming up', rec.all ? of('scheduled') : of('scheduled').slice(0, 5))}${of('scheduled').length > 5 ? `<div class="field"><button class="btn small nav" data-more>${rec.all ? 'Show fewer' : `Show all ${of('scheduled').length} coming up`}</button></div>` : ''}
      ${d.rules.length ? `<h3 class="svh">Series you record</h3><div class="list">${d.rules.map((r) => `<div class="li"><div class="grow"><b>${esc(r.title)}</b><div class="tip">${esc(r.channel || 'This channel is gone')}</div></div>
        <div class="seg">${mode(r, 'new', 'New only')}${mode(r, 'all', 'All episodes')}</div><button class="btn small nav" data-keep="${r.id}">Keeps ${r.keep ? `newest ${r.keep}` : 'all'}</button><button class="btn small nav" data-rule="${r.id}">Stop recording</button></div>`).join('')}</div>` : ''}
      ${sec('Didn’t record', of('failed'))}
      ${!d.jobs.length && !d.rules.length ? '<div class="empty-state"><p>Nothing recorded yet. Find a show, or press ● Record while you watch.</p></div>' : ''}`;
    if (typeof focus === 'string') { scrollTo(0, y); (view.querySelector(focus) || view.querySelector('.list .nav') || view.querySelector('.nav'))?.focus({ preventScroll: true }); }
    const run = (sel, fn) => $$(sel).forEach((b) => b.onclick = async () => { try { const f = await fn(b); if (f !== false) recordingsPage(f || sel); } catch (e) { toast(esc(e.message), 6000); } });
    const job = (b, k) => d.jobs.find((x) => x.id === Number(b.dataset[k]));
    $$('[data-play]').forEach((b) => b.onclick = () => recPlayer(job(b, 'play'), `/api/dvr/${b.dataset.play}/file`));
    // still recording: start at the beginning or right now, and skip anywhere in between
    $$('[data-watch]').forEach((b) => b.onclick = async () => {
      const j = job(b, 'watch'), url = `/api/dvr/${j.id}/watch.m3u8`, n = (await api('/api/dvr')).jobs.find((x) => x.id === j.id);
      if (!n || !n.watch) { toast('This recording just finished'); return recordingsPage('[data-play]'); }
      const at = b.dataset.at === 'live' ? Math.max(0, n.watch - 12) : 0, N = window.JDNative;
      if (native() && N && N.playVideo) return N.playVideo(JSON.stringify({ kind: 'video', url, title: j.title, sub: `${j.channel || ''} · still recording`, hasVideo: true, position: at }));
      recPlayer(j, url, at);
    });
    run('[data-sort]', (b) => { rec.sort = b.dataset.sort; sessionStorage.setItem('jd.recsort', rec.sort); return `[data-sort="${rec.sort}"]`; });
    run('[data-more]', () => { rec.all = !rec.all; });
    run('[data-open]', (b) => { const t = b.dataset.open; rec.open.has(t) ? rec.open.delete(t) : rec.open.add(t); return `[data-open="${CSS.escape(t)}"]`; });
    run('[data-lock]', async (b) => { await api(`/api/dvr/${b.dataset.lock}/lock`, { method: 'POST' }); return `[data-lock="${b.dataset.lock}"]`; });
    run('[data-del]', async (b) => { const j = job(b, 'del'); if (j.status === 'done' && !confirm('Delete this recording and its file?')) return false; await api(`/api/dvr/${j.id}`, { method: 'DELETE' }); });
    run('[data-delall]', async (b) => {
      const l = g.get(b.dataset.delall).filter((j) => j.mine && !j.locked), kept = g.get(b.dataset.delall).length - l.length;
      if (!l.length) { toast('These are all marked Keep, or belong to someone else'); return false; }
      if (!confirm(`Delete ${l.length} recording${l.length === 1 ? '' : 's'} of “${b.dataset.delall}” (${gb(sum(l))})?${kept ? ` ${kept} marked Keep will stay.` : ''}`)) return false;
      for (const j of l) await api(`/api/dvr/${j.id}`, { method: 'DELETE' });
    });
    run('[data-rule]', async (b) => { await api(`/api/dvr/rules/${b.dataset.rule}`, { method: 'DELETE' }); });
    run('[data-mode]', async (b) => { await api(`/api/dvr/rules/${b.dataset.rid}`, { method: 'PUT', body: JSON.stringify({ mode: b.dataset.mode }) }); return `[data-mode="${b.dataset.mode}"][data-rid="${b.dataset.rid}"]`; });
    $$('[data-keep]').forEach((b) => b.onclick = () => {
      const r = d.rules.find((x) => x.id === Number(b.dataset.keep));
      const m = JD.modal(`<h2>${esc(r.title)}</h2><div class="tip">How many recordings to keep? When a new one is done, the oldest goes. Ones marked Keep always stay.</div><div class="actions" style="margin-top:16px;flex-wrap:wrap">${[0, 1, 3, 5, 10, 20].map((n) => `<button class="btn nav${r.keep === n ? ' primary' : ''}" data-n="${n}"${r.keep === n ? ' data-autofocus' : ''}>${n ? `Newest ${n}` : 'All'}</button>`).join('')}</div>`);
      $$('[data-n]', m).forEach((x) => x.onclick = async () => { JD.closeModal(); try { await api(`/api/dvr/rules/${r.id}`, { method: 'PUT', body: JSON.stringify({ keep: Number(x.dataset.n) }) }); recordingsPage(`[data-keep="${r.id}"]`); } catch (e) { toast(esc(e.message)); } });
    });
  }

  // ---- Find a show in the guide, then record one showing or the series ----
  let findQ = '';
  async function findPage() {
    setCrumbs([['Live TV', '#/tv'], ['Find a show', '']]); setGlow(null); backdrop('');
    view.innerHTML = `<div class="listhead"><h1>Find a show</h1><a class="chip nav" href="#/tv/recordings">● Recordings</a><a class="chip nav" href="#/tv">Guide</a></div>
      <div class="field"><input class="inp nav" id="fQ" placeholder="Name of a show or movie" value="${esc(findQ)}" autocomplete="off" enterkeyhint="search"></div><div id="fOut" class="tip" style="margin-top:14px">Type at least two letters. JD looks through every channel’s guide for the coming days.</div>`;
    let t, turn = 0;
    const look = async () => {
      findQ = $('#fQ').value.trim(); const me = ++turn; if (findQ.length < 2) return;
      let r; try { r = await api('/api/dvr/find?q=' + encodeURIComponent(findQ)); } catch (e) { return toast(esc(e.message)); }
      const box = $('#fOut'); if (me !== turn || !box) return;
      box.className = 'list'; box.style.marginTop = '16px';
      box.innerHTML = r.shows.map((s, i) => { const a = s.airings[0], n = new Set(s.airings.map((x) => x.channelId)).size, on = a.start <= Date.now();
        return `<button class="li fshow nav" data-i="${i}"><div class="grow"><b>${esc(s.title)}</b><div class="tip">${s.cat ? esc(s.cat) + ' · ' : ''}${on ? 'On now' : 'Next ' + when(a.start)} on ${esc(a.channel)} · ${s.total} time${s.total === 1 ? '' : 's'}${n > 1 ? ` on ${n} channels` : ''}</div></div>${s.rules.length ? '<span class="state ok">SERIES SET</span>' : s.airings.some((x) => x.job) ? '<span class="state">SCHEDULED</span>' : ''}</button>`; }).join('')
        || `<div class="tip">Nothing called “${esc(findQ)}” ${r.until ? `in the guide up to ${when(r.until)}` : 'found, because no guide has loaded yet'}.</div>`;
      $$('.fshow', box).forEach((b) => b.onclick = () => showCard(r.shows[Number(b.dataset.i)], look));
    };
    $('#fQ').oninput = () => { clearTimeout(t); t = setTimeout(look, 350); };
    $('#fQ').onkeydown = (e) => { if (e.key === 'Enter') { clearTimeout(t); look().then(() => $('.fshow')?.focus()); } };
    if (findQ) look();
    $('#fQ').focus({ preventScroll: true });
  }
  function showCard(s, redraw) {
    const chans = [...new Map(s.airings.map((a) => [a.channelId, a.channel])).entries()];
    let ch = (s.rules.find((r) => chans.some(([id]) => id === r.channel_id)) || {}).channel_id || chans[0][0];
    const m = JD.modal('<div id="sc"></div>');
    const draw = (focus) => {
      const rule = s.rules.find((r) => r.channel_id === ch), l = s.airings.filter((a) => a.channelId === ch), name = chans.find(([id]) => id === ch)[1];
      $('#sc', m).innerHTML = `<h2>${esc(s.title)}</h2>${s.descr ? `<div class="tip">${esc(s.descr.slice(0, 220))}</div>` : ''}
        ${chans.length > 1 ? `<div class="tvbar" style="margin-top:12px">${chans.slice(0, 12).map(([id, n]) => `<button class="chip nav${id === ch ? ' on' : ''}" data-c="${id}">${esc(n)}</button>`).join('')}</div>` : `<div class="tip" style="margin-top:8px">${esc(name)}</div>`}
        <h3 style="margin:14px 0 6px">Record the series</h3><div class="actions" style="margin-top:0;flex-wrap:wrap"><button class="btn nav${rule && rule.mode !== 'all' ? ' primary' : ''}" data-s="new">${rule && rule.mode !== 'all' ? '✓ ' : ''}New episodes only</button><button class="btn nav${rule?.mode === 'all' ? ' primary' : ''}" data-s="all">${rule?.mode === 'all' ? '✓ ' : ''}All episodes, repeats too</button>${rule ? '<button class="btn nav" data-s="off">Stop recording it</button>' : ''}</div>
        <h3 style="margin:16px 0 6px">Or just one</h3><div class="list fair">${l.map((a) => `<div class="li"><div class="grow"><b>${a.start <= Date.now() ? 'On now' : when(a.start)}</b><div class="tip">${fmtT(a.start)} – ${fmtT(a.stop)}${a.ep ? ' · ' + esc(a.ep) : ''}${a.sub ? ' · ' + esc(a.sub) : ''}${a.isnew === 1 ? ' · <b style="color:var(--ok)">New</b>' : a.isnew === 0 ? ' · Repeat' : ''}</div></div><button class="btn small nav" data-a="${a.start}">${a.job ? (a.job.status === 'recording' ? '■ Stop' : '✓ Scheduled') : '● Record'}</button></div>`).join('')}</div>
        <div class="actions"><button class="btn nav" data-x>Close</button></div>`;
      const again = async (f) => { const r = await api('/api/dvr/find?q=' + encodeURIComponent(s.title.toLowerCase())); const n = r.shows.find((x) => x.title === s.title); if (n) s = n; draw(f); redraw(); };
      $('[data-x]', m).onclick = () => JD.closeModal();
      $$('[data-c]', m).forEach((b) => b.onclick = () => { ch = Number(b.dataset.c); draw(`[data-c="${ch}"]`); });
      $$('[data-s]', m).forEach((b) => b.onclick = async () => { try {
        if (b.dataset.s === 'off') { await api(`/api/dvr/rules/${rule.id}`, { method: 'DELETE' }); toast('This series is no longer recorded'); await again('[data-s=new]'); } else { await recordSeries(ch, name, s.title, b.dataset.s); await again(`[data-s=${b.dataset.s}]`); }
      } catch (e) { toast(esc(e.message), 6000); } });
      $$('[data-a]', m).forEach((b) => b.onclick = async () => { const a = l.find((x) => x.start === Number(b.dataset.a)); try {
        if (a.job) { await api(`/api/dvr/${a.job.id}`, { method: 'DELETE' }); toast(a.job.status === 'recording' ? 'Recording stopped' : 'Won’t be recorded'); }
        else { const r = await api('/api/dvr', { method: 'POST', body: JSON.stringify({ channelId: ch, title: a.title, sub: a.sub, start: a.start, stop: a.stop }) }); toast(r.note ? esc(r.note) : r.status === 'recording' ? 'Recording now' : 'Scheduled. JD records it even if this device is off', 5000); }
        await again(`[data-a="${a.start}"]`);
      } catch (e) { toast(esc(e.message), 6000); } });
      ($(focus, m) || $('[data-s]', m)).focus();
    };
    draw('[data-s]');
  }

  // ---- DVR settings: which drive, how much of it, what to do when it's full ----
  async function dvrPage() {
    setCrumbs([['Live TV', '#/tv'], ['Recordings', '#/tv/recordings'], ['Drive & space', '']]); setGlow(null); backdrop('');
    if (!isAdmin()) { view.innerHTML = '<div class="empty-state"><p>Only an admin can change this.</p></div>'; return; }
    view.innerHTML = '<div class="tip" style="padding:20px">Looking at your drives…</div>';
    const [c, drives] = await Promise.all([api('/api/dvr/settings'), api('/api/dvr/drives')]);
    if (!location.hash.startsWith('#/tv/dvr')) return;
    const save = async (b, sel) => { try { await api('/api/dvr/settings', { method: 'PUT', body: JSON.stringify(b) }); toast('Saved'); JD.closeModal(); await dvrPage(); $(sel)?.focus(); return true; } catch (e) { toast(esc(e.message), 7000); } };
    const short = (d) => (d.main ? 'Main drive of this computer' : d.name.split('/').filter(Boolean).pop() || d.name);
    const lab = (n) => (n >= 1000 ? n / 1000 + ' TB' : n + ' GB');
    const stepper = (k, t, v, lo, hi, unit) => `<div class="li"><div class="grow"><b>${t}</b></div><button class="btn small nav" data-k="${k}" data-v="${Math.max(lo, v - 1)}" data-w="-" aria-label="Less">−</button><b class="stepv">${v}${unit}</b><button class="btn small nav" data-k="${k}" data-v="${Math.min(hi, v + 1)}" data-w="+" aria-label="More">+</button></div>`;
    view.innerHTML = `<div class="listhead"><h1>Drive & space</h1><a class="chip nav" href="#/tv/recordings">● Recordings</a></div>${spaceHtml(c.space)}
      <h3 class="svh">Recording folder</h3><div class="list"><button class="li fshow nav" id="dNow"><div class="grow"><b>${esc(c.folder)}</b><div class="tip">Size limit: ${c.limitGB ? lab(c.limitGB) : 'none, it may fill the drive'} · JD always leaves ${lab(c.reserveGB)} free on the drive</div></div><span class="btn small" style="pointer-events:none">Change</span></button></div>
      <h3 class="svh">Choose a drive</h3><div class="tip">Pick one, then name the folder and set how big it may get. JD makes the folder if it isn’t there. Recordings you already have stay where they are and still play.</div>
      <div class="list" style="margin-top:10px">${drives.map((d, i) => `<button class="li fshow nav" data-d="${i}"><div class="grow"><b>${esc(short(d))}${d.on ? ' <span class="state ok">IN USE</span>' : ''}</b><div class="tip">${gb(d.free)} free of ${gb(d.size)}${d.network ? ' · network drive' : ''} · ${esc(d.name)}</div><i class="dbar${d.free / d.size < 0.1 ? ' hot' : ''}"><b style="width:${Math.round((1 - d.free / d.size) * 100)}%"></b></i></div></button>`).join('') || '<div class="tip">JD can’t see a separate drive it may write to. You can still pick a folder.</div>'}</div>
      <div class="field"><button class="btn small nav" id="dPick">Pick a folder instead…</button></div>
      <h3 class="svh">When it’s full</h3><div class="list"><button class="li fshow nav" data-f="stop"><div class="grow"><b>Stop, and let me choose what to delete</b><div class="tip">Nothing is ever deleted by itself.</div></div>${c.whenFull !== 'oldest' ? '<span class="state ok">ON</span>' : ''}</button>
        <button class="li fshow nav" data-f="oldest"><div class="grow"><b>Delete the oldest recordings to make room</b><div class="tip">Ones marked ★ Keep always stay.</div></div>${c.whenFull === 'oldest' ? '<span class="state ok">ON</span>' : ''}</button></div>
      <h3 class="svh">Recording</h3><div class="list">${stepper('padBefore', 'Start early', c.padBefore, 0, 30, ' min')}${stepper('padAfter', 'Keep going after the show', c.padAfter, 0, 60, ' min')}${stepper('maxAtOnce', 'Channels recorded at once', c.maxAtOnce, 1, 6, '')}${stepper('reserveGB', 'Always leave free on the drive', c.reserveGB, 0, 1000, ' GB').replace(/data-v="[\d.]+" data-w="-"/, `data-v="${Math.max(0, c.reserveGB - 5)}" data-w="-"`).replace(/data-v="[\d.]+" data-w="\+"/, `data-v="${c.reserveGB + 5}" data-w="+"`)}</div>`;
    $$('[data-d]').forEach((b) => b.onclick = () => setUp(drives[Number(b.dataset.d)], `[data-d="${b.dataset.d}"]`));
    $('#dNow').onclick = () => setUp(drives.find((d) => d.on && d.inside), '#dNow');
    // one step: the folder on that drive (made if it isn't there) and how big it may get
    function setUp(d, back) {
      const most = Math.floor((d ? d.size : c.space.size || 1e15) / 1e9);
      const sizes = [50, 100, 250, 500, 1000, 2000, 4000, 8000].filter((n) => n < most), own = c.limitGB && !sizes.includes(c.limitGB);
      let lim = c.limitGB;
      const m = JD.modal(`<h2>${d ? `Record to ${esc(short(d))}` : 'Recording folder'}</h2>${d ? `<div class="tip">${gb(d.free)} free of ${gb(d.size)}</div>
        <label class="tip" style="display:block;margin-top:14px">Folder (JD makes it if it isn’t there)</label><div class="field" style="margin-top:6px"><input class="inp nav" id="dName" style="flex:1" maxlength="200" value="${esc(d.on && d.inside ? d.inside : 'JD Recordings')}"></div>` : `<div class="tip">${esc(c.folder)}</div>`}
        <label class="tip" style="display:block;margin-top:14px">How big may this folder get? An hour of HD TV is about 2–4 GB.</label>
        <div class="seg wrap" id="dLim" style="border-radius:22px">${[0, ...sizes].map((n) => `<button class="nav${n === lim ? ' on' : ''}" data-l="${n}">${n ? lab(n) : 'No limit'}</button>`).join('')}</div>
        <div class="field"><input class="inp nav" id="dOwn" type="number" min="1" style="width:150px" value="${own ? c.limitGB : ''}" placeholder="Other size"><span class="tip">GB</span></div>
        <div class="actions"><button class="btn nav" data-close>Cancel</button><button class="btn primary nav" id="dOk">Save</button></div>`);
      const mark = () => $$('[data-l]', m).forEach((b) => b.classList.toggle('on', Number(b.dataset.l) === lim));
      $$('[data-l]', m).forEach((b) => b.onclick = () => { lim = Number(b.dataset.l); $('#dOwn', m).value = ''; mark(); });
      $('#dOwn', m).oninput = (e) => { const n = Number(e.target.value); lim = n > 0 ? n : 0; mark(); };
      $('#dOk', m).onclick = () => {
        const b = { limitGB: lim };
        if (most && lim > most) return toast(`That’s bigger than the drive (${lab(most)})`);
        if (d) {
          const n = $('#dName', m).value.split('/').map((x) => x.trim()).filter((x) => x && x !== '.' && x !== '..').join('/');
          if (!n) return toast('Give the folder a name');
          b.folder = d.path.replace(/\/$/, '') + '/' + n;
        }
        save(b, back);
      };
      ($('.on', m) || $('#dOk', m)).focus();
    }
    $('#dPick').onclick = () => window.JDMedia.folderBrowser('Where should recordings go?', 'Pick a folder with plenty of space. An hour of HD TV is about 2–4 GB.', async (p) => { await api('/api/dvr/settings', { method: 'PUT', body: JSON.stringify({ folder: p }) }); JD.closeModal(); toast('Saved'); await dvrPage(); $('#dNow').click(); });
    $$('[data-f]').forEach((b) => b.onclick = () => save({ whenFull: b.dataset.f }, `[data-f="${b.dataset.f}"]`));
    $$('[data-k]').forEach((b) => b.onclick = () => save({ [b.dataset.k]: Number(b.dataset.v) }, `[data-k="${b.dataset.k}"][data-w="${b.dataset.w}"]`));
  }

  T.route = (h) => {
    let m;
    if (h.startsWith('#/tv/recordings')) return recordingsPage();
    if (h.startsWith('#/tv/find')) return findPage();
    if (h.startsWith('#/tv/dvr')) return dvrPage();
    if ((m = h.match(/^#\/tv\/ch\/(\d+)/))) return guidePage({ channel: Number(m[1]) });
    if (h.startsWith('#/tv/fav')) return favPage();
    return guidePage();
  };
})();
