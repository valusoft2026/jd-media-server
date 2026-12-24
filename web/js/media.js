// JD Media Server — Movies & TV, the video player, Streaming, and the one search box.
// Live TV is in tvguide.js, Photos in photos.js, their settings in msettings.js.
(function () {
  const JD = window.JD;
  const { api, toast, modal, closeModal, esc, $, $$, view, setCrumbs, backdrop, backdropSoon, setGlow, isAdmin, ago, plural } = JD;
  const M = (window.JDMedia = window.JDMedia || {});
  const fmtDur = (s) => { s = Math.round(s || 0); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60); return h ? `${h} h ${m} min` : `${m} min`; };
  const clock = (s) => { s = Math.max(0, Math.floor(s || 0)); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60; return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(x).padStart(2, '0'); };
  const SE = (i) => `S${i.season}·E${i.episode}`;
  M.util = { fmtDur, clock };

  // ---------- cards ----------
  const progressBar = (p) => (p > 0.01 ? `<i class="pbar"><b style="width:${Math.round(p * 100)}%"></b></i>` : '');
  function poster(x, opts = {}) {
    const href = x.type === 'show' ? `#/show/${x.id}` : x.type === 'movie' || x.type === 'tv' ? `#/title/${x.type}/${x.id}` : `#/movie/${x.id}`;
    const img = x.poster || x.thumb;
    const badge = x.type === 'show' ? (x.unwatched ? `<span class="badge">${x.unwatched}</span>` : '<span class="badge ok">✓</span>') : x.watched ? '<span class="badge ok">✓</span>' : x.hd === '4K' ? '<span class="badge">4K</span>' : '';
    return `<a class="pcard nav" href="${href}" data-bd="${esc(x.backdrop || '')}" title="${esc(x.title)}">
      <div class="pimg">${img ? `<img loading="lazy" src="${esc(img)}" alt="">` : `<div class="noart">${esc(x.title)}</div>`}${badge}${progressBar(x.progress)}</div>
      ${opts.caption === false ? '' : `<div class="pcap"><b>${esc(x.title)}</b><span>${x.year || (x.type === 'show' ? plural(x.episodes, 'episode') : '')}</span></div>`}</a>`;
  }
  function wide(x, opts = {}) {
    const img = x.thumb || x.backdrop || x.poster;
    const sub = x.kind === 'episode' ? `${SE(x)} · ${esc(x.title)}` : x.kind === 'video' && x.taken ? new Date(x.taken).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : x.year || '';
    return `<a class="wcard nav" href="#/movie/${x.id}" data-play="${opts.play ? x.id : ''}" data-bd="${esc(x.backdrop || '')}">
      <div class="wimg">${img ? `<img loading="lazy" src="${esc(img)}" alt="">` : ''}<span class="dur">${x.duration ? clock(x.duration) : ''}</span>${progressBar(x.progress)}${opts.play ? '<span class="playo">▶</span>' : ''}</div>
      <div class="pcap"><b>${esc(opts.showTitle || x.title)}</b><span>${sub}</span></div></a>`;
  }
  function row(title, items, render, more) {
    if (!items.length) return '';
    return `<section class="mrow"><div class="shelf-h"><h2>${esc(title)}</h2><span class="pill">${items.length}</span>${more ? `<a class="nav" href="${more}">See all ›</a>` : ''}</div><div class="mscroll">${items.map(render).join('')}</div></section>`;
  }
  function wire(root = view) {
    $$('[data-bd]', root).forEach((a) => {
      const f = () => a.dataset.bd && backdropSoon(a.dataset.bd);
      a.addEventListener('focus', f); a.addEventListener('mouseenter', f);
    });
    $$('[data-play]', root).forEach((a) => { if (a.dataset.play) a.addEventListener('click', (e) => { e.preventDefault(); M.play(Number(a.dataset.play)); }); });
  }
  M.cards = { poster, wide, row, wire };

  // ================= MEDIA RAIL (Movies & TV · Live TV · Streaming · Home videos · My list) =================
  const RAIL = [['movies', '🎬', 'Movies & TV', '#/videos'], ['live', '📡', 'Live TV', '#/tv'], ['stream', '🌐', 'Streaming', '#/watch'], ['home', '🏠', 'Home videos', '#/videos/home'], ['mylist', '★', 'My list', '#/mylist']];
  const ORDER = RAIL.map((r) => r[0]);
  let railNow = null;
  function railFor(h) {
    if (M.railTab) return M.railTab;
    if (/^#\/tv/.test(h)) return 'live';
    if (/^#\/(watch|title)/.test(h)) return 'stream';
    if (/^#\/mylist/.test(h)) return 'mylist';
    if (/^#\/videos\/home/.test(h)) return 'home';
    return 'movies';
  }
  function putRail(h) {
    if (!/^#\/(videos|movie|show|tv|watch|title|mylist)/.test(h) || /^#\/together/.test(h)) { railNow = null; return; }
    const tab = railFor(h);
    const from = railNow; railNow = tab;
    const nav = document.createElement('nav');
    nav.className = 'mrail'; nav.setAttribute('aria-label', 'Media');
    nav.innerHTML = RAIL.map(([id, ic, label, href]) => `<a class="mr nav${id === tab ? ' on' : ''}" href="${href}"${id === tab ? ' aria-current="page"' : ''}><span class="mr-ic">${ic}</span><span>${label}</span></a>`).join('') + '<i class="mr-bar"></i>';
    view.prepend(nav);
    const on = $('.mr.on', nav), bar = $('.mr-bar', nav);
    const place = () => { if (on) { bar.style.width = on.offsetWidth + 'px'; bar.style.transform = `translateX(${on.offsetLeft}px)`; } };
    if (from && from !== tab) {
      // slide the page in from the side of the tab you moved toward
      const dir = ORDER.indexOf(tab) > ORDER.indexOf(from) ? 1 : -1;
      const prev = $$('.mr', nav)[ORDER.indexOf(from)];
      if (prev) { bar.style.transition = 'none'; bar.style.width = prev.offsetWidth + 'px'; bar.style.transform = `translateX(${prev.offsetLeft}px)`; requestAnimationFrame(() => { bar.style.transition = ''; place(); }); } else place();
      [...view.children].forEach((c) => { if (c !== nav) { c.style.setProperty('--dx', `${dir * 60}px`); c.classList.add('mslide'); } });
    } else place();
    addEventListener('resize', place, { once: true });
  }
  async function myListRow() {
    const L = await api('/api/media/mylist').catch(() => null);
    if (!L) return '';
    const n = L.items.length + L.channels.length + L.watchlist.length;
    if (!n) return '';
    const cards = [
      ...L.channels.map((c) => `<a class="pcard nav chcard" href="#/tv/ch/${c.id}" title="${esc(c.name)}"><div class="pimg ch"><img loading="lazy" src="/api/tv/logo/${c.id}" alt="" onerror="this.replaceWith(Object.assign(document.createElement('b'),{textContent:${esc(JSON.stringify(String(c.name).slice(0, 3)))}}))"><span class="badge">LIVE</span></div><div class="pcap"><b>${esc(c.name)}</b><span>Live TV${c.number ? ' · ' + c.number : ''}</span></div></a>`),
      ...L.items.map((x) => poster(x)),
      ...L.watchlist.map((x) => poster({ ...x, poster: x.poster }))
    ];
    return `<section class="mrow"><div class="shelf-h"><h2>★ My list</h2><span class="pill">${n}</span><a class="nav" href="#/mylist">See all ›</a></div><div class="mscroll">${cards.join('')}</div></section>`;
  }
  M.myListRow = myListRow;
  async function myListPage() {
    setCrumbs([['Media', '#/videos'], ['My list', '']]); setGlow(null); backdrop('');
    const L = await api('/api/media/mylist');
    const ch = L.channels.map((c) => `<a class="pcard nav chcard" href="#/tv/ch/${c.id}"><div class="pimg ch"><img loading="lazy" src="/api/tv/logo/${c.id}" alt="" onerror="this.remove()"><span class="badge">LIVE</span></div><div class="pcap"><b>${esc(c.name)}</b><span>Live TV</span></div></a>`).join('');
    view.innerHTML = `<div class="listhead"><h1>★ My list</h1></div>
      ${L.items.length ? `<h3 class="svh">Your videos</h3><div class="pgrid">${L.items.map((x) => poster(x)).join('')}</div>` : ''}
      ${L.channels.length ? `<h3 class="svh">Live TV channels</h3><div class="pgrid">${ch}</div>` : ''}
      ${L.watchlist.length ? `<h3 class="svh">Streaming watchlist</h3><div class="pgrid">${L.watchlist.map((x) => poster(x)).join('')}</div>` : ''}
      ${!L.items.length && !L.channels.length && !L.watchlist.length ? '<div class="empty-state"><h2>Nothing saved yet</h2><p>Press ☆ on a movie or video, a Live TV channel, or “＋ Watchlist” on a streaming title — they all collect here.</p></div>' : ''}`;
    wire();
  }

  // ================= MOVIES & TV HOME =================
  async function videosHome() {
    setCrumbs([['Movies & TV', '']]); setGlow(null);
    const h = await api('/api/media/home');
    const homeLibs = new Set(h.libraries.filter((l) => l.kind === 'home').map((l) => l.id));
    h.libraries = h.libraries.filter((l) => l.kind !== 'home');
    h.rows = h.rows.filter((r) => !homeLibs.has(r.library));
    h.continue = h.continue.filter((x) => !homeLibs.has(x.library));
    const mine = await myListRow();
    if (!h.libraries.length) {
      backdrop('');
      view.innerHTML = `${mine}<div class="empty-state"><h2>No movies or shows yet</h2><p>Add your movie and TV folders — JD indexes them, makes thumbnails and fetches posters and info. Home videos have their own tab.</p>${isAdmin() ? '<a class="btn primary nav" href="#/settings/videos">Add videos</a>' : ''}</div>`;
      return;
    }
    const hero = h.hero[0];
    backdrop(hero?.backdrop || h.continue[0]?.backdrop || '');
    view.innerHTML = `${hero ? `<section class="hero" id="hero">${heroHtml(hero)}</section>` : ''}
      <div class="vtiles">${h.libraries.map((l) => `<a class="vtile nav" href="#/videos/lib/${l.id}"><span class="vt-ic">${{ movies: '🎬', tv: '📺', home: '🏠', other: '🎞' }[l.kind] || '🎞'}</span><b>${esc(l.name)}</b><small>${l.count != null ? `${l.count.toLocaleString()} ${l.kind === 'tv' ? 'shows' : 'videos'}` : ''}</small></a>`).join('')}
        <a class="vtile nav" href="#/videos/party"><span class="vt-ic">👥</span><b>Watch together</b><small>Watch party</small></a></div>
      ${mine}
      ${h.tags.length ? `<div class="libchips">${h.tags.map((t) => `<a class="chip nav tagchip" href="#/videos/tag/${encodeURIComponent(t.tag)}"># ${esc(t.tag)}</a>`).join('')}</div>` : ''}
      ${row('Continue watching', h.continue, (x) => wide(x, { play: true, showTitle: x.kind === 'episode' ? null : null }))}
      ${row('Next up', h.nextUp, (x) => wide(x, { play: true }))}
      ${h.rows.map((r) => row(r.title, r.items, r.kind === 'home' || r.kind === 'other' ? (x) => wide(x) : poster, `#/videos/lib/${r.library}`)).join('')}`;
    wire();
    if (h.hero.length > 1) {
      let i = 0;
      clearInterval(M.heroT);
      M.heroT = setInterval(() => {
        const el = $('#hero'); if (!el) return clearInterval(M.heroT);
        if (el.matches(':hover') || el.contains(document.activeElement)) return;
        i = (i + 1) % h.hero.length; el.classList.add('swap');
        setTimeout(() => { el.innerHTML = heroHtml(h.hero[i]); el.classList.remove('swap'); backdrop(h.hero[i].backdrop); wireHero(h.hero[i]); }, 400);
      }, 9000);
    }
    if (hero) wireHero(hero);
    ($('.hero .btn') || $('.wcard, .pcard'))?.focus({ preventScroll: true });
  }
  const heroHtml = (x) => `<div class="hero-in"><div class="kicker">From your library</div><h1>${esc(x.title)}</h1><div class="facts">${[x.year, x.duration ? fmtDur(x.duration) : '', x.genres, x.rating ? '★ ' + x.rating.toFixed(1) : ''].filter(Boolean).map((f) => `<span>${esc(f)}</span>`).join('')}</div>
    <p>${esc((x.overview || '').slice(0, 260))}</p><div class="actions"><button class="btn primary nav" data-hplay>▶ Play</button><a class="btn nav" href="#/movie/${x.id}">More info</a></div></div>`;
  const wireHero = (x) => { const b = $('[data-hplay]'); if (b) b.onclick = () => M.play(x.id); };

  // ================= 3D FOLDERS AND CLIPS (optional; Settings → General → 3D look) =================
  const FCOL = ['#3b82f6', '#f59e0b', '#10b981', '#ec4899', '#8b5cf6', '#06b6d4', '#ef4444', '#84cc16'];
  const colorOf = (s) => { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return FCOL[h % FCOL.length]; };
  M.stage3 = function ({ items, crumbs, tools = '', jumps = [], below = '', key }) {
    items.forEach((x, i) => { if (x.type === 'folder' && i && items[i - 1].color === x.color) x.color = FCOL[(FCOL.indexOf(x.color) + 3) % FCOL.length]; });      // neighbors never share a color
    const top = `<div class="st-top"><div class="st-crumbs">${crumbs}</div><div class="st-tools">${tools}</div></div>${jumps.length > 1 ? `<div class="st-jump">${jumps.map((j) => `<button class="nav" data-j="${j.i}">${esc(j.t)}</button>`).join('')}</div>` : ''}`;
    view.innerHTML = JD3D.html(items, 'media' + (jumps.length > 1 ? ' jumps' : ''), top) + below;
    const mem = 'jd.3dpos:' + key, was = sessionStorage.getItem(mem), start = Math.max(0, items.findIndex((x) => x.id === was)), links = $$('.st-dock a');
    const near = (i) => { let on = null; $$('.st-jump button').forEach((b) => { b.classList.remove('on'); if (Number(b.dataset.j) <= i) on = b; }); if (on) { on.classList.add('on'); const p = on.parentElement; p.scrollLeft = on.offsetLeft - p.clientWidth / 2 + on.offsetWidth / 2; } };
    near(start); links[start]?.focus({ preventScroll: true });
    $$('.st-jump button').forEach((b) => { b.onclick = () => { JD3D.live?.select(Number(b.dataset.j)); near(Number(b.dataset.j)); }; b.addEventListener('focus', () => b.click()); });
    return JD3D.start(items, { kind: 'media', start, onPick: (i) => { sessionStorage.setItem(mem, items[i].id); near(i); } });
  };
  M.folder3 = (x, href, note, pics) => ({ type: 'folder', id: 'f:' + (x.dir ?? x.id), name: x.name, href, note, pics, color: colorOf(x.name) });
  const day = (t) => new Date(t).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  // names or dates to jump to when there are many
  function jumpsFor(items, sort) {
    if (items.length < 25) return [];
    const out = []; let last = null;
    const span = sort === 'date' ? new Set(items.filter((x) => x.taken).map((x) => new Date(x.taken).getFullYear())).size : 0;
    items.forEach((x, i) => { const t = x.type === 'folder' ? 'Folders' : sort === 'date' ? (x.taken ? new Date(x.taken).toLocaleDateString(undefined, span > 1 ? { year: 'numeric' } : { month: 'short', year: 'numeric' }) : 'Undated') : sort === 'title' ? (/^[a-z]/i.test(x.name) ? x.name[0].toUpperCase() : '#') : null; if (t && t !== last) { out.push({ t, i }); last = t; } });
    return out;
  }
  async function library3(lib, dir, sort, st, viewKey, again) {
    // a year of a big flat folder looks like a folder: "…~y2019"
    const m = dir.match(/^(.*)~y(\d{4})$/), real = m ? m[1] : dir, year = m ? Number(m[2]) : null, home = `#/videos/lib/${lib.id}/f/`;
    const f = await api(`/api/media/folders?library=${lib.id}&sort=${sort}&dir=${encodeURIComponent(real)}`), yr = (x) => (x.taken ? new Date(x.taken).getFullYear() : 0);
    let clips = f.items.filter((x) => !st.unwatched || !x.watched), folders = year === null ? f.folders : [];
    let years = [];
    if (year !== null) clips = clips.filter((x) => yr(x) === year);
    else if (clips.length > 300) { const g = new Map(); for (const x of clips) { if (!g.has(yr(x))) g.set(yr(x), []); g.get(yr(x)).push(x); } if (g.size > 1) { years = [...g].sort((a, b) => b[0] - a[0]).map(([y, l]) => M.folder3({ name: y ? String(y) : 'Undated', dir: `${real}~y${String(y).padStart(4, '0')}` }, `${home}${encodeURIComponent(`${real}~y${String(y).padStart(4, '0')}`)}`, plural(l.length, 'video'), [l[0], l[l.length >> 1], l[l.length - 1]].map((x) => x.thumb).filter(Boolean))); clips = []; } }
    const items = [...folders.map((x) => M.folder3(x, home + encodeURIComponent(x.dir), plural(x.count, 'video'), x.thumbs || [x.thumb])), ...years,
      ...clips.map((x) => ({ type: 'clip', id: 'c:' + x.id, name: x.title, taken: x.taken, href: `#/movie/${x.id}`, run: () => M.play(x.id), img: x.thumb || x.backdrop || x.poster, color: '#5b8cff', note: x.kind === 'episode' ? SE(x) : x.taken ? day(x.taken) : x.year ? String(x.year) : '', time: x.duration ? clock(x.duration) : '', progress: x.progress > 1 ? x.progress / 100 : x.progress || 0, seen: x.watched }))];
    if (!items.length) return false;
    const path = [...f.path, ...(year !== null ? [{ name: year ? String(year) : 'Undated', dir }] : [])];
    const crumbs = `<a class="nav" href="${home}">${esc(lib.name)}</a>${path.map((p) => `<span>›</span><a class="nav" href="${home}${encodeURIComponent(p.dir)}">${esc(p.name)}</a>`).join('')}`;
    const tools = `<div class="seg small" id="v3sort">${[['date', 'Date'], ['title', 'A–Z'], ['added', 'New']].map(([k, n]) => `<button class="nav${sort === k ? ' on' : ''}" data-s="${k}">${n}</button>`).join('')}</div><button class="nav chip" id="v3off">▦ Grid</button>`;
    const done = M.stage3({ items, crumbs, tools, jumps: jumpsFor(items, sort), key: location.hash });
    $$('#v3sort button').forEach((b) => b.onclick = () => { localStorage.setItem('jd.vf', JSON.stringify({ ...st, sort: b.dataset.s })); again(); });
    $('#v3off').onclick = () => { localStorage.setItem(viewKey + '.3d', '0'); again(); };
    await done; return true;
  }

  // ================= LIBRARY GRID =================
  async function libraryPage(opt) {
    const libs = await api('/api/media/libraries');
    let lib = null, title = 'Videos', kind = null;
    if (opt.lib) { lib = libs.find((l) => l.id === Number(opt.lib)); if (!lib) { location.replace('#/videos'); return; } title = lib?.name || 'Library'; kind = lib?.kind; }
    if (opt.kind) { kind = opt.kind; title = { movies: 'Movies', tv: 'TV shows', home: 'Home videos' }[kind]; }
    if (opt.tag) title = `# ${opt.tag}`;
    if (opt.genre) title = opt.genre;
    if (kind === 'home') M.railTab = 'home';
    setCrumbs([['Media', '#/videos'], [title, '']]);
    const st = JSON.parse(localStorage.getItem('jd.vf') || '{}');
    const viewKey = 'jd.vview.' + (lib ? lib.id : opt.kind || 'x');
    const folderView = !!lib && (opt.dir != null || localStorage.getItem(viewKey) === 'folders');
    const sort = st.sort || (kind === 'home' ? 'date' : 'title');
    const can3 = JD3D.videos() && !opt.tag && !opt.genre, want3 = can3 && localStorage.getItem(viewKey + '.3d') !== '0' && (kind === 'home' || kind === 'other' || folderView); JD3D.skip = false;
    if (want3 && lib) { backdrop(''); if (await library3(lib, opt.dir || '', sort, st, viewKey, () => libraryPage(opt))) return; }
    else if (want3 && opt.kind === 'home') {       // several home-video libraries: one folder each
      const l = await Promise.all(libs.filter((x) => x.kind === 'home').map(async (x) => { const f = await api(`/api/media/folders?library=${x.id}&sort=date`); return M.folder3({ name: x.name, id: 'lib' + x.id }, `#/videos/lib/${x.id}`, x.count != null ? plural(x.count, 'video') : '', [...f.items.slice(0, 2).map((i) => i.thumb), ...f.folders.flatMap((d) => d.thumbs || [])].filter(Boolean).slice(0, 3)); }));
      if (l.length) { backdrop(''); const p = M.stage3({ items: l, crumbs: `<b>${esc(title)}</b>`, tools: '<button class="nav chip" id="v3off">▦ Grid</button>', key: location.hash }); $('#v3off').onclick = () => { localStorage.setItem(viewKey + '.3d', '0'); libraryPage(opt); }; return void await p; }
    }
    const qs = new URLSearchParams();
    if (lib) qs.set('library', lib.id);
    if (opt.tag) qs.set('tag', opt.tag);
    if (opt.genre) qs.set('genre', opt.genre);
    let items = [], shows = [];
    const libIds = opt.kind ? libs.filter((l) => l.kind === opt.kind).map((l) => l.id) : null;
    if (kind === 'tv' || opt.tag || opt.genre) shows = await api(`/api/media/shows?${qs}`).then((l) => (libIds ? l.filter((s) => libIds.includes(s.library)) : l));
    if (kind !== 'tv') {
      if (libIds) { for (const id of libIds) items.push(...(await api(`/api/media/items?library=${id}&sort=${sort}`))); }
      else items = await api(`/api/media/items?${qs}&sort=${sort}${opt.tag || opt.genre ? '' : ''}`);
      if (opt.tag || opt.genre) items = items.filter((i) => i.kind !== 'episode');
    }
    if (st.unwatched) { items = items.filter((i) => !i.watched); shows = shows.filter((s) => s.unwatched); }
    const genres = kind === 'movies' || kind === 'tv' ? await api(`/api/media/genres${lib ? '?library=' + lib.id : ''}`) : [];
    backdrop(items.find((i) => i.backdrop)?.backdrop || shows.find((s) => s.backdrop)?.backdrop || '');
    const homeish = kind === 'home' || kind === 'other';
    let body;
    let crumbs = '';
    if (folderView) {
      const f = await api(`/api/media/folders?library=${lib.id}&sort=${sort}&dir=${encodeURIComponent(opt.dir || '')}`);
      items = f.items; shows = [];
      if (st.unwatched) items = items.filter((i) => !i.watched);
      crumbs = `<div class="fcrumbs"><a class="nav" href="#/videos/lib/${lib.id}/f/">📁 ${esc(lib.name)}</a>${f.path.map((p) => ` <span>›</span> <a class="nav" href="#/videos/lib/${lib.id}/f/${encodeURIComponent(p.dir)}">${esc(p.name)}</a>`).join('')}</div>`;
      body = `${f.folders.length ? `<div class="fgrid">${f.folders.map((x) => `<a class="fcard nav" href="#/videos/lib/${lib.id}/f/${encodeURIComponent(x.dir)}"><div class="fthumb">${x.thumb ? `<img loading="lazy" src="${x.thumb}" alt="">` : ''}<span class="ftab">📁</span></div><b>${esc(x.name)}</b><small>${x.count} video${x.count === 1 ? '' : 's'}</small></a>`).join('')}</div>` : ''}
        ${items.length ? (homeish ? `<div class="wgrid">${items.map((x) => wide(x, { play: true })).join('')}</div>` : `<div class="pgrid">${items.map(poster).join('')}</div>`) : ''}`;
    } else if (homeish && sort === 'date') {
      const groups = {};
      for (const it of items) { const k = it.taken ? new Date(it.taken).toLocaleDateString(undefined, { year: 'numeric', month: 'long' }) : 'Undated'; (groups[k] = groups[k] || []).push(it); }
      body = Object.entries(groups).map(([k, l]) => `<h3 class="mgroup">${esc(k)}</h3><div class="wgrid">${l.map((x) => wide(x, { play: true })).join('')}</div>`).join('');
    } else body = `${shows.length ? `<div class="pgrid">${shows.map(poster).join('')}</div>` : ''}${items.length ? (homeish ? `<div class="wgrid">${items.map((x) => wide(x, { play: true })).join('')}</div>` : `<div class="pgrid">${items.map(poster).join('')}</div>`) : ''}`;
    view.innerHTML = `<div class="listhead"><h1>${esc(title)}</h1>${folderView ? '' : `<span class="pill">${items.length + shows.length}</span>`}
      ${lib ? `<div class="seg small" id="vview"><button class="nav${folderView ? '' : ' on'}" data-v="all">All</button><button class="nav${folderView ? ' on' : ''}" data-v="folders">📁 Folders</button></div>` : ''}${can3 && (lib || opt.kind === 'home') ? '<button class="chip nav" id="v3on">✨ 3D</button>' : ''}
      <div class="seg small" id="vsort">${[['title', 'A–Z'], ['added', 'Recently added'], ['year', 'Year'], ['rating', 'Rating'], ...(homeish ? [['date', 'Date']] : [])].map(([k, n]) => `<button class="nav${sort === k ? ' on' : ''}" data-s="${k}">${n}</button>`).join('')}</div>
      <label class="switch"><input type="checkbox" class="nav" id="vunw" ${st.unwatched ? 'checked' : ''}>Unwatched only</label></div>
      ${crumbs}
      ${genres.length && !folderView ? `<div class="libchips">${genres.slice(0, 24).map((g) => `<a class="chip nav${opt.genre === g.name ? ' on' : ''}" href="#/videos/genre/${encodeURIComponent(g.name)}">${esc(g.name)} <small>${g.count}</small></a>`).join('')}</div>` : ''}
      ${body || '<div class="empty-state"><h2>Nothing here yet</h2><p>New files are picked up automatically — or run a scan in Settings → Videos.</p></div>'}`;
    if ($('#v3on')) $('#v3on').onclick = () => { localStorage.setItem(viewKey + '.3d', '1'); if (lib && !homeish && !folderView) { localStorage.setItem(viewKey, 'folders'); location.hash = `#/videos/lib/${lib.id}/f/`; } else libraryPage(opt); };
    $$('#vsort button').forEach((b) => b.onclick = () => { localStorage.setItem('jd.vf', JSON.stringify({ ...st, sort: b.dataset.s })); libraryPage(opt); });
    $('#vunw').onchange = (e) => { localStorage.setItem('jd.vf', JSON.stringify({ ...st, unwatched: e.target.checked })); libraryPage(opt); };
    $$('#vview button').forEach((b) => b.onclick = () => { localStorage.setItem(viewKey, b.dataset.v); location.hash = b.dataset.v === 'folders' ? `#/videos/lib/${lib.id}/f/` : `#/videos/lib/${lib.id}`; });
    wire();
    $('.pcard, .wcard')?.focus({ preventScroll: true });
  }

  // ================= MOVIE / VIDEO / EPISODE =================
  async function itemPage(id) {
    const x = await api(`/api/media/items/${id}`);
    const ex = x.extra || {};
    backdrop(x.backdrop || x.thumb || '');
    setCrumbs(x.showInfo ? [['Movies & TV', '#/videos'], [x.showInfo.title, `#/show/${x.showInfo.id}`], [SE(x), '']] : [['Movies & TV', '#/videos'], [x.title, '']]);
    const res = x.height ? (x.height >= 2000 ? '4K' : x.height >= 1000 ? '1080p' : x.height >= 700 ? '720p' : `${x.height}p`) : '';
    view.innerHTML = `<section class="detail">
      <div class="dposter">${x.poster && x.kind !== 'episode' ? `<img src="${esc(x.poster)}" alt="">` : x.thumb ? `<img class="wide" src="${esc(x.thumb)}" alt="">` : ''}</div>
      <div class="dinfo">
        ${x.showInfo ? `<a class="kicker nav" href="#/show/${x.showInfo.id}">${esc(x.showInfo.title)} · Season ${x.season}, Episode ${x.episode}</a>` : ex.tagline ? `<div class="kicker">${esc(ex.tagline)}</div>` : ''}
        <h1>${esc(x.title)}</h1>
        <div class="facts">${[x.year, x.duration ? fmtDur(x.duration) : '', ex.cert, res, x.rating ? '★ ' + x.rating.toFixed(1) : ''].filter(Boolean).map((f) => `<span>${esc(f)}</span>`).join('')}</div>
        ${x.genres ? `<div class="libchips">${x.genres.split(',').map((g) => `<a class="chip nav" href="#/videos/genre/${encodeURIComponent(g.trim())}">${esc(g.trim())}</a>`).join('')}</div>` : ''}
        <div class="actions">
          <button class="btn primary nav" id="dPlay">▶ ${x.position > 30 ? `Resume from ${clock(x.position)}` : 'Play'}</button>
          ${x.position > 30 ? '<button class="btn nav" id="dRestart">Start over</button>' : ''}
          ${ex.trailer ? '<button class="btn nav" id="dTrailer">Trailer</button>' : ''}
          <button class="btn nav" id="dWatched">${x.watched ? '✓ Watched' : 'Mark watched'}</button>
          <button class="btn nav" id="dFav">${x.favorite ? '★ Favorite' : '☆ Favorite'}</button>
          <button class="btn nav" id="dParty">Watch together</button>
          <button class="btn nav" id="dTags">Tags</button>
          ${x.isAdmin ? '<button class="btn nav" id="dEdit">Fix info</button>' : ''}
        </div>
        <p class="overview">${esc(x.overview || '')}</p>
        ${ex.director ? `<div class="tip">Directed by ${esc(ex.director)}</div>` : ''}
        ${ex.cast?.length ? `<div class="cast">${ex.cast.slice(0, 10).map((c) => `<span><b>${esc(c.name)}</b>${esc(c.role || '')}</span>`).join('')}</div>` : ''}
        <div class="libchips">${[...x.folderTags, ...x.tags].map((t) => `<a class="chip nav tagchip" href="#/videos/tag/${encodeURIComponent(t)}"># ${esc(t)}</a>`).join('')}</div>
        ${x.next ? `<div class="nextep"><span class="tip">Next episode</span> <a class="nav" href="#/movie/${x.next.id}">S${x.next.season}·E${x.next.episode} · ${esc(x.next.title)}</a></div>` : ''}
        <details class="tip fileinfo"><summary>File</summary><code>${esc(x.file)}</code> · ${JD.fmtSize(x.size || 0)} · ${esc([x.vcodec, x.acodec].filter(Boolean).join(' / '))}${x.width ? ` · ${x.width}×${x.height}` : ''}${x.subs.length ? ` · subtitles: ${x.subs.map((s) => esc(s.label)).join(', ')}` : ''}${x.alsoAt.length ? `<br>Also found at (hidden as duplicates): ${x.alsoAt.map((p) => `<code>${esc(p)}</code>`).join(' ')}` : ''}</details>
      </div></section>`;
    $('#dPlay').onclick = () => M.play(x.id);
    if ($('#dRestart')) $('#dRestart').onclick = () => M.play(x.id, { from: 0 });
    if ($('#dTrailer')) $('#dTrailer').onclick = () => trailer(ex.trailer);
    $('#dWatched').onclick = async () => { await api(`/api/media/items/${x.id}/watched`, { method: 'POST', body: JSON.stringify({ watched: !x.watched }) }); itemPage(x.id); };
    $('#dFav').onclick = async () => { await api(`/api/media/items/${x.id}/favorite`, { method: 'POST' }); itemPage(x.id); };
    $('#dParty').onclick = () => M.party && M.party.start({ type: 'video', id: x.id, title: x.title });
    $('#dTags').onclick = () => tagModal(`/api/media/items/${x.id}/tags`, x.tags, () => itemPage(x.id), x.folderTags);
    if ($('#dEdit')) $('#dEdit').onclick = () => fixInfo(x);
    $('#dPlay').focus({ preventScroll: true });
  }
  function tagModal(url, tags, done, inherited = []) {
    modal(`<h2>Tags</h2><div class="tip">Group things your way — “home videos”, “action movies”, “kids”, “Christmas”… Tags show up as chips on the Movies & TV page.${inherited.length ? ` From its folder: ${inherited.map(esc).join(', ')}.` : ''}</div>
      <input class="inp nav" id="tgIn" value="${esc(tags.join(', '))}" placeholder="kids, christmas, favorites" style="margin-top:10px">
      <div class="actions"><button class="btn primary nav" id="tgSave">Save</button><button class="btn nav" data-close>Cancel</button></div>`, (m) => {
      $('#tgSave', m).onclick = async () => { await api(url, { method: 'PUT', body: JSON.stringify({ tags: $('#tgIn', m).value.split(',') }) }); closeModal(); done(); };
    });
  }
  function fixInfo(x) {
    modal(`<h2>Fix info</h2><div class="tip">Wrong poster or movie? Paste the TMDB number from the movie’s page on themoviedb.org (the number in the address, like 603 for <code>themoviedb.org/movie/603</code>).</div>
      <div class="field"><input class="inp nav" id="fxT" value="${esc(x.title)}" placeholder="Title"><input class="inp nav" id="fxY" value="${x.year || ''}" placeholder="Year" style="max-width:100px"></div>
      <div class="field"><input class="inp nav" id="fxTm" value="${x.tmdb || ''}" placeholder="TMDB number"></div>
      <div class="actions"><button class="btn primary nav" id="fxS">Save</button><button class="btn nav" data-close>Cancel</button></div>`, (m) => {
      $('#fxS', m).onclick = async () => {
        const body = { title: $('#fxT', m).value, year: $('#fxY', m).value };
        if (String($('#fxTm', m).value) !== String(x.tmdb || '')) body.tmdb = $('#fxTm', m).value;
        await api(`/api/media/items/${x.id}/info`, { method: 'PUT', body: JSON.stringify(body) }); closeModal(); itemPage(x.id);
      };
    });
  }
  function trailer(key) {
    if (!key) return;
    modal(`<div class="trailer"><iframe src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(key)}?autoplay=1&rel=0" allow="autoplay; fullscreen; encrypted-media" allowfullscreen title="Trailer"></iframe></div><div class="actions"><button class="btn nav" data-close>Close</button></div>`);
    $('#modal').classList.add('wide');
  }
  M.trailer = trailer;

  // ================= SHOW =================
  async function showPage(id, season) {
    const s = await api(`/api/media/shows/${id}`);
    const ex = s.extra || {};
    backdrop(s.backdrop || '');
    setCrumbs([['Movies & TV', '#/videos'], [s.title, '']]);
    const cur = season !== undefined ? Number(season) : (s.episodes.find((e) => e.id === s.next)?.season ?? s.seasons[0]);
    const next = s.episodes.find((e) => e.id === s.next);
    view.innerHTML = `<section class="detail">
      <div class="dposter">${s.poster ? `<img src="${esc(s.poster)}" alt="">` : ''}</div>
      <div class="dinfo"><h1>${esc(s.title)}</h1>
        <div class="facts">${[s.year, ex.network, ex.cert, plural(s.episodes.length, 'episode'), s.rating ? '★ ' + s.rating.toFixed(1) : ''].filter(Boolean).map((f) => `<span>${esc(f)}</span>`).join('')}</div>
        <div class="actions">${next ? `<button class="btn primary nav" id="sPlay">▶ ${next.progress ? 'Resume' : 'Play'} ${SE(next)}</button>` : ''}<button class="btn nav" id="sTags">Tags</button>${isAdmin() ? '<button class="btn nav" id="sFix">Fix info</button>' : ''}</div>
        <p class="overview">${esc(s.overview || '')}</p>
        ${ex.cast?.length ? `<div class="cast">${ex.cast.slice(0, 8).map((c) => `<span><b>${esc(c.name)}</b>${esc(c.role || '')}</span>`).join('')}</div>` : ''}
      </div></section>
      <div class="tabs">${s.seasons.map((n) => `<a class="chip nav${n === cur ? ' on' : ''}" href="#/show/${s.id}/${n}">${n === 0 ? 'Specials' : 'Season ' + n}</a>`).join('')}
        <button class="chip nav" id="sSeasonW">Mark season watched</button></div>
      <div class="eplist">${s.episodes.filter((e) => e.season === cur).map((e) => `<div class="ep">
        <a class="wcard nav" href="#/movie/${e.id}" data-play="${e.id}"><div class="wimg">${e.thumb || e.poster ? `<img loading="lazy" src="${esc(e.poster || e.thumb)}" alt="">` : ''}<span class="dur">${e.duration ? clock(e.duration) : ''}</span>${progressBar(e.progress)}<span class="playo">▶</span></div></a>
        <div class="epi"><b>${e.episode}. ${esc(e.title)}</b> ${e.watched ? '<span class="state ok">WATCHED</span>' : ''}<p>${esc((e.overview || '').slice(0, 300))}</p><a class="tip nav" href="#/movie/${e.id}">Details ›</a></div></div>`).join('')}</div>`;
    if ($('#sPlay')) $('#sPlay').onclick = () => M.play(next.id);
    $('#sTags').onclick = () => tagModal(`/api/media/shows/${s.id}/tags`, s.tags, () => showPage(id, cur));
    $('#sSeasonW').onclick = async () => { await api(`/api/media/items/${s.id}/watched`, { method: 'POST', body: JSON.stringify({ season: cur }) }); showPage(id, cur); };
    if ($('#sFix')) $('#sFix').onclick = () => modal(`<h2>Fix show info</h2><div class="tip">Paste the TMDB number from the show’s page on themoviedb.org (like 1396 for <code>themoviedb.org/tv/1396</code>).</div><div class="field"><input class="inp nav" id="sfT" value="${esc(s.title)}"><input class="inp nav" id="sfN" value="${s.tmdb || ''}" placeholder="TMDB number"></div><div class="actions"><button class="btn primary nav" id="sfS">Save</button><button class="btn nav" data-close>Cancel</button></div>`, (m) => {
      $('#sfS', m).onclick = async () => { await api(`/api/media/shows/${s.id}/info`, { method: 'PUT', body: JSON.stringify({ title: $('#sfT', m).value, tmdb: $('#sfN', m).value }) }); closeModal(); showPage(id, cur); };
    });
    wire();
    ($('#sPlay') || $('.wcard'))?.focus({ preventScroll: true });
  }

  // ================= THE PLAYER =================
  // MP4s play straight from the file. Anything else is converted on the server as it plays;
  // then the video element only knows the part from where we started, so we keep the offset.
  const caps = (() => {
    const v = document.createElement('video');
    const ok = (t) => !!v.canPlayType(t);
    return { hevc: ok('video/mp4; codecs="hvc1.1.6.L93.B0"'), vp9: ok('video/webm; codecs="vp9"'), av1: ok('video/mp4; codecs="av01.0.05M.08"'), ac3: ok('audio/mp4; codecs="ac-3"') };
  })();
  const capQs = () => Object.entries(caps).filter(([, v]) => v).map(([k]) => `${k}=1`).join('&');
  M.play = async function play(id, opts = {}) {
    const info = await api(`/api/media/items/${id}/playinfo?${capQs()}`);
    const item = await api(`/api/media/items/${id}`);
    const from = M.player?.from || document.activeElement;      // the clip you picked: the highlight returns to it afterwards
    M.switching = true; closePlayer(true); M.switching = false;
    const start = opts.from !== undefined ? opts.from : info.position > 30 ? info.position : 0;
    const P = { id, info, item, offset: 0, dur: info.duration || item.duration || 0, subs: [], sub: null, hideT: null, saveT: null, ended: false, party: opts.party || null, from };
    M.player = P;
    const el = document.createElement('div');
    el.className = 'vplayer'; el.id = 'vplayer';
    el.innerHTML = `<video id="vv" playsinline autoplay></video>
      <div class="vtop"><button class="btn small" id="vBack">‹ Back</button><div class="vt"><b>${esc(item.showInfo ? item.showInfo.title : item.title)}</b>${item.showInfo ? `<span>${SE(item)} · ${esc(item.title)}</span>` : ''}</div>${P.party ? '<span class="state ok">WATCHING TOGETHER</span>' : ''}<span class="vmode tip"></span></div>
      <div class="vbot">
        <div class="vseek" id="vSeek"><i id="vBuf"></i><i id="vPos"></i><b id="vKnob"></b><span id="vHover"></span></div>
        <div class="vctl"><button class="vb" id="vPP" aria-label="Play or pause">❚❚</button><button class="vb" id="vRw" aria-label="Back 10 seconds">↺10</button><button class="vb" id="vFf" aria-label="Forward 30 seconds">30↻</button>
          <span class="vtime" id="vTime">0:00 / ${clock(P.dur)}</span><span style="flex:1"></span>
          <button class="vb" id="vCC" ${info.subs.length ? '' : 'hidden'}>Subtitles</button>
          ${item.next ? '<button class="vb" id="vNext">Next ▸</button>' : ''}
          <button class="vb" id="vFS" aria-label="Full screen">⛶</button></div></div>
      <div class="vupnext" id="vUp" hidden></div><div class="vsubs" id="vSubs"></div>`;
    document.body.appendChild(el);
    document.body.classList.add('playing');
    const v = $('#vv');
    P.v = v;
    const cur = () => P.offset + (v.currentTime || 0);
    P.cur = cur;
    const load = (t) => {
      if (info.mode === 'direct') { if (!v.src) v.src = info.url; v.currentTime = t; return; }
      P.offset = t;
      v.src = `${info.url}?t=${t.toFixed(1)}&${P.force ? 'force=1' : capQs()}&h=${Math.min(2160, screen.height * devicePixelRatio || 1080)}${P.sw ? '&sw=1' : ''}`;
      // if the converted picture doesn't start, try once more converting on the processor
      clearTimeout(P.wd);
      P.wd = setTimeout(() => { if (M.player === P && !P.sw && v.currentTime < 0.2 && !P.userPaused) retrySw(); }, 9000);
    };
    const retrySw = () => { if (P.sw || info.mode === 'direct') return; P.sw = true; info.gpu = false; toast('Trying another way to play this video…'); load(P.offset); v.play().catch(() => {}); };
    P.seek = (t) => { t = Math.max(0, Math.min(P.dur - 1, t)); if (info.mode === 'direct') v.currentTime = t; else load(t); showUi(); P.party?.local(v.paused ? 'pause' : 'seek', t); };
    load(start);
    v.play().catch(() => {});
    // sound but a black picture = this screen can't decode the video (common on Fire TV / older TVs with
    // HEVC, 10-bit or unusual files): switch to a plain H.264 conversion from the same spot, once
    const blackCheck = () => {
      if (M.player !== P || P.force || !item.vcodec || v.paused || v.currentTime < 1) return;
      const q = v.getVideoPlaybackQuality ? v.getVideoPlaybackQuality() : null;
      if (v.videoWidth === 0 || (q && q.totalVideoFrames === 0)) {
        const t = cur(); P.force = true; clearTimeout(P.wd);
        toast('This screen can’t show this video’s picture — converting it…');
        info.mode = 'transcode'; info.url = `/api/media/items/${id}/stream`; info.gpu = false;
        load(t); v.play().catch(() => {});
      }
    };
    v.addEventListener('playing', () => setTimeout(blackCheck, 4000));
    v.addEventListener('timeupdate', function once() { if (v.currentTime > 4) { v.removeEventListener('timeupdate', once); blackCheck(); } });
    const pp = () => (v.paused ? v.play() : v.pause());
    P.toggle = pp;
    $('#vPP').onclick = pp;
    v.onclick = pp;
    v.ondblclick = () => fs();
    $('#vRw').onclick = () => P.seek(cur() - 10);
    $('#vFf').onclick = () => P.seek(cur() + 30);
    $('#vBack').onclick = () => closePlayer();
    P.party = P.party || null;
    $('#vFS').onclick = () => fs();
    const goNext = () => { const n = item.next; if (P.party) M.party?.next?.(n); M.play(n.id, { from: 0, party: P.party }); };
    if ($('#vNext')) $('#vNext').onclick = goNext;
    const fs = () => (document.fullscreenElement ? document.exitFullscreen() : el.requestFullscreen()).catch(() => {});
    v.onplay = () => { if (M.player !== P) return; $('#vPP').textContent = '❚❚'; P.party?.local('play', cur()); };
    v.onpause = () => { if (M.player !== P) return; P.userPaused = v.currentTime > 0.2; $('#vPP').textContent = '▶'; P.party?.local('pause', cur()); save(); };
    v.ontimeupdate = () => {
      if (M.player !== P) return;
      const t = cur();
      $('#vTime').textContent = `${clock(t)} / ${clock(P.dur)}`;
      $('#vPos').style.width = `${(t / P.dur) * 100}%`; $('#vKnob').style.left = `${(t / P.dur) * 100}%`;
      try { const b = v.buffered; if (b.length) $('#vBuf').style.width = `${((P.offset + b.end(b.length - 1)) / P.dur) * 100}%`; } catch {}
      drawSub(t);
      if (item.next && P.dur - t < 25 && !P.upShown) upNext();
    };
    v.onended = () => { P.ended = true; save(true); if (item.next) goNext(); else closePlayer(); };
    v.onerror = () => { if (info.mode !== 'direct' && !P.sw) return retrySw(); if (info.mode === 'direct' && !P.fellBack) { P.fellBack = true; info.mode = 'transcode'; info.url = `/api/media/items/${id}/stream`; load(cur()); toast('Switching to converted playback for this device'); } };
    // seek bar
    const sk = $('#vSeek');
    const at = (e) => { const r = sk.getBoundingClientRect(); return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * P.dur; };
    sk.onclick = (e) => P.seek(at(e));
    sk.onmousemove = (e) => { const h = $('#vHover'); h.textContent = clock(at(e)); h.style.left = `${(at(e) / P.dur) * 100}%`; };
    // subtitles (we draw them ourselves, so they line up after a seek in converted playback)
    if ($('#vCC')) $('#vCC').onclick = () => pickSub();
    const lang = (navigator.language || 'en').slice(0, 2);
    const auto = info.subs.find((s) => s.forced) || (localStorage.getItem('jd.subs') === 'on' ? info.subs.find((s) => s.lang?.startsWith(lang)) || info.subs[0] : null);
    if (auto) loadSub(auto);
    // save progress
    const save = (end) => { if (!P.dur) return; api(`/api/media/items/${id}/progress`, { method: 'POST', body: JSON.stringify({ position: end ? P.dur : cur(), duration: P.dur }) }).catch(() => {}); };
    P.save = save;
    P.saveT = setInterval(() => { if (!v.paused) save(); }, 10000);
    // controls hide after 3 s
    const showUi = () => { el.classList.add('ui'); clearTimeout(P.hideT); P.hideT = setTimeout(() => { if (!v.paused) el.classList.remove('ui'); }, 3000); };
    P.showUi = showUi;
    el.addEventListener('mousemove', showUi);
    showUi();
    function upNext() {
      P.upShown = true;
      const u = $('#vUp'); u.hidden = false;
      u.innerHTML = `<span class="tip">Up next</span><b>S${item.next.season}·E${item.next.episode} · ${esc(item.next.title)}</b><div><button class="btn small primary" id="upGo">Play now</button><button class="btn small" id="upNo">Cancel</button></div>`;
      $('#upGo').onclick = goNext;
      $('#upNo').onclick = () => { u.hidden = true; item.next = null; };
    }
    async function loadSub(s) {
      P.sub = s; localStorage.setItem('jd.subs', s ? 'on' : 'off');
      if (!s) { P.cues = []; $('#vSubs').textContent = ''; return; }
      const txt = await fetch(`/api/media/items/${id}/subs/${s.id}.vtt`).then((r) => r.text()).catch(() => '');
      const ts = (x) => { const p = x.trim().split(':').map(Number); return p.length === 3 ? p[0] * 3600 + p[1] * 60 + p[2] : p[0] * 60 + p[1]; };
      P.cues = [...txt.matchAll(/((?:\d+:)?\d\d:\d\d\.\d+)\s+-->\s+((?:\d+:)?\d\d:\d\d\.\d+)[^\n]*\n([\s\S]*?)(?:\n\n|$)/g)].map((m) => ({ a: ts(m[1]), b: ts(m[2]), t: m[3].replace(/<[^>]+>/g, '').trim() }));
    }
    function drawSub(t) { const c = (P.cues || []).find((x) => t >= x.a && t <= x.b); const s = c ? c.t : ''; if ($('#vSubs').textContent !== s) $('#vSubs').textContent = s; }
    // the iPhone's full-screen player only shows the video, so the subtitles go along as its own
    let tt = null;
    v.addEventListener('webkitbeginfullscreen', () => {
      if (!(P.cues || []).length) return; tt = tt || v.addTextTrack('subtitles', 'Subtitles', lang); while (tt.cues && tt.cues.length) tt.removeCue(tt.cues[0]);
      for (const c of P.cues) if (c.b > P.offset) try { tt.addCue(new VTTCue(Math.max(0, c.a - P.offset), c.b - P.offset, c.t)); } catch {} tt.mode = 'showing';
    });
    v.addEventListener('webkitendfullscreen', () => { if (tt) tt.mode = 'disabled'; });
    function pickSub() {
      modal(`<h2>Subtitles</h2><div class="list">${[{ id: '', label: 'Off' }, ...info.subs].map((s) => `<button class="li nav${(P.sub?.id || '') === s.id ? ' on' : ''}" data-sid="${s.id}">${esc(s.label)}</button>`).join('')}</div>`, (m) => {
        $$('[data-sid]', m).forEach((b) => b.onclick = () => { loadSub(info.subs.find((s) => s.id === b.dataset.sid) || null); closeModal(); });
      });
    }
    return P;
  };
  function closePlayer(switching) {
    const P = M.player;
    if (!P) return;
    try { if (!P.ended) P.save(); } catch {}
    clearInterval(P.saveT);
    P.v.removeAttribute('src'); P.v.load();
    $('#vplayer')?.remove();
    document.body.classList.remove('playing');
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    P.party?.closed();
    M.player = null;
    if (switching) return;
    const tv = document.documentElement.classList.contains('tv');
    if (tv && P.from?.isConnected && P.from !== document.body && !/^#\/(movie|show)/.test(location.hash)) return window.JDNav ? window.JDNav.focus(P.from) : P.from.focus();   // still on the same page: same clip highlighted
    if (/^#\/(movie|show|videos)/.test(location.hash)) Promise.resolve(M.route(location.hash)).then(() => tv && ($('#dPlay') || $('#sPlay'))?.focus());
  }
  M.back = () => { if (M.player) { closePlayer(); return true; } if (M.photos?.viewerOpen()) { M.photos.closeViewer(); return true; } return false; };
  M.closePlayer = closePlayer;
  // remote / keyboard in the player
  document.addEventListener('keydown', (e) => {
    const P = M.player;
    if (!P || $('#modal')) return;
    const k = e.key;
    if (k === ' ' || k === 'Enter' || k === 'MediaPlayPause') { e.preventDefault(); e.stopPropagation(); P.toggle(); P.showUi(); }
    else if (k === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); P.seek(P.cur() - 10); }
    else if (k === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); P.seek(P.cur() + 30); }
    else if (k === 'ArrowUp' || k === 'ArrowDown') { e.preventDefault(); e.stopPropagation(); P.showUi(); }
    else if (k === 'Escape' || k === 'Backspace' || k === 'BrowserBack') { e.preventDefault(); e.stopPropagation(); closePlayer(); }
  }, true);

  // ================= ONE SEARCH BOX =================
  M.search = async function (q) {
    setCrumbs([['Search', '']]); setGlow(null);
    view.innerHTML = '<div class="empty-state"><p>Searching…</p></div>';
    const r = await api(`/api/watch/search?q=${encodeURIComponent(q)}`);
    const games = r.games;
    const sec = (t, html, n, more) => (n ? `<section class="mrow"><div class="shelf-h"><h2>${t}</h2><span class="pill">${n}</span>${more ? `<a class="nav" href="${more}">See all ›</a>` : ''}</div>${html}</section>` : '');
    view.innerHTML = `<div class="listhead"><h1>“${esc(q)}”</h1></div>
      ${sec('Your movies & videos', `<div class="mscroll">${r.library.map((x) => poster({ ...x, type: null, poster: `/api/media/items/${x.id}/art` })).join('')}</div>`, r.library.length)}
      ${sec('Your TV shows', `<div class="mscroll">${r.shows.map((x) => poster({ ...x, type: 'show', poster: `/api/media/shows/${x.id}/art`, episodes: 0 })).join('')}</div>`, r.shows.length)}
      ${sec('Live TV', `<div class="mscroll">${r.channels.map((c) => `<a class="chip nav big" href="#/tv/ch/${c.id}"><img src="/api/tv/logo/${c.id}" alt="" onerror="this.remove()">${esc(c.name)}</a>`).join('')}</div>`, r.channels.length)}
      ${sec('Games', `<div class="mscroll">${games.map((g) => `<a class="pcard nav" href="#/game/${g.id}"><div class="pimg game"><img loading="lazy" src="/api/arcade/games/${g.id}/art" alt=""></div><div class="pcap"><b>${esc(g.title)}</b><span>${esc(JD.S.byId[g.system]?.name || '')}</span></div></a>`).join('')}</div>`, games.length, `#/games-search/${encodeURIComponent(q)}`)}
      ${sec('Movies & shows · where to watch', `<div class="wresults">${r.streaming.map(wres).join('')}</div>`, r.streaming.length, `#/watch/search/${encodeURIComponent(q)}`)}
      ${!r.library.length && !r.shows.length && !r.channels.length && !games.length && !r.streaming.length ? `<div class="empty-state"><h2>Nothing found</h2><p>${r.streaming ? '' : ''}Try a shorter word.${''}</p></div>` : ''}`;
    $$('.pcard img').forEach((i) => (i.onerror = () => i.remove()));
    wireWres();
    wire();
  };

  // ================= STREAMING =================
  let SV = null;
  async function services() { if (!SV) SV = await api('/api/watch/services'); return SV; }
  async function openService(id, title) {
    // Browsers: open a separate full-size window right away (before any wait, so it isn't blocked as a pop-up).
    // Closing that window brings you straight back to JD.
    const native = window.JDNative?.openApp || window.JDNative?.openWeb;
    const w = native ? null : window.open('about:blank', 'jd-stream-' + id, `popup=yes,left=0,top=0,width=${screen.availWidth},height=${screen.availHeight}`);
    const r = await api(`/api/watch/open/${id}${title ? '?title=' + encodeURIComponent(title) : ''}`);
    // JD apps: Fire TV/Android open the service's own app; Pi/Mac/PC open it in JD's built-in browser (with DRM)
    if (window.JDNative?.openApp && (r.android || r.name)) { try { return window.JDNative.openApp(r.android || '', r.url, r.name || id); } catch { return window.JDNative.openApp(r.android || '', r.url); } }
    if (window.JDNative?.openWeb) return window.JDNative.openWeb(r.url, { title: r.name || id });
    if (w && !w.closed) { try { w.opener = null; } catch {} w.location.replace(r.url); w.focus(); return; }
    location.assign(r.url);   // pop-ups blocked: use this window (Back returns here)
  }
  M.openService = openService;
  M.resetServices = () => { SV = null; };
  async function watchHome() {
    setCrumbs([['Streaming', '']]); setGlow(null);
    let sv = await services();
    const hid = new Set(sv.hidden || []);
    sv = { ...sv, all: sv.all.filter((s) => !hid.has(s.id) && s.kind !== 'music') };
    const mine = sv.all.filter((s) => sv.enabled.includes(s.id));
    const logo = (s) => `<img class="svlogo" src="/api/watch/logo/${s.id}" alt="" loading="lazy" onerror="this.remove()">`;
    const tile = (s) => `<button class="svtile nav" data-sv="${s.id}" style="--c:${s.color}">${logo(s)}<b>${esc(s.name)}</b></button>`;
    const KINDS = [['sub', 'Subscriptions'], ['live', 'Live TV services'], ['sports', 'Sports'], ['free', 'Free']];
    const others = KINDS.map(([k, n]) => { const l = sv.all.filter((s) => s.kind === k && !sv.enabled.includes(s.id)); return l.length ? `<h3 class="svh">${n}</h3><div class="svtiles small">${l.map(tile).join('')}</div>` : ''; }).join('');
    const tiles = `<h3 class="svh">Your services</h3><div class="svtiles">${mine.map(tile).join('')}<a class="svtile add nav" href="#/watch/services">＋ Services</a></div>
      <details class="svmore" open><summary class="nav">All streaming services</summary>${others}</details>`;
    let rows = '';
    try {
      const h = await api('/api/watch/home');
      backdrop(h.rows[0]?.items.find((x) => x.backdrop)?.backdrop || '');
      rows = h.rows.map((r) => row(r.title, r.items, (x) => poster(x))).join('');
    } catch (e) { rows = `<div class="panel" style="margin-top:20px"><h3>Trending, coming soon and “where to watch”</h3><div class="tip">${esc(e.message)}</div>${isAdmin() ? '<a class="btn small nav" href="#/settings/videos" style="margin-top:10px">Add TMDB key</a>' : ''}</div>`; backdrop(''); }
    const wl = await api('/api/watch/watchlist');
    view.innerHTML = `<div class="listhead"><h1>Streaming</h1><a class="chip nav" href="#/watch/list">Watchlist <small>${wl.length}</small></a></div>
      <form class="wsearch" id="wsF"><input class="inp nav" id="wsQ" placeholder="Find a movie or show — see where to watch and its trailer" autocomplete="off"><button class="btn primary nav">Search</button></form>
      <div class="tip">Each service opens in its own window — close it to come back here. In the JD apps it opens the service’s app (Fire TV) or inside JD; sign in once per device and it remembers you.</div>${tiles}
      ${await myListRow()}${rows}`;
    $$('[data-sv]').forEach((b) => b.onclick = () => openService(b.dataset.sv));
    $('#wsF').onsubmit = (e) => { e.preventDefault(); const q = $('#wsQ').value.trim(); if (q) location.hash = '#/watch/search/' + encodeURIComponent(q); };
    wire();
    $('.svtile')?.focus({ preventScroll: true });
  }
  const wres = (x) => `<div class="wres">
        <a class="wres-p nav" href="#/title/${x.type}/${x.id}">${x.poster ? `<img loading="lazy" src="${esc(x.poster)}" alt="">` : ''}</a>
        <div class="wres-i"><a class="nav" href="#/title/${x.type}/${x.id}"><b>${esc(x.title)}</b></a><span class="tip">${[x.type === 'tv' ? 'TV show' : 'Movie', x.year, x.rating ? '★ ' + x.rating.toFixed(1) : ''].filter(Boolean).join(' · ')}</span>
          <div class="wres-w">${x.local ? '<span class="wtag mine">In your library</span>' : ''}${(x.where || []).slice(0, 6).map((w) => `<button class="wtag nav${w.mine ? ' mine' : ''}" ${w.service ? `data-sv="${w.service}" data-t="${esc(x.title)}"` : 'disabled'}>${w.logo ? `<img src="${esc(w.logo)}" alt="">` : ''}${esc(w.name)}<small>${esc(w.label)}</small></button>`).join('') || (x.where ? '<span class="tip">Not streaming in your area right now</span>' : '')}</div>
          <div class="actions">${x.trailer ? `<button class="btn small primary nav" data-tr="${esc(x.trailer)}">▶ Trailer</button>` : ''}<a class="btn small nav" href="#/title/${x.type}/${x.id}">Details</a></div></div></div>`;
  const wireWres = () => { $$('[data-tr]').forEach((b) => b.onclick = () => trailer(b.dataset.tr)); $$('.wres [data-sv]').forEach((b) => b.onclick = () => openService(b.dataset.sv, b.dataset.t)); };
  async function watchSearch(q) {
    setCrumbs([['Streaming', '#/watch'], [`“${q}”`, '']]); setGlow(null);
    view.innerHTML = '<div class="empty-state"><p>Searching…</p></div>';
    const r = await api(`/api/watch/search?q=${encodeURIComponent(q)}`);
    const list = r.streaming || [];

    view.innerHTML = `<div class="listhead"><h1>“${esc(q)}”</h1></div>
      <form class="wsearch" id="wsF"><input class="inp nav" id="wsQ" value="${esc(q)}" autocomplete="off"><button class="btn primary nav">Search</button></form>
      ${!r.tmdb ? `<div class="panel"><h3>Turn on streaming search</h3><div class="tip">Finding shows, where they stream and trailers uses a free TMDB key.</div>${isAdmin() ? '<a class="btn small nav" href="#/settings/videos" style="margin-top:10px">Add TMDB key</a>' : ''}</div>`
        : list.length ? `<div class="wresults">${list.map(wres).join('')}</div>` : '<div class="empty-state"><h2>Nothing found</h2><p>Try a shorter name.</p></div>'}`;
    $$('[data-tr]').forEach((b) => b.onclick = () => trailer(b.dataset.tr));
    $$('[data-sv]').forEach((b) => b.onclick = () => openService(b.dataset.sv, b.dataset.t));
    $('#wsF').onsubmit = (e) => { e.preventDefault(); const v = $('#wsQ').value.trim(); if (v) location.hash = '#/watch/search/' + encodeURIComponent(v); };
    wire();
    ($('[data-tr]') || $('.wres-p'))?.focus({ preventScroll: true });
  }
  async function servicesPage() {
    setCrumbs([['Streaming', '#/watch'], ['My services', '']]);
    const sv = await services();
    const on = new Set(sv.enabled);
    view.innerHTML = `<div class="listhead"><h1>Which services do you have?</h1></div><div class="tip">They show as tiles on the Streaming page and first in “where to watch”.${isAdmin() ? '' : ' Ask the admin to change these.'}</div>
      <div class="svtiles pick">${sv.all.map((s) => `<button class="svtile nav${on.has(s.id) ? ' on' : ''}" data-sv="${s.id}" style="--c:${s.color}" ${isAdmin() ? '' : 'disabled'}><img class="svlogo" src="/api/watch/logo/${s.id}" alt="" loading="lazy" onerror="this.remove()"><b>${esc(s.name)}</b><span>${on.has(s.id) ? '✓ Have it' : 'Add'}</span></button>`).join('')}</div>`;
    $$('[data-sv]').forEach((b) => b.onclick = async () => {
      on.has(b.dataset.sv) ? on.delete(b.dataset.sv) : on.add(b.dataset.sv);
      await api('/api/watch/services', { method: 'PUT', body: JSON.stringify({ enabled: sv.all.map((s) => s.id).filter((id) => on.has(id)) }) });
      SV = null; servicesPage();
    });
  }
  async function watchlistPage() {
    setCrumbs([['Streaming', '#/watch'], ['Watchlist', '']]);
    const wl = await api('/api/watch/watchlist');
    view.innerHTML = `<div class="listhead"><h1>Watchlist</h1><span class="pill">${wl.length}</span></div>${wl.length ? `<div class="pgrid">${wl.map((x) => poster(x)).join('')}</div>` : '<div class="empty-state"><h2>Nothing saved yet</h2><p>Open any movie or show from Streaming or search and choose “Add to watchlist”.</p></div>'}`;
    wire();
  }
  async function titlePage(type, id) {
    const t = await api(`/api/watch/title/${type}/${id}`);
    backdrop(t.backdrop || '');
    setCrumbs([['Streaming', '#/watch'], [t.title, '']]);
    const mine = t.where.filter((w) => w.mine), others = t.where.filter((w) => !w.mine);
    const wbtn = (w) => `<button class="wherebtn nav${w.mine ? ' mine' : ''}" ${w.service ? `data-sv="${w.service}"` : 'disabled'}>${w.logo ? `<img src="${esc(w.logo)}" alt="">` : ''}<span><b>${esc(w.name)}</b><small>${esc(w.label)}</small></span></button>`;
    view.innerHTML = `<section class="detail">
      <div class="dposter">${t.poster ? `<img src="${esc(t.poster)}" alt="">` : ''}</div>
      <div class="dinfo">${t.tagline ? `<div class="kicker">${esc(t.tagline)}</div>` : ''}<h1>${esc(t.title)}</h1>
        <div class="facts">${[t.year, type === 'tv' ? (t.seasons ? plural(t.seasons, 'season') : 'TV') : t.runtime ? fmtDur(t.runtime * 60) : '', ...t.genres.slice(0, 3), t.rating ? '★ ' + t.rating.toFixed(1) : ''].filter(Boolean).map((f) => `<span>${esc(f)}</span>`).join('')}</div>
        ${t.next ? `<div class="kicker">Next episode: S${t.next.s}·E${t.next.e} on ${new Date(t.next.date + 'T12:00').toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}</div>` : t.date && t.date > new Date().toISOString().slice(0, 10) ? `<div class="kicker">Coming ${new Date(t.date + 'T12:00').toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' })}</div>` : ''}
        <div class="actions">${t.local ? `<button class="btn primary nav" id="tLocal">▶ Play from your library</button>` : ''}${t.trailer ? '<button class="btn nav" id="tTr">Trailer</button>' : ''}<button class="btn nav" id="tWl">${t.watchlist ? '✓ On your watchlist' : '＋ Watchlist'}</button></div>
        <p class="overview">${esc(t.overview || '')}</p>
        <h3>Where to watch</h3>${t.where.length ? `<div class="where">${mine.map(wbtn).join('')}${others.map(wbtn).join('')}</div><div class="tip">Data from JustWatch via TMDB.</div>` : '<div class="tip">Not streaming anywhere in your country right now.</div>'}
        ${t.cast.length ? `<div class="cast">${t.cast.slice(0, 8).map((c) => `<span><b>${esc(c.name)}</b>${esc(c.role || '')}</span>`).join('')}</div>` : ''}
      </div></section>`;
    $$('[data-sv]').forEach((b) => b.onclick = () => openService(b.dataset.sv, t.title));
    if ($('#tTr')) $('#tTr').onclick = () => trailer(t.trailer);
    if ($('#tLocal')) $('#tLocal').onclick = () => (t.local.type === 'item' ? M.play(t.local.id) : (location.hash = `#/show/${t.local.id}`));
    $('#tWl').onclick = async () => { await api('/api/watch/watchlist', { method: 'POST', body: JSON.stringify({ type, id, title: t.title, poster: t.poster, year: t.year }) }); titlePage(type, id); };
    ($('#tLocal') || $('.wherebtn.mine') || $('#tWl')).focus({ preventScroll: true });
  }

  // ================= ROUTES =================
  M.route = async function (h) {
    M.railTab = null;
    const r = await routeInner(h);
    if (r !== false) putRail(h);
    return r;
  };
  async function routeInner(h) {
    let m;
    if (h === '#/videos' || h === '#/videos/') return videosHome();
    if (h === '#/videos/home') {
      const libs = (await api('/api/media/libraries')).filter((l) => l.kind === 'home');
      M.railTab = 'home';
      if (libs.length === 1) return libraryPage({ lib: libs[0].id, dir: localStorage.getItem('jd.vview.' + libs[0].id) === 'folders' ? '' : undefined });
      if (!libs.length) { setCrumbs([['Home videos', '']]); backdrop(''); view.innerHTML = `<div class="empty-state"><h2>No home videos yet</h2><p>Add a Home videos library and point it at your family video folders — they’re sorted by date, with folders and memories.</p>${isAdmin() ? '<a class="btn primary nav" href="#/settings/videos">Add home videos</a>' : ''}</div>`; return; }
      return libraryPage({ kind: 'home' });
    }
    if (h === '#/mylist') return myListPage();
    if ((m = h.match(/^#\/videos\/(movies|tv)$/))) return libraryPage({ kind: m[1] });
    if ((m = h.match(/^#\/videos\/lib\/(\d+)\/f\/(.*)$/))) return libraryPage({ lib: m[1], dir: decodeURIComponent(m[2] || '') });
    if ((m = h.match(/^#\/videos\/lib\/(\d+)/))) return libraryPage({ lib: m[1] });
    if ((m = h.match(/^#\/videos\/tag\/(.+)/))) return libraryPage({ tag: decodeURIComponent(m[1]) });
    if ((m = h.match(/^#\/videos\/genre\/(.+)/))) return libraryPage({ genre: decodeURIComponent(m[1]) });
    if (h.startsWith('#/videos/party')) return M.party ? M.party.page() : false;
    if ((m = h.match(/^#\/movie\/(\d+)/))) return itemPage(m[1]);
    if ((m = h.match(/^#\/show\/(\d+)(?:\/(\d+))?/))) return showPage(m[1], m[2]);
    if (h === '#/watch' || h === '#/watch/') return watchHome();
    if (h.startsWith('#/watch/services')) return servicesPage();
    if ((m = h.match(/^#\/watch\/search\/(.+)/))) return watchSearch(decodeURIComponent(m[1]));
    if (h.startsWith('#/watch/list')) return watchlistPage();
    if ((m = h.match(/^#\/title\/(movie|tv)\/(\d+)/))) return titlePage(m[1], m[2]);
    if ((m = h.match(/^#\/together\/(\w+)/))) return M.party ? M.party.join(m[1]) : false;
    if (h.startsWith('#/tv') && M.tv) return M.tv.route(h);
    if (h.startsWith('#/photos') && M.photos) return M.photos.route(h);
    return false;
  }
  M.leave = () => { if (M.player && !M.switching) { M.switching = true; closePlayer(true); M.switching = false; } clearInterval(M.heroT); M.tv?.leave?.(); M.photos?.leave?.(); };
})();
