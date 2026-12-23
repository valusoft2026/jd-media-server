// Live TV: a preview player on top, the guide grid below (channels down the side, time across).
(function () {
  const JD = window.JD;
  const { api, toast, esc, $, $$, view, setCrumbs, backdrop, setGlow, isAdmin } = JD;
  const M = window.JDMedia;
  const T = (M.tv = {});
  const SLOT = 30 * 60e3;               // one column = 30 minutes
  const PX = 240;                       // width of 30 minutes
  let hls = null, cur = null, groups = null, timer = null;
  const st = { group: sessionStorage.getItem('jd.tvg') || '', fav: false, q: '', offset: 0, channels: [], total: 0, start: 0 };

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
        ${p && !on ? opt('series', 'Every new airing') : ''}<button class="btn nav" data-close>Cancel</button></div>`);
    JD.$$('[data-now]', m).forEach((b) => b.onclick = async () => {
      const k = b.dataset.now; JD.closeModal();
      try {
        if (k === 'end') { await api(`/api/dvr/${on.id}`, { method: 'DELETE' }); return toast('Recording stopped. It’s in Live TV → Recordings'); }
        if (k === 'series') { await api('/api/dvr', { method: 'POST', body: JSON.stringify({ channelId: ch.id, title: p.title, series: true }) }); return toast(`Recording every new “${esc(p.title)}” on ${esc(ch.name)}`); }
        const j = await api('/api/dvr/now', { method: 'POST', body: JSON.stringify({ channelId: ch.id, until: k }) });
        toast(j.open ? 'Recording until you stop it (8 hours at most)' : `Recording until ${fmtT(j.stop)}`, 5000);
        setTimeout(async () => { const x = (await api(`/api/dvr/now?channel=${ch.id}&job=${j.id}`)).job; if (x && x.status === 'failed') toast(`The recording didn’t work: ${esc(x.error || '')}`, 8000); }, 8000);
      } catch (e) { toast(esc(e.message), 6000); }
    });
  }
  // ---- DVR: record one showing or every new airing of a series ----
  function recordMenu(ch, p) {
    if (!p || (p.start <= Date.now() && p.stop > Date.now())) return recordLive(ch);
    const m = JD.modal(`<h2>Record</h2><div class="tip">${esc(ch.name)}</div>
      ${p ? `<h3 style="margin:10px 0 2px">${esc(p.title)}</h3><div class="tip">${new Date(p.start).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', timeZone: tz() })} · ${fmtT(p.start)} – ${fmtT(p.stop)}${p.sub ? ' · ' + esc(p.sub) : ''}</div>` : '<div class="tip" style="margin-top:8px">No guide information — record the channel for a set time.</div>'}
      <div class="actions" style="margin-top:16px;flex-wrap:wrap">
        ${p ? `<button class="btn primary nav" data-rec="one">● Record this</button><button class="btn nav" data-rec="series">Record every new airing</button>` : `${[30, 60, 120].map((n) => `<button class="btn nav" data-rec="${n}">Next ${n < 60 ? n + ' min' : n / 60 + ' hr'}</button>`).join('')}`}
        ${p && p.start <= Date.now() ? '' : `<button class="btn nav" data-rec="watch">Watch channel</button>`}<button class="btn nav" data-close>Cancel</button></div>`);
    JD.$$('[data-rec]', m).forEach((b) => b.onclick = async () => {
      const k = b.dataset.rec;
      if (k === 'watch') { JD.closeModal(); return playChannel(ch.id); }
      const body = k === 'series' ? { channelId: ch.id, title: p.title, series: true } : k === 'one' ? { channelId: ch.id, title: p.title, sub: p.sub, start: p.start, stop: p.stop } : { channelId: ch.id, title: ch.name, start: Date.now(), stop: Date.now() + Number(k) * 60e3 };
      try { await api('/api/dvr', { method: 'POST', body: JSON.stringify(body) }); JD.closeModal(); toast(k === 'series' ? `Recording every new “${esc(p.title)}” on ${esc(ch.name)}` : 'Recording scheduled — see Live TV → Recordings'); } catch (e) { toast(esc(e.message), 6000); }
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

  async function load(more) {
    const qs = new URLSearchParams({ start: st.start, hours: 3, limit: 120, offset: more ? st.channels.length : 0 });
    if (st.group) qs.set('group', st.group);
    if (st.fav) qs.set('fav', '1');
    if (st.q) qs.set('q', st.q);
    const g = await api(`/api/tv/guide?${qs}`);
    st.channels = more ? st.channels.concat(g.channels) : g.channels; st.total = g.total;
    render();
  }
  function render() {
    const s = st.start, end = s + 6 * SLOT;
    const cols = [...Array(6)].map((_, i) => `<span style="width:${PX}px">${fmtT(s + i * SLOT)}</span>`).join('');
    const rows = st.channels.map((c) => {
      const progs = (c.programs || []).filter((p) => p.stop > s && p.start < end).map((p) => {
        const a = Math.max(p.start, s), b = Math.min(p.stop, end);
        const now = p.start <= Date.now() && p.stop > Date.now();
        return `<button class="gp nav${now ? ' now' : ''}" data-ch="${c.id}"${p.start > Date.now() ? ` data-later="${p.start}"` : ''} style="left:${((a - s) / SLOT) * PX}px;width:${Math.max(18, ((b - a) / SLOT) * PX - 4)}px" title="${esc(p.title)} · ${fmtT(p.start)}–${fmtT(p.stop)}"><b>${esc(p.title)}</b><span>${fmtT(p.start)}${p.sub ? ' · ' + esc(p.sub) : ''}</span></button>`;
      }).join('') || `<button class="gp nav empty" data-ch="${c.id}" style="left:0;width:${6 * PX - 4}px"><b>${esc(c.name)}</b><span>Live · no guide information</span></button>`;
      return `<div class="grow2"><button class="gch nav${cur?.id === c.id ? ' on' : ''}" data-ch="${c.id}">${c.logo ? `<img loading="lazy" src="${esc(c.logo)}" alt="" onerror="this.remove()">` : ''}<span>${c.number ? `<small>${c.number}</small>` : ''}${esc(c.name)}</span>${c.favorite ? '<i>★</i>' : ''}</button><div class="glane">${progs}</div></div>`;
    }).join('');
    const nowX = ((Date.now() - s) / SLOT) * PX;
    $('#guide').innerHTML = `<div class="ghead"><span class="gcorner">${new Date(s).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', timeZone: tz() })}</span><div class="gtimes">${cols}</div></div>
      <div class="gbody">${rows || `<div class="empty-state"><p>No channels${st.q ? ' match' : ''}.</p></div>`}<i class="gnow" style="left:calc(var(--chw) + ${nowX}px)"></i></div>
      ${st.channels.length < st.total ? `<button class="btn small nav" id="gMore" style="margin:12px">Load more channels (${st.total - st.channels.length} left)</button>` : ''}`;
    $$('#guide [data-ch]').forEach((b) => {
      b.onclick = () => {
        if (b.dataset.later) { const ch = st.channels.find((x) => x.id === Number(b.dataset.ch)); return recordMenu(ch, ch.programs.find((x) => x.start === Number(b.dataset.later))); }
        return cur?.id === Number(b.dataset.ch) ? $('#tvPlayer').requestFullscreen?.().catch(() => {}) : playChannel(Number(b.dataset.ch));
      };
    });
    if ($('#gMore')) $('#gMore').onclick = () => load(true);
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
        <a class="chip nav" href="#/tv/recordings">● Recordings</a><button class="chip nav" id="gPrev">◂ Earlier</button><button class="chip nav" id="gNowB">Now</button><button class="chip nav" id="gNext">Later ▸</button></div>
      <div class="guide" id="guide"><div class="tip" style="padding:20px">Loading the guide…</div></div>`;
    $$('[data-gr]').forEach((b) => b.onclick = () => {
      if (b.dataset.gr === '★') { st.fav = true; st.group = ''; } else { st.fav = false; st.group = b.dataset.gr; }
      sessionStorage.setItem('jd.tvg', st.group);
      $$('[data-gr]').forEach((x) => x.classList.toggle('on', x === b)); load();
    });
    let qT; $('#tvQ').oninput = (e) => { clearTimeout(qT); qT = setTimeout(() => { st.q = e.target.value.trim(); load(); }, 300); };
    $('#gPrev').onclick = () => { st.start -= 2 * SLOT; load(); };
    $('#gNext').onclick = () => { st.start += 2 * SLOT; load(); };
    $('#gNowB').onclick = () => { st.start = Math.floor((Date.now() - 15 * 60e3) / SLOT) * SLOT; load(); };
    $('#tvV').ondblclick = () => $('#tvPlayer').requestFullscreen?.().catch(() => {});
    await load();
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
    st.channels = g.channels;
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
  async function recordingsPage() {
    setCrumbs([['Live TV', '#/tv'], ['Recordings', '']]); setGlow(null); backdrop('');
    const d = await api('/api/dvr');
    const when = (t) => `${new Date(t).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', timeZone: tz() })} ${fmtT(t)}`;
    const STATE = { recording: ['REC', 'warn'], scheduled: ['SCHEDULED', ''], done: ['READY', 'ok'], failed: ['FAILED', 'warn'] };
    const item = (j) => `<div class="li"><span class="state ${STATE[j.status]?.[1] || ''}">${STATE[j.status]?.[0] || j.status}</span><div class="grow"><b>${esc(j.title)}</b><div class="tip">${esc(j.channel || '')} · ${when(j.start)}${j.sub ? ' · ' + esc(j.sub) : ''}${j.size ? ' · ' + JD.fmtSize(j.size) : ''}${j.error ? ` · <span style="color:var(--warn)">${esc(j.error)}</span>` : ''}</div></div>
      ${j.hasFile ? `<button class="btn small primary nav" data-play="${j.id}">▶ Play</button><a class="btn small nav" href="/api/dvr/${j.id}/file" download>Download</a>` : ''}<button class="btn small nav" data-del="${j.id}">${j.status === 'recording' ? 'Stop' : j.status === 'scheduled' ? 'Cancel' : 'Delete'}</button></div>`;
    const sec = (t, l) => (l.length ? `<h3 class="svh">${t}</h3><div class="list">${l.map(item).join('')}</div>` : '');
    view.innerHTML = `<div class="listhead"><h1>Recordings</h1><a class="chip nav" href="#/tv">Guide</a></div>
      <div class="tip">Pick a show in the guide (or ● Record while watching) to record it. ${isAdmin() ? `Recordings are saved in <code>${esc(d.settings?.folder || '')}</code> — change it in Settings → Server.` : ''}</div>
      ${sec('Recording now', d.jobs.filter((j) => j.status === 'recording'))}${sec('Coming up', d.jobs.filter((j) => j.status === 'scheduled'))}${sec('Recorded', d.jobs.filter((j) => j.status === 'done'))}${sec('Didn’t record', d.jobs.filter((j) => j.status === 'failed'))}
      ${d.rules.length ? `<h3 class="svh">Series you record</h3><div class="list">${d.rules.map((r) => `<div class="li"><div class="grow"><b>${esc(r.title)}</b><div class="tip">Every new airing on ${esc(r.channel || 'this channel')}</div></div><button class="btn small nav" data-rule="${r.id}">Stop recording</button></div>`).join('')}</div>` : ''}
      ${!d.jobs.length && !d.rules.length ? '<div class="empty-state"><p>Nothing recorded yet.</p></div>' : ''}`;
    $$('[data-play]').forEach((b) => b.onclick = () => {
      const j = d.jobs.find((x) => x.id === Number(b.dataset.play));
      const m = JD.modal(`<h2>${esc(j.title)}</h2><video src="/api/dvr/${j.id}/file" controls autoplay playsinline style="width:min(80vw,1100px);max-height:70vh;border-radius:12px;background:#000"></video><div class="actions"><button class="btn nav" data-close>Close</button></div>`);
      m.querySelector('video').focus();
    });
    $$('[data-del]').forEach((b) => b.onclick = async () => { const j = d.jobs.find((x) => x.id === Number(b.dataset.del)); if (j.status === 'done' && !confirm('Delete this recording and its file?')) return; await api(`/api/dvr/${j.id}`, { method: 'DELETE' }).catch((e) => toast(esc(e.message))); recordingsPage(); });
    $$('[data-rule]').forEach((b) => b.onclick = async () => { await api(`/api/dvr/rules/${b.dataset.rule}`, { method: 'DELETE' }); recordingsPage(); });
  }

  T.route = (h) => {
    let m;
    if (h.startsWith('#/tv/recordings')) return recordingsPage();
    if ((m = h.match(/^#\/tv\/ch\/(\d+)/))) return guidePage({ channel: Number(m[1]) });
    if (h.startsWith('#/tv/fav')) return favPage();
    return guidePage();
  };
})();
