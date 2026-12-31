let JD_THEMES = [];
// JD Media Server — front end (no build step)
(function () {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const view = $('#view');
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const icon = (d, cls = 'i') => `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
  const I = {
    play: 'M8 5v14l11-7z', back: 'M15 18l-6-6 6-6', star: 'M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z',
    resume: 'M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5', grid: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z', flow: 'M2 7l5 2v6l-5 2zM22 7l-5 2v6l5 2zM8 5h8v14H8z',
    pad: 'M6 11h4M8 9v4M15 12h.01M18 10h.01M17.3 5H6.7a4 4 0 0 0-4 3.6L2 15a3 3 0 0 0 5.5 1.7L9 15h6l1.5 1.7A3 3 0 0 0 22 15l-.7-6.4A4 4 0 0 0 17.3 5z',
    folder: 'M3 6h6l2 2h10v11H3z', refresh: 'M21 12a9 9 0 1 1-3-6.7L21 8M21 3v5h-5', trash: 'M4 7h16M10 11v6M14 11v6M5 7l1 13h12l1-13M9 7V4h6v3', upload: 'M12 16V4M6 10l6-6 6 6M4 20h16',
    users: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8',
    globe: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zM2 12h20M12 2a15 15 0 0 1 0 20M12 2a15 15 0 0 0 0 20', edit: 'M4 20h4L19 9l-4-4L4 16zM14 6l4 4', link: 'M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1',
    copy: 'M9 9h11v11H9zM5 15H4V4h11v1'
  };

  const api = async (url, opts = {}) => {
    const r = await fetch(url, { ...opts, headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) } });
    if (r.status === 401) { location.href = '/login?next=' + encodeURIComponent(location.pathname + location.hash); throw new Error('login'); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || r.statusText);
    return j;
  };
  const toast = (msg, ms = 3500) => {
    const t = document.createElement('div'); t.className = 'toast'; t.innerHTML = msg;
    $('#toasts').appendChild(t); setTimeout(() => t.remove(), ms); return t;
  };

  const S = { info: null, systems: [], byId: {}, mode: localStorage.getItem('jd.mode') || 'grid', cache: {} };
  const isAdmin = () => S.info?.user?.role === 'admin';
  const fmtSize = (b) => b > 1e9 ? (b / 1e9).toFixed(1) + ' GB' : b > 1e6 ? (b / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1e3)) + ' KB';
  const ago = (t) => { if (!t) return ''; const m = (Date.now() - t) / 6e4; return m < 60 ? `${Math.max(1, Math.round(m))} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`; };
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const artUrl = (g, kind = 'box') => `/api/arcade/games/${g.id}/art${kind === 'box' ? '' : '?kind=' + kind}`;

  // ---------- living background ----------
  let bdIdx = 0, bdUrl = '';
  function backdrop(url) {
    if (url === bdUrl) return;
    bdUrl = url;
    const layers = $$('#backdrop i');
    const next = layers[(bdIdx + 1) % 2], cur = layers[bdIdx % 2];
    if (!url) { cur.classList.remove('on'); next.classList.remove('on'); return; }
    const img = new Image();
    img.onload = () => { if (bdUrl !== url) return; next.style.backgroundImage = `url("${url}")`; next.classList.add('on'); cur.classList.remove('on'); bdIdx++; };
    img.src = url;
  }
  let bdT;
  const backdropSoon = (url) => { clearTimeout(bdT); bdT = setTimeout(() => backdrop(url), 180); };
  const setGlow = (c) => document.body.style.setProperty('--sysglow', c ? c + '40' : '');

  // Household default from Settings; any screen can pick its own (kept on that device)
  const THEMES = [
    ['system', 'Today · Follow system', 'Lab Dark or Light, matching the device', ['#07090F', '#F4F6FA', '#4FD1C5']],
    ['dark', 'Today · Lab Dark', 'Glass, depth and big art — the default', ['#07090F', '#4FD1C5', '#7C3AED']],
    ['light', 'Today · Lab Light', 'Bright and clean', ['#F4F6FA', '#0E9F8F', '#0F1420']],
    ['y2010', '2010s · Flat', 'Tiles, sharp corners, bold blue — PS4 / Metro era', ['#101826', '#00A8E8', '#F2F5F9']],
    ['y2000', '2000s · Glossy', 'Aqua gel buttons and sky gradients — Xbox 360 era', ['#7CC7FF', '#5DBB1F', '#FFFFFF']],
    ['y90', '’90s · Saturday Morning', 'Bold colors, chunky outlines, cartoon-block fun', ['#FFE066', '#FF0099', '#00D4C8']],
    ['y80', '’80s · Neon Arcade', 'Synthwave grid, pixel font and CRT scanlines', ['#0B0420', '#FF2E97', '#00F0FF']],
    ['glass', 'Glass Breeze', 'Light, frosted glass — clean and effortless', ['#EAF2FB', '#2F80ED', '#FFFFFF']],
    ['cinema', 'Cinematic Dark', 'Deep black, blue light, the art takes over', ['#03050A', '#2E8BFF', '#0B1426']],
    ['neon', 'Neon Flow', 'Purple and blue glow, round glowing icons', ['#0C0624', '#9B5CFF', '#3DA9FF']],
    ['minimal', 'Ultra Minimal', 'Quiet and simple — nothing but your media', ['#0B0B0C', '#E5E5E5', '#5A5A5F']],
    ['wall', 'Dynamic Wall', 'Big colorful section tiles on Home', ['#070B1A', '#3D7BFF', '#FF6B3D']],
    ['aqua', 'Aqua Glow', 'Ocean blues and glass panels', ['#031A26', '#22D3EE', '#0EA5E9']],
    ['sunset', 'Sunset', 'Warm orange and gold on dark glass', ['#140B07', '#FF8A3D', '#FFC857']],
    ['plex', 'Modern Classic', 'Familiar dark grey with a gold accent', ['#1F1F1F', '#E5A00D', '#2B2B2B']],
    ['flow3d', '3D Cover Flow', 'Floating posters and a dock at the bottom', ['#060A1C', '#5AA9FF', '#1B2B5A']],
    ['immersive', 'Immersive Focus', 'Full-screen artwork, the menu fades away', ['#050505', '#6C8CFF', '#B8C4FF']]
  ];
  JD_THEMES = THEMES;
  function applyTheme(t) { document.documentElement.dataset.theme = localStorage.getItem('jd.theme') || t || 'system'; }
  async function loadCore() {
    S.info = await api('/api/core/info');
    applyTheme(S.info.settings.theme);
    const u = S.info.user;
    $('#meName').textContent = u.name;
    $('#meDot').textContent = u.name[0].toUpperCase();
    $('#meDot').style.background = u.color || 'var(--accent)';
    if (u.must_change) setTimeout(() => passwordModal(true), 400);
    await loadSystems();
  }
  async function loadSystems() {
    S.systems = await api('/api/arcade/systems');
    S.byId = Object.fromEntries(S.systems.map((s) => [s.id, s]));
  }
  const setCrumbs = (parts) => { $('#crumbs').innerHTML = parts.map((p) => `<span>›</span>${p[1] ? `<a class="nav" href="${p[1]}">${esc(p[0])}</a>` : `<b>${esc(p[0])}</b>`}`).join(' '); };

  // ---------- a game box on a shelf ----------
  function boxHtml(g, opts = {}) {
    const s = S.byId[g.system] || {};
    const badge = opts.badge ? `<span class="badge">${esc(opts.badge)}</span>` : g.players >= 2 ? `<span class="badge">${g.players}P</span>` : '';
    return `<button class="box nav" data-id="${g.id}" style="--c:${s.color}" aria-label="${esc(g.title)}">
      <div class="art"><img loading="lazy" decoding="async" src="${opts.snap ? artUrl(g, 'snap') + '&small=1' : artUrl(g) + '?small=1'}" alt="" onerror="this.onerror=null;this.src='${artUrl(g)}'"></div>
      ${g.favorite ? '<span class="fav">★</span>' : ''}${badge}${g.pending && !g.art.box ? '<span class="finding">Finding art…</span>' : ''}<span class="lbl">${esc(g.title)}</span></button>`;
  }
  function wireBoxes(root, list, onPick) {
    const byId = Object.fromEntries(list.map((g) => [g.id, g]));
    $$('.box[data-id]', root).forEach((b) => {
      const g = byId[b.dataset.id];
      if (!g) return;
      b.addEventListener('focus', () => { backdropSoon(g.art.snap ? artUrl(g, 'snap') : g.art.box ? artUrl(g) : ''); setGlow(S.byId[g.system]?.color); });
      b.addEventListener('mouseenter', () => { backdropSoon(g.art.snap ? artUrl(g, 'snap') : g.art.box ? artUrl(g) : ''); });
      b.addEventListener('click', () => (onPick ? onPick(g, b) : (location.hash = `#/game/${g.id}`)));
    });
  }
  function shelf(title, list, more, opts = {}) {
    if (!list.length) return '';
    const max = opts.max || 30;
    return `<section class="shelf"><div class="shelf-h"><h2>${esc(title)}</h2><span class="pill">${list.length >= max && opts.total ? opts.total : list.length}</span>${more ? `<a class="nav" href="${more}">See all ›</a>` : ''}</div>
      <div class="shelf-wrap"><div class="shelf-row">${list.slice(0, max).map((g) => boxHtml(g, opts)).join('')}${more && list.length >= max ? `<a class="box more nav" href="${more}"><div class="art">See all</div></a>` : ''}</div></div></section>`;
  }

  // ================= HOME (XBMC-style blade menu) =================
  const MENU = [
    { id: 'arcade', label: 'Arcade', sub: [['Game store', '#/arcade'], ['Play online', '#/online'], ['Categories', '#/categories'], ['Systems', '#/systems'], ['Favorites', '#/list/fav'], ['Multiplayer', '#/players/2'], ['Join a friend', '#/online/join']] },
    { id: 'media', label: 'Media', sub: [['Movies & TV', '#/videos'], ['Live TV', '#/tv'], ['Recordings', '#/tv/recordings'], ['Streaming', '#/watch'], ['Home videos', '#/videos/home'], ['My list', '#/mylist'], ['Watch together', '#/videos/party']] },
    { id: 'photos', label: 'Photos', sub: [['Timeline', '#/photos'], ['Memories', '#/photos/memories'], ['Albums', '#/photos/albums'], ['Folders', '#/photos/folders'], ['Favorites', '#/photos/fav']] },
    { id: 'music', label: 'Music', sub: [['Radio', '#/music/radio'], ['Spotify', '#/music/spotify'], ['Apple Music', '#/music/apple'], ['YouTube Music', '#/music/youtube'], ['More services', '#/music/services']] },
    { id: 'settings', label: 'Settings', sub: [['General', '#/settings/general'], ['Games', '#/settings/games'], ['Videos', '#/settings/videos'], ['Live TV', '#/settings/livetv'], ['Photos', '#/settings/photos'], ['Users', '#/settings/users']] }
  ];
  // ================= THE 3D LOOK (optional, per screen; see stage3d.js) =================
  const D3 = {
    live: null,
    pref: () => { try { return localStorage.getItem('jd.3d') || 'off'; } catch { return 'off'; } },       // off | on | lite | slow (switched itself off)
    on: () => ['on', 'lite'].includes(D3.pref()),
    // videos and folders have a switch of their own
    vpref: () => { try { return localStorage.getItem('jd.3dv') || 'off'; } catch { return 'off'; } },
    videos: () => ['on', 'lite'].includes(D3.vpref()) && !D3.skip,
    lite: (v) => (v ? D3.vpref() : D3.pref()) === 'lite' || /Android|iPhone|iPad|AFT[A-Z]|JDTV|Tizen|Web0S/.test(navigator.userAgent) || (navigator.hardwareConcurrency || 8) <= 4,
    leave() { D3.live?.dispose(); D3.live = null; },
    html: (items, cls = '', top = '') => `<section class="stage3d ${cls}" aria-label="3D view">${top}<canvas aria-hidden="true"></canvas><div class="st-info"><small></small><h1></h1></div><nav class="st-dock">${items.map((x) => `<a class="nav" href="${x.href}">${esc(x.name)}</a>`).join('')}</nav></section>`,
    async start(items, opts) {
      const box = $('.stage3d'); if (!box) return;
      const off = (why) => { D3.live = null; if (why !== 'lost') try { localStorage.setItem(opts.kind === 'media' ? 'jd.3dv' : 'jd.3d', 'slow'); } catch {} toast(why === 'lost' ? 'The 3D picture stopped, so this page shows the normal look' : '3D is too much for this device, so JD went back to the normal look. You can change it in Settings → General', 8000); D3.skip = why === 'lost'; route(); };
      try {
        const m = await import('/js/stage3d.js?v=' + S.info.build); if (!box.isConnected) return;
        await Promise.race([document.fonts?.load('700 40px Sora'), new Promise((r) => setTimeout(r, 600))]).catch(() => {}); if (!box.isConnected) return;
        D3.leave(); D3.live = m.stage(box, { items, lite: D3.lite(opts.kind === 'media'), onSlow: off, ...opts }); if (!D3.live) off();
      } catch (e) { console.warn('3D', e); if (box.isConnected) off(); }
    }
  };
  window.JD3D = D3;
  let homeSel = Number(sessionStorage.getItem('jd.home') || 0);
  async function home() { const _h = location.hash;
    if (D3.on() || (window.JDSpine && window.JDSpine.mode() === 'spine')) return heroHome();
    setCrumbs([]); setGlow(null);
    const recent = await api('/api/arcade/games?recent=1&limit=16').catch(() => []);
    const added = await api('/api/arcade/games?sort=added&limit=16').catch(() => []);
    const row = recent.length ? recent : added;
    const pickBg = row.find((g) => g.art.snap) || row.find((g) => g.art.box);
    backdrop(pickBg ? artUrl(pickBg, pickBg.art.snap ? 'snap' : 'box') : '');
    const now = new Date();
    if (location.hash !== _h) return; view.innerHTML = `<div class="home">
      <div class="clock"><span>${now.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}</span><b id="clk">${now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</b></div>
      <div class="blade">
        <div class="menu" role="menubar">${MENU.map((m, i) => `<button class="mi nav${i === homeSel ? ' on' : ''}${m.soon ? ' soon' : ''}" data-i="${i}" role="menuitem">${m.label}<small>${m.soon ? 'COMING SOON' : m.id === 'arcade' ? `${S.systems.reduce((n, s) => n + s.games, 0).toLocaleString()} GAMES` : ({ media: 'MOVIES · LIVE TV · STREAMING · HOME VIDEOS', photos: 'TIMELINE · MEMORIES', music: 'RADIO · SPOTIFY · APPLE MUSIC · YOUTUBE' })[m.id] || 'JD HOME'}</small></button>`).join('')}</div>
        <div class="msub" id="msub"></div>
        <div class="sub" id="sub"></div>
      </div>
      <div><div id="homeRow" class="homesec"></div>
        <div class="hint"><span><kbd>◀ ▶ ▲ ▼</kbd>Move</span><span><kbd>A</kbd>Select</span><span><kbd>B</kbd>Back</span><span><kbd>SELECT+START</kbd>Home</span><span><kbd>Y</kbd>Favorite</span><span><kbd>LB RB</kbd>Switch system</span></div>
        <div class="foot">${esc(S.info.name)} ${esc(S.info.version)} · build ${esc(S.info.build)}</div></div>
    </div>`;
    // the row under the menu follows the selection: games for Arcade, videos for Media, pictures for Photos
    const arcadeRow = () => row.length ? `<div class="section-h" style="margin-top:0"><h2>${recent.length ? 'Continue playing' : 'Recently added'}</h2></div><div class="shelf-wrap"><div class="shelf-row">${row.map((g) => boxHtml(g, { badge: g.hasSave ? 'RESUME' : '' })).join('')}</div></div>` : '';
    const rowCache = {};
    let rowFor = null;
    async function sectionRow(id) {
      if (id === 'arcade') return { html: arcadeRow(), bg: pickBg ? artUrl(pickBg, pickBg.art.snap ? 'snap' : 'box') : '', arcade: true };
      if (id === 'media' && window.JDMedia?.cards) {
        const C = window.JDMedia.cards;
        const h = await api('/api/media/home').catch(() => null);
        const ml = await api('/api/media/mylist').catch(() => null);
        if (!h) return { html: '' };
        let title = 'Continue watching', list = [...h.continue, ...h.nextUp];
        if (!list.length && ml && ml.items.length) { title = '★ My list'; list = ml.items; }
        if (!list.length) { const r0 = h.rows.find((r) => r.items.length); if (r0) { title = r0.title; list = r0.items; } }
        if (!list.length) return { html: '' };
        const wideish = list.every((x) => x.kind === 'video' || x.kind === 'episode');
        return { html: `<div class="section-h" style="margin-top:0"><h2>${esc(title)}</h2></div><div class="mscroll">${list.slice(0, 16).map((x) => (wideish ? C.wide(x, { play: true }) : C.poster(x))).join('')}</div>`, bg: list.find((x) => x.backdrop)?.backdrop || list[0].thumb || '', media: true };
      }
      if (id === 'photos') {
        const ph = await homePhotos(24);
        if (!ph.length) return { html: '' };
        return { html: `<div class="section-h" style="margin-top:0"><h2>Recent photos</h2></div><div class="mscroll homephotos">${ph.map((p) => `<a class="hph nav" href="#/photos"><img loading="lazy" src="${p.thumb}" alt=""></a>`).join('')}</div>`, bg: ph[0].view };
      }
      return { html: '' };
    }
    async function showRow(i) {
      const id = MENU[i].id;
      if (rowFor === id) return;
      rowFor = id;
      const r = rowCache[id] || (rowCache[id] = await sectionRow(id));
      if (rowFor !== id) return;
      const box = $('#homeRow'); if (!box) return;
      box.innerHTML = r.html;
      box.classList.remove('fadein'); void box.offsetWidth; box.classList.add('fadein');
      backdrop(r.bg || '');
      if (r.arcade) wireBoxes(box, row, (g) => (g.hasSave && g.playable ? launch(g, true) : (location.hash = `#/game/${g.id}`)));
      if (r.media) window.JDMedia.cards.wire(box);
    }
    const showSub = (i) => {
      homeSel = i; sessionStorage.setItem('jd.home', i);
      showRow(i);
      $$('.mi').forEach((b) => b.classList.toggle('on', Number(b.dataset.i) === i));
      const mb = $(`.mi[data-i="${i}"]`), ms = $('#msub');
      if (ms && mb) { ms.textContent = mb.querySelector('small')?.textContent || ''; ms.style.paddingLeft = Math.max(0, mb.offsetLeft - mb.parentElement.scrollLeft) + 'px'; }
      const m = MENU[i];
      $('#sub').innerHTML = m.soon ? `<span class="tip" style="align-self:center">Coming in a later build.</span>` : m.sub.filter((x) => x[1].indexOf('/settings/users') < 0 || isAdmin()).map(([n, h]) => `<a class="chip nav" href="${h}">${n}</a>`).join('');
    };
    $$('.mi').forEach((b) => {
      const i = Number(b.dataset.i);
      b.addEventListener('focus', () => showSub(i));
      b.addEventListener('mouseenter', () => showSub(i));
      b.addEventListener('click', () => { const m = MENU[i]; if (!m.soon) location.hash = m.sub[0][1]; });
    });
    showSub(homeSel);
    clearInterval(home.t); home.t = setInterval(() => { const c = $('#clk'); if (c) c.textContent = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); else clearInterval(home.t); }, 15000);
    $$('.mi')[homeSel]?.focus({ preventScroll: true });
  }

  // ================= HOME (side spine): featured hero + rows; the artwork gets the screen =================
  // pictures for the Home screen: JD's own photos, or Immich when that's where they are
  async function homePhotos(n) {
    const t = await api(`/api/photos/timeline?limit=${n}`).catch(() => null);
    if (t?.photos?.length) return t.photos.map((p) => ({ thumb: `/api/photos/${p.id}/thumb`, view: `/api/photos/${p.id}/view` }));
    if (!(await api('/api/immich/status').catch(() => ({}))).enabled) return [];
    const im = await api(`/api/immich/timeline?limit=${n}`).catch(() => null);
    return (im?.assets || []).map((p) => ({ thumb: `/api/immich/img/${p.id}`, view: `/api/immich/img/${p.id}?size=preview` }));
  }
  async function heroHome() { const _h = location.hash;
    setCrumbs([]); setGlow(null);
    const C = window.JDMedia && window.JDMedia.cards;
    const [mh, ml, recent, cats, photos] = await Promise.all([
      api('/api/media/home').catch(() => null), api('/api/media/mylist').catch(() => null),
      api('/api/arcade/games?recent=1&limit=20').catch(() => []), api('/api/media/genres').catch(() => []),
      homePhotos(20)
    ]);
    // featured: movies/shows with big art first, then home videos, then games
    let feat = (mh?.hero || []).filter((x) => x.backdrop).map((x) => ({ title: x.title, img: x.backdrop, facts: [x.year, x.genres].filter(Boolean).join(' · '), text: x.overview, play: () => window.JDMedia.play(x.id), more: `#/movie/${x.id}`, kicker: 'Featured' }));
    if (!feat.length && mh) {
      const vids = (mh.rows.flatMap((r) => r.items)).filter((x) => x.thumb).slice(0, 5);
      feat = vids.map((x) => ({ title: x.title, img: x.thumb, facts: x.taken ? new Date(x.taken).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }) : '', text: '', play: () => window.JDMedia.play(x.id), more: `#/movie/${x.id}`, kicker: 'From your videos' }));
    }
    if (!feat.length) feat = recent.filter((g) => g.art.snap || g.art.box).slice(0, 5).map((g) => ({ title: g.title, img: artUrl(g, g.art.snap ? 'snap' : 'box'), facts: [S.byId[g.system]?.name, g.year].filter(Boolean).join(' · '), text: g.description || '', play: () => launch(g, !!g.hasSave), more: `#/game/${g.id}`, kicker: 'Jump back in' }));
    const heroHtml = (f) => `<div class="hh-in"><span class="hh-k">★ ${esc(f.kicker)}</span><h1>${esc(f.title)}</h1>${f.facts ? `<div class="hh-f">${esc(f.facts)}</div>` : ''}${f.text ? `<p>${esc(String(f.text).slice(0, 220))}</p>` : ''}
      <div class="actions"><button class="btn primary nav" id="hhPlay">▶ Play</button><a class="btn nav" href="${f.more}">ⓘ More info</a></div></div>`;
    const cont = mh ? [...mh.continue, ...mh.nextUp] : [];
    const row = (t, html, more) => html ? `<section class="mrow"><div class="shelf-h"><h2>${t}</h2>${more ? `<a class="nav" href="${more}">See all ›</a>` : ''}</div><div class="mscroll">${html}</div></section>` : '';
    const catTiles = cats.slice(0, 12).map((c, i) => `<a class="cattile nav${c.art ? ' art' : ''}" href="#/videos/genre/${encodeURIComponent(c.name)}" style="--h:${(i * 47) % 360}${c.art ? `;--art:url('${c.art}')` : ''}"><b>${esc(c.name)}</b><small>${c.count}</small></a>`).join('');
    const d3 = D3.on() && !D3.skip; D3.skip = false; let d3items = [];
    if (d3) {
      const COL = { live: '#ef4444', stream: '#8b5cf6', mylist: '#f59e0b', photos: '#22c55e', music: '#ec4899', arcade: '#3b82f6', settings: '#64748b' }, LIB = ['#06b6d4', '#f97316', '#a855f7', '#14b8a6', '#eab308'];
      const pic = (x) => x && (x.backdrop || x.thumb || x.poster) || '';
      const art = (s) => s.lib ? pic(((mh?.rows || []).find((r) => r.library === s.lib.id)?.items || []).find(pic)) : s.id === 'photos' ? (photos[0]?.view || '') : s.id === 'mylist' ? pic((ml?.items || []).find(pic))
        : s.id === 'arcade' ? (recent.find((g) => g.art.snap) ? artUrl(recent.find((g) => g.art.snap), 'snap') : '') : '';
      const SUB = { live: 'Guide, favorites and recordings', stream: 'Find it on your services', mylist: 'What you saved for later', photos: 'Timeline, albums and memories', music: 'Radio and your music services', arcade: `${S.systems.reduce((n, s) => n + s.games, 0).toLocaleString()} games`, settings: 'Make JD yours' };
      d3items = (await window.JDSpine.sections()).filter((s) => s.id !== 'home').map((s, i) => ({ id: s.id, name: s.label, href: s.href, icon: s.svg, img: art(s), color: COL[s.id] || LIB[i % LIB.length], sub: s.lib ? `${(s.lib.count || 0).toLocaleString()} ${s.lib.kind === 'tv' ? 'shows' : 'videos'}` : SUB[s.id] || '' }));
    }
    const theme = d3 ? '' : document.documentElement.dataset.theme;
    // Dynamic Wall: a big tile for every section, each showing art from inside it
    let wall = '';
    if (theme === 'wall') {
      const libs = await api('/api/media/libraries').catch(() => []);
      const firstArt = (libId) => { const r = (mh?.rows || []).find((x) => x.library === libId); const x = r && r.items.find((y) => y.backdrop || y.thumb || y.poster); return x ? (x.backdrop || x.thumb || x.poster) : ''; };
      const tiles = [
        ...libs.filter((l) => l.kind !== 'photos').map((l) => [l.name, `#/videos/lib/${l.id}`, firstArt(l.id), `${l.count} ${l.kind === 'tv' ? 'shows' : 'videos'}`]),
        ['Live TV', '#/tv', '', 'Guide'], ['Streaming', '#/watch', '', 'Your services'],
        ...(photos.length ? [['Photos', '#/photos', photos[0].view, 'Timeline']] : []),
        ...(recent.length ? [['Arcade', '#/arcade', artUrl(recent[0], recent[0].art.snap ? 'snap' : 'box'), 'Games']] : [])
      ];
      wall = `<div class="secwall">${tiles.map(([n, h, img, sub], i) => `<a class="nav" href="${h}" style="--h:${(i * 53) % 360}${img ? `;--art:url('${img}')` : ''}"><small>${esc(sub)}</small>${esc(n)}</a>`).join('')}</div>`;
    }
    // 3D Cover Flow: the featured titles float as a poster flow instead of one big banner
    const flow = theme === 'flow3d' && feat.length > 1;
    const recentRows = (mh?.rows || []).filter((r) => r.items.length).map((r) => row(esc(r.title), r.items.map((x) => (r.kind === 'home' || r.kind === 'other' ? C.wide(x, { play: true }) : C.poster(x))).join(''), `#/videos/lib/${r.library}`)).join('');
    const ph = photos;
    if (location.hash !== _h) return; view.innerHTML = `${d3 ? D3.html(d3items, 'screens') : ''}${wall}${flow ? `<section class="pflow" id="pflow">${feat.map((f, k) => `<a class="nav${/thumb|snap/.test(f.img) ? ' wide' : ''}" href="${f.more}" data-k="${k}" style="background-image:url('${f.img}')"><b>${esc(f.title)}</b></a>`).join('')}</section>` : ''}${!d3 && !flow && feat.length ? `<section class="hhero" id="hhero" style="--img:url('${feat[0].img}')">${heroHtml(feat[0])}${feat.length > 1 ? `<div class="hh-dots">${feat.map((_, i) => `<i class="${i ? '' : 'on'}"></i>`).join('')}</div>` : ''}</section>` : ''}
      ${C && cont.length ? row('Continue watching', cont.map((x) => C.wide(x, { play: true })).join('')) : ''}
      ${recent.length ? row('Continue playing', recent.map((g) => boxHtml(g, { badge: g.hasSave ? 'RESUME' : '' })).join(''), '#/list/recent') : ''}
      ${catTiles ? row('Popular categories', catTiles) : ''}
      ${window.JDMedia?.myListRow ? await window.JDMedia.myListRow() : ''}
      ${C ? recentRows : ''}
      ${ph.length ? row('Recent photos', ph.map((p) => `<a class="hph nav" href="#/photos"><img loading="lazy" src="${p.thumb}" alt=""></a>`).join(''), '#/photos') : ''}
      ${!feat.length && !cont.length && !recent.length ? `<div class="empty-state"><h2>Welcome to JD Media Server</h2><p>Add your movies, TV, home videos, photos and games — they’ll fill this screen.</p>${isAdmin() ? '<a class="btn primary nav" href="#/settings/videos">Add videos</a> <a class="btn nav" href="#/settings/games">Add games</a>' : ''}</div>` : ''}`;
    backdrop(d3 ? '' : feat[0]?.img || '');
    if (C) C.wire(view);
    wireBoxes(view, recent, (g) => (g.hasSave && g.playable ? launch(g, true) : (location.hash = `#/game/${g.id}`)));
    if (d3) {
      clearInterval(heroHome.t);
      const was = sessionStorage.getItem('jd.3dhome'), k = Math.max(0, d3items.findIndex((x) => x.id === was));
      $$('.st-dock a')[k]?.focus({ preventScroll: true });
      return void D3.start(d3items, { start: k, onPick: (n) => sessionStorage.setItem('jd.3dhome', d3items[n].id) });
    }
    let i = 0;
    const show = (k) => { const el = $('#hhero'); if (!el) return; i = k; el.classList.add('swap'); setTimeout(() => { el.style.setProperty('--img', `url('${feat[i].img}')`); el.querySelector('.hh-in').outerHTML = heroHtml(feat[i]); $$('.hh-dots i', el).forEach((d, j) => d.classList.toggle('on', j === i)); el.classList.remove('swap'); $('#hhPlay').onclick = feat[i].play; backdrop(feat[i].img); }, 350); };
    if ($('#hhPlay')) $('#hhPlay').onclick = feat[0].play;
    clearInterval(heroHome.t);
    if (feat.length > 1) heroHome.t = setInterval(() => { const el = $('#hhero'); if (!el) return clearInterval(heroHome.t); if (el.matches(':hover') || el.contains(document.activeElement)) return; show((i + 1) % feat.length); }, 9000);
    if (flow) {
      let fi = Math.floor(feat.length / 2);
      const lay = () => $$('#pflow a').forEach((a, k) => { const d = k - fi, ad = Math.abs(d); a.style.transform = `translate(-50%,-50%) translateX(${d * 62}%) translateZ(${-ad * 140}px) rotateY(${-Math.sign(d) * Math.min(ad, 1) * 38}deg) scale(${d ? 0.82 : 1.08})`; a.style.zIndex = 100 - ad; a.style.filter = ad ? `brightness(${Math.max(0.35, 1 - ad * 0.22)})` : 'none'; a.style.opacity = ad > 4 ? 0 : 1; });
      $$('#pflow a').forEach((a) => { a.addEventListener('click', (e) => { const k = Number(a.dataset.k); if (k !== fi) { e.preventDefault(); fi = k; lay(); backdrop(feat[fi].img); } }); a.addEventListener('focus', () => { fi = Number(a.dataset.k); lay(); backdrop(feat[fi].img); }); });
      lay(); backdrop(feat[fi].img);
      $$('#pflow a')[fi]?.focus({ preventScroll: true });
      return;
    }
    ($('#hhPlay') || $('.mscroll .nav'))?.focus({ preventScroll: true });
  }

  // ================= GAME STORE (shelves) =================
  // ================= TV + PHONE: consoles → categories → games =================
  // Two steps instead of one endless wall: pick a console, then a category; its games show next to it.
  // Only the covers on screen exist on the page, so 5,000 games scroll like 50.
  const compact = () => document.documentElement.classList.contains('tv') || matchMedia('(max-width: 760px)').matches;
  async function storeCompact() { const _h = location.hash;
    setCrumbs([['Arcade', '']]); setGlow(null);
    await loadSystems();
    const list = S.systems.filter((s) => s.games).sort((a, b) => b.games - a.games);
    if (!list.length) return emptyArcade();
    const [recent, all] = await Promise.all([api('/api/arcade/games?recent=1&limit=12'), api('/api/arcade/browse')]);
    const kinds = all.cats.filter((c) => !['recent', 'all', 'Other', 'Extras', 'vertical'].includes(c.id));
    if (location.hash !== _h) return;
    view.innerHTML = `${shelf('Continue playing', recent, null)}
      <div class="section-h"><h2>Consoles</h2></div>
      <div class="ctiles">${list.map((s) => `<a class="ctile nav" href="#/system/${s.id}" style="--c:${s.color}"><span class="cph"><img loading="lazy" decoding="async" src="/api/arcade/systems/${s.id}/photo?small=1" alt="" onerror="this.remove()"></span><b>${esc(s.name)}</b><small>${plural(s.games, 'game')}</small></a>`).join('')}</div>
      <div class="section-h"><h2>All consoles by category</h2></div>
      <div class="ctiles kinds">${kinds.map((c) => `<a class="ctile nav" href="${c.id === 'fav' ? '#/list/fav' : /^p\d$/.test(c.id) ? '#/players/' + c.id[1] : '#/cat/' + encodeURIComponent(c.id)}" style="--c:${CAT_COLORS[c.id] || '#4FD1C5'}"><b>${esc(c.name)}</b><small>${plural(c.n, 'game')}</small></a>`).join('')}</div>
      <div class="section-h"><h2>Play with friends</h2></div>
      <div class="ctiles kinds"><a class="ctile nav" href="#/online"><b>Host a game</b><small>Your lobbies &amp; invite links</small></a><a class="ctile nav" href="#/online/join"><b>Join a friend</b><small>Paste their invite link</small></a></div>`;
    wireBoxes(view, recent);
  }

  let B = null;                                            // the browser on screen
  async function browsePage(system, want, crumbs) { const _h = location.hash;
    if (!S.systems.length) await loadSystems();
    const sys = system ? S.byId[system] : null, q = system ? `system=${system}&` : '', key = 'jd.browse.' + _h, tv = document.documentElement.classList.contains('tv');
    setCrumbs(crumbs); setGlow(null);
    const { cats } = await api(`/api/arcade/browse?${q}`);
    if (location.hash !== _h) return;
    let was = {}; try { was = JSON.parse(sessionStorage.getItem(key) || '{}'); } catch {}
    const has = (id) => cats.some((c) => c.id === id);
    const b = B = { cat: has(was.cat) ? was.cat : has(want) ? want : (cats.find((c) => c.id !== 'recent' && c.id !== 'fav' && c.id !== 'all') || cats.find((c) => c.id === 'all') || cats[0])?.id, i: 0, total: 0, items: [], asked: new Set(), cells: new Map(), cols: 3, run: 0 };
    if (!b.cat) { view.innerHTML = '<div class="empty-state"><h2>No games here yet</h2></div>'; return; }
    view.innerHTML = `<div class="browse"><nav class="bcats" aria-label="Categories">${cats.map((c) => `<button class="bcat nav" data-cat="${esc(c.id)}"><span>${esc(c.name)}</span><small>${c.n}</small></button>`).join('')}</nav>
      <section class="bmain"><div class="bhead"><h2></h2><span class="binfo"></span></div><div class="bletters"></div><div class="bscroll"><div class="bgrid"></div></div></section></div>`;
    document.body.classList.add('browsing');
    const root = $('.browse'), scroll = $('.bscroll'), grid = $('.bgrid'), lets = $('.bletters');
    Object.assign(b, { root, grid, lets });
    const save = () => sessionStorage.setItem(key, JSON.stringify({ cat: b.cat, i: b.i }));
    const top = () => (tv ? scroll.scrollTop : Math.max(0, -grid.getBoundingClientRect().top));
    const height = () => (tv ? scroll.clientHeight : innerHeight);
    const measure = () => {
      const w = grid.clientWidth, gap = tv ? 20 : 12;
      b.cols = tv ? 5 : Math.max(3, Math.floor(w / 130)); b.cw = (w - gap * (b.cols - 1)) / b.cols; b.gap = gap; b.rh = Math.round(b.cw + (tv ? 62 : 52));
      grid.style.height = Math.ceil(b.total / b.cols) * b.rh + 'px';
      for (const [i, c] of b.cells) place(c, i);
    };
    const place = (c, i) => { c.style.width = b.cw + 'px'; c.style.height = b.rh - (tv ? 16 : 10) + 'px'; c.style.transform = `translate(${(i % b.cols) * (b.cw + b.gap)}px, ${Math.floor(i / b.cols) * b.rh}px)`; };
    const fill = (c, g) => {
      const s = S.byId[g.s] || {};
      c.dataset.id = g.id; c.style.setProperty('--c', s.color || '#334155'); c.setAttribute('aria-label', g.t);
      c.innerHTML = `<span class="bart${g.v ? '' : ' none'}">${g.v ? `<img decoding="async" src="/api/arcade/games/${g.id}/art?small=1&v=${g.v}" alt="">` : `<i>${esc(g.t)}</i>`}</span><span class="blbl">${esc(g.t)}</span>`;
    };
    const PAGE = 60;
    const ask = async (p) => {
      if (b.asked.has(p)) return; b.asked.add(p);
      const run = b.run, d = await api(`/api/arcade/browse/games?${q}cat=${encodeURIComponent(b.cat)}&offset=${p * PAGE}&limit=${PAGE}`).catch(() => null);
      if (B !== b || run !== b.run) return;
      if (!d) { b.asked.delete(p); return; }
      d.games.forEach((g, k) => { b.items[p * PAGE + k] = g; const c = b.cells.get(p * PAGE + k); if (c && !c.dataset.id) fill(c, g); });
      if (document.activeElement?.closest?.('.bcell')) info();
      return d;
    };
    const draw = () => {
      if (B !== b || !grid.isConnected) return;
      const t = top(), h = height(), from = Math.max(0, Math.floor((t - h * .7) / b.rh)) * b.cols, to = Math.min(b.total, Math.ceil((t + h * 1.7) / b.rh) * b.cols);
      for (const [i, c] of b.cells) if ((i < from || i >= to) && c !== document.activeElement) { c.remove(); b.cells.delete(i); }
      for (let i = from; i < to; i++) if (!b.cells.has(i)) {
        const c = document.createElement('button'); c.className = 'bcell nav'; c.dataset.i = i; place(c, i);
        if (b.items[i]) fill(c, b.items[i]);
        b.cells.set(i, c); grid.appendChild(c);
      }
      for (let p = Math.floor(from / PAGE); p * PAGE < to; p++) ask(p);
      const cur = Object.entries(b.letters || {}).filter(([, n]) => n <= (tv ? b.i : Math.floor(t / b.rh) * b.cols)).pop()?.[0];
      $$('.bletters button').forEach((x) => x.classList.toggle('on', x.dataset.l === cur));
    };
    const info = () => {
      const g = document.activeElement?.closest?.('.bcell') && b.items[b.i];
      $('.bhead h2').textContent = g ? g.t : cats.find((c) => c.id === b.cat).name;
      $('.binfo').textContent = g ? [sys ? '' : S.byId[g.s]?.name, g.y, g.c, g.p > 1 ? `${g.p} players` : ''].filter(Boolean).join(' · ') : b.cat === 'Other' ? 'JD hasn’t found what kind of game these are' : plural(b.total, 'game');
    };
    b.cell = (i, focus = true) => {                       // go to a game: its row sits in the middle
      b.i = Math.max(0, Math.min(b.total - 1, i));
      const row = Math.floor(b.i / b.cols);
      if (tv) scroll.scrollTop = Math.max(0, row * b.rh - (height() - b.rh) / 2);
      else window.scrollTo(0, scrollY + grid.getBoundingClientRect().top + row * b.rh - 120);
      draw();
      if (focus) b.cells.get(b.i)?.focus({ preventScroll: true });
    };
    b.show = async (cat, i = 0) => {
      b.run++; b.cat = cat; b.i = i; b.items = []; b.asked = new Set(); b.cells.forEach((c) => c.remove()); b.cells.clear(); save();
      $$('.bcat').forEach((x) => x.classList.toggle('on', x.dataset.cat === cat));
      if (!tv) $('.bcat.on').scrollIntoView({ block: 'nearest', inline: 'center' });
      b.total = cats.find((c) => c.id === cat).n; b.letters = {}; info(); measure(); scroll.scrollTop = 0;
      const run = b.run, d = await ask(Math.floor(i / PAGE));
      if (!d || run !== b.run) return;
      b.total = d.total; b.letters = d.letters;
      const ls = Object.keys(d.letters);
      lets.innerHTML = d.total > 40 && ls.length > 4 ? ls.map((l) => `<button class="nav" data-l="${l}">${l}</button>`).join('') : ''; lets.hidden = !lets.innerHTML;
      fit(); info();
      if (i) b.cell(i, false); else draw();
    };
    const fit = () => { if (tv) scroll.style.height = Math.max(200, innerHeight - scroll.getBoundingClientRect().top - scrollY) + 'px'; measure(); };
    b.pick = (el) => { el.focus({ preventScroll: true }); el.scrollIntoView({ block: 'nearest' }); if (el.dataset.cat !== b.cat) { clearTimeout(b.t); b.t = setTimeout(() => B === b && b.show(el.dataset.cat), 180); } };
    let raf = 0; const onScroll = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; draw(); }); };
    b.off = () => { window.removeEventListener('scroll', onScroll); window.removeEventListener('resize', onSize); clearTimeout(b.t); };
    const onSize = () => { fit(); draw(); };
    (tv ? scroll : window).addEventListener('scroll', onScroll, { passive: true }); window.addEventListener('resize', onSize);
    root.addEventListener('focusin', (e) => { const c = e.target.closest('.bcell'); if (c) { b.i = Number(c.dataset.i); save(); } info(); });
    root.addEventListener('click', (e) => {
      const c = e.target.closest('.bcell'), k = e.target.closest('.bcat'), l = e.target.closest('[data-l]');
      if (c?.dataset.id) { b.i = Number(c.dataset.i); save(); sessionStorage.setItem('jd.lastGame', c.dataset.id); location.hash = `#/game/${c.dataset.id}`; }
      else if (k) { clearTimeout(b.t); const same = k.dataset.cat === b.cat; (same ? Promise.resolve() : b.show(k.dataset.cat)).then(() => { if (tv) b.cell(same ? b.i : 0); else if (scrollY > 200) window.scrollTo(0, 0); }); }
      else if (l) b.cell(b.letters[l.dataset.l], tv);
    });
    await b.show(b.cat, was.cat === b.cat ? was.i || 0 : 0);
    if (B !== b || !tv) return;
    if (was.cat) b.cell(b.i); else $('.bcat.on').focus({ preventScroll: true });
  }
  // the remote: Up/Down walk the categories (games follow), Right goes into the games, Left comes back out
  document.addEventListener('nav:dir', (e) => {
    const b = B, a = document.activeElement, d = e.detail;
    if (!b || !b.root.isConnected || !b.root.contains(a) || !document.documentElement.classList.contains('tv')) return;
    const stop = () => e.preventDefault(), cat = () => { stop(); const c = $('.bcat.on'); c.focus({ preventScroll: true }); c.scrollIntoView({ block: 'nearest' }); };
    if (a.matches('.bcat')) {
      const n = d === 'down' ? a.nextElementSibling : d === 'up' ? a.previousElementSibling : null;
      if (n) { stop(); b.pick(n); } else if (d === 'down') stop();
      else if (d === 'right') { stop(); clearTimeout(b.t); if (a.dataset.cat !== b.cat) b.show(a.dataset.cat).then(() => b.cell(0)); else b.cell(b.i); }
    } else if (a.matches('.bcell')) {
      const i = Number(a.dataset.i), col = i % b.cols;
      if (d === 'left') { if (col) { stop(); b.cell(i - 1); } else cat(); }
      else if (d === 'right') { stop(); if (col < b.cols - 1 && i + 1 < b.total) b.cell(i + 1); }
      else if (d === 'down') { stop(); if (Math.floor(i / b.cols) < Math.floor((b.total - 1) / b.cols)) b.cell(i + b.cols); }
      else if (i >= b.cols) { stop(); b.cell(i - b.cols); }
      else if (!b.lets.hidden) { stop(); (b.lets.querySelector('.on') || b.lets.firstElementChild).focus({ preventScroll: true }); }
    } else if (a.matches('[data-l]')) {
      if (d === 'down') { stop(); b.cell(b.i); }
      else if (d === 'left' || d === 'right') { const n = d === 'left' ? a.previousElementSibling : a.nextElementSibling; if (n) { stop(); n.focus({ preventScroll: true }); } else if (d === 'left') cat(); else stop(); }
    }
  });

  async function store() { const _h = location.hash;
    if (compact()) return storeCompact();
    setCrumbs([['Arcade', '']]); setGlow(null);
    await loadSystems();
    const total = S.systems.reduce((n, s) => n + s.games, 0);
    if (!total) return emptyArcade();
    const [recent, fav, added, two, four, cats] = await Promise.all([
      api('/api/arcade/games?recent=1&limit=20'), api('/api/arcade/games?fav=1&limit=30'), api('/api/arcade/games?sort=added&limit=30'),
      api('/api/arcade/games?players=2&limit=30'), api('/api/arcade/games?players=4&limit=30'), api('/api/arcade/categories')
    ]);
    const withGames = S.systems.filter((s) => s.games).sort((a, b) => a.year - b.year);
    const perSys = await Promise.all(withGames.map((s) => api(`/api/arcade/games?system=${s.id}&limit=30`)));
    const topCats = Object.entries(cats.genres).filter(([k]) => k !== 'Other').sort((a, b) => b[1] - a[1]).slice(0, 2);
    const catLists = await Promise.all(topCats.map(([k]) => api(`/api/arcade/games?category=${encodeURIComponent(k)}&limit=30`)));
    const all = [recent, fav, added, two, four, ...perSys, ...catLists].flat();
    if (location.hash !== _h) return; view.innerHTML = `
      ${shelf('Continue playing', recent, '#/list/recent', { badge: '' })}
      ${shelf('Your favorites', fav, '#/list/fav')}
      ${shelf('Newly added', added, null)}
      ${shelf('2-player games', two, '#/players/2')}
      ${shelf('4-player party games', four, '#/players/4')}
      ${topCats.map(([k], i) => shelf(k, catLists[i], `#/cat/${encodeURIComponent(k)}`)).join('')}
      ${withGames.map((s, i) => shelf(s.name, perSys[i], `#/system/${s.id}`, { total: s.games })).join('')}
      <div class="section-h"><h2>Browse</h2></div>
      <div class="cats"><a class="cat nav" href="#/categories" style="--c:#7C3AED"><b>Categories</b><span>Fighting, racing, shooters…</span></a>
        <a class="cat nav" href="#/systems" style="--c:#DC2626"><b>All systems</b><span>${withGames.length} with games</span></a>
        <a class="cat nav" href="#/online" style="--c:#4FD1C5"><b>Host a game</b><span>Your lobbies &amp; invite links</span></a>
        <a class="cat nav" href="#/online/join" style="--c:#F59E0B"><b>Join a friend</b><span>Paste their invite link</span></a></div>`;
    wireBoxes(view, all);
    const first = $('.box'); if (first) first.focus({ preventScroll: true });
  }
  function emptyArcade() {
    view.innerHTML = `<div class="empty-state" style="margin-top:30px"><h2>Let’s fill your arcade</h2>
      <p>Drop ROMs or zips into the folder for their system inside your games folder (<code>${esc(S.cache.master || 'Settings → Games')}</code>), drag them onto this page, or link folders you already have under Settings → Games. JD adds them and downloads the art automatically.</p>
      <div class="actions" style="justify-content:center"><button class="btn primary nav" id="emptyAdd">${icon(I.upload)}Add games</button><a class="btn nav" href="#/settings/games">${icon(I.folder)}Game locations</a></div></div>`;
    $('#emptyAdd').onclick = () => $('#file').click();
    $('#emptyAdd').focus();
  }

  // ================= SYSTEMS / CATEGORIES =================
  function sysBadge(s) {
    if (s.mode === 'native' && !s.stream) return `<span class="badge warn">${s.canStream ? 'NOT SWITCHED ON' : 'NOT PLAYABLE YET'}</span>`;
    if (s.bios && !s.bios.ok) return `<span class="badge warn">NEEDS BIOS</span>`;
    if (s.stream) return `<span class="badge native">STREAMS FROM SERVER${s.id === 'x360' ? ' · EXPERIMENTAL' : ''}</span>`;
    if (s.threads && !window.crossOriginIsolated) return `<span class="badge warn">NEEDS HTTPS</span>`;
    return `<span class="badge ok">READY</span>`;
  }
  // Systems: a cover flow of the real consoles; the games of the one in front sit on shelves below,
  // grouped by kind of game and by how many can play.
  let sysFlowI = Number(sessionStorage.getItem('jd.sysflow') || 0);
  async function systemsPage() { const _h = location.hash;
    if (D3.on() && !D3.skip) {
      setCrumbs([['Arcade', '#/arcade'], ['Systems', '']]); setGlow(null); backdrop(''); await loadSystems();
      const l = S.systems.filter((s) => s.games).sort((a, b) => a.year - b.year);
      if (l.length) {
        if (location.hash !== _h) return;
        const items = l.map((s) => ({ name: s.name, href: `#/system/${s.id}`, img: `/api/arcade/systems/${s.id}/photo`, color: s.color, sub: `${plural(s.games, 'game')} · ${s.maker} ${s.year}` }));
        view.innerHTML = D3.html(items, 'consoles');
        const k = Math.max(0, l.findIndex((s) => s.id === sessionStorage.getItem('jd.3dsys')));
        $$('.st-dock a')[k]?.focus({ preventScroll: true });
        return void D3.start(items, { kind: 'consoles', start: k, onPick: (n) => { sessionStorage.setItem('jd.3dsys', l[n].id); S.sysFront = l[n].id; } });
      }
    }
    D3.skip = false;
    if (compact()) return storeCompact();
    setCrumbs([['Arcade', '#/arcade'], ['Systems', '']]); setGlow(null);
    await loadSystems();
    const showAll = localStorage.getItem('jd.allsys') === '1';
    const list = S.systems.filter((s) => showAll || s.games).sort((a, b) => a.year - b.year);
    if (!list.length) { if (location.hash !== _h) return; view.innerHTML = '<div class="empty-state"><h2>No games yet</h2><p>Add games in Settings → Games.</p></div>'; return; }
    sysFlowI = Math.min(sysFlowI, list.length - 1);
    if (location.hash !== _h) return; view.innerHTML = `<div class="section-h"><h2>Systems</h2><button class="chip nav" id="toggleAll">${showAll ? 'Hide empty systems' : `Show all ${S.systems.length}`}</button></div>
      <div class="cflow nav" id="cflow" tabindex="0">${list.map((s, k) => `<button class="cc" data-k="${k}" tabindex="-1" style="--c:${s.color}"><img src="/api/arcade/systems/${s.id}/photo" alt="" onerror="this.remove()"><b>${esc(s.name)}</b><small>${s.maker} · ${s.year}</small></button>`).join('')}</div>
      <div class="flow-info"><h2 id="cfT"></h2><div class="muted" id="cfS"></div></div>
      <div id="sysShelves"></div>`;
    const cards = $$('.cc');
    let showT;
    const layout = () => {
      const s = list[sysFlowI];
      cards.forEach((c, k) => {
        const d = k - sysFlowI, ad = Math.abs(d), sg = Math.sign(d);
        if (ad > 6) { c.style.display = 'none'; return; }
        c.style.display = '';
        c.style.transform = d === 0 ? 'translateZ(80px)' : `translateX(${sg * (230 + (ad - 1) * 110)}px) translateZ(-${110 + ad * 30}px) rotateY(${-sg * 58}deg)`;
        c.style.zIndex = 100 - ad;
        c.style.filter = ad ? `brightness(${ad > 3 ? .4 : .65})` : 'none';
        c.classList.toggle('on', d === 0);
      });
      $('#cfT').textContent = s.name;
      S.sysFront = s.id; $('#q').placeholder = `Search ${s.name} games…`;
      $('#cfS').innerHTML = `${s.games ? plural(s.games, 'game') : 'No games yet'} · ${esc(s.maker)} ${s.year} ${sysBadge(s)}`;
      setGlow(s.color);
      sessionStorage.setItem('jd.sysflow', sysFlowI);
      clearTimeout(showT); showT = setTimeout(() => systemShelves(s), 220);
    };
    cards.forEach((c) => c.onclick = () => { const k = Number(c.dataset.k); if (k === sysFlowI) location.hash = `#/system/${list[k].id}`; else { sysFlowI = k; layout(); } });
    const flow = $('#cflow');
    flow.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); location.hash = `#/system/${list[sysFlowI].id}`; } };
    flowStep = (dir) => { sysFlowI = Math.min(list.length - 1, Math.max(0, sysFlowI + dir)); layout(); };
    flowActive = () => document.activeElement === flow;
    let wheelT = 0;
    flow.addEventListener('wheel', (e) => { if (Math.abs(e.deltaX) + Math.abs(e.deltaY) < 8 || Date.now() - wheelT < 120) return; e.preventDefault(); wheelT = Date.now(); flowStep((e.deltaX || e.deltaY) > 0 ? 1 : -1); }, { passive: false });
    let x0 = null; flow.addEventListener('touchstart', (e) => (x0 = e.touches[0].clientX), { passive: true });
    flow.addEventListener('touchend', (e) => { if (x0 === null) return; const dx = e.changedTouches[0].clientX - x0; if (Math.abs(dx) > 40) flowStep(dx < 0 ? 1 : -1); x0 = null; });
    $('#toggleAll').onclick = () => { localStorage.setItem('jd.allsys', showAll ? '0' : '1'); systemsPage(); };
    layout();
    flow.focus({ preventScroll: true });
  }
  async function systemShelves(s) {
    const box = $('#sysShelves');
    if (!box) return;
    if (!s.games) { box.innerHTML = `<div class="empty-state"><p>${s.mode === 'native' ? `${esc(s.name)} plays in the JD app (${esc(s.native)}). Add games now so they’re ready.` : `Drop ${esc(s.name)} games into its folder.`}</p></div>`; return; }
    const games = await api(`/api/arcade/games?system=${s.id}&limit=3000`);
    if ($('#cfT')?.textContent !== s.name) return;
    const recent = games.filter((g) => g.lastPlayed).sort((a, b) => b.lastPlayed - a.lastPlayed);
    const multi = (n) => games.filter((g) => (n === 4 ? g.players >= 4 : g.players === n));
    const cats = {};
    for (const g of games) (cats[g.cat] = cats[g.cat] || []).push(g);
    const catRows = Object.entries(cats).filter(([k]) => k !== 'Other').sort((a, b) => b[1].length - a[1].length);
    box.innerHTML = shelf('Continue playing', recent, null, { max: 20 }) +
      shelf('2 players', multi(2), `#/players/2`, { max: 30 }) + shelf('3 players', multi(3), `#/players/3`, { max: 30 }) + shelf('4+ players', multi(4), `#/players/4`, { max: 30 }) +
      catRows.map(([k, l]) => shelf(k, l, `#/cat/${encodeURIComponent(k)}`, { max: 30 })).join('') +
      shelf(catRows.length ? 'Everything else' : 'All games', cats.Other || [], `#/system/${s.id}`, { max: 40 }) +
      `<div style="text-align:center;margin:10px 0 30px"><a class="btn nav" href="#/system/${s.id}">All ${plural(games.length, s.name + ' game')} A–Z</a></div>`;
    wireBoxes(box, games);
  }
  const CAT_COLORS = { Fighting: '#DC2626', "Beat 'em Up": '#EA580C', Shooter: '#7C3AED', Platform: '#16A34A', Racing: '#0EA5E9', Sports: '#CA8A04', 'Puzzle & Party': '#DB2777', RPG: '#4338CA', Adventure: '#0F766E', Action: '#B91C1C', 'Strategy & Sim': '#475569', 'Pinball & Casino': '#9333EA', Music: '#E11D48', Other: '#64748B' };
  async function categoriesPage() { const _h = location.hash;
    if (compact()) return browsePage(null, null, [['Arcade', '#/arcade'], ['Categories', '']]);
    setCrumbs([['Arcade', '#/arcade'], ['Categories', '']]); setGlow(null);
    const c = await api('/api/arcade/categories');
    const pc = (p) => Object.values(c.players[p]).reduce((a, b) => a + b, 0);
    if (location.hash !== _h) return; view.innerHTML = `<div class="section-h"><h2>Multiplayer</h2><span class="muted">Great for online lobbies</span></div>
      <div class="cats">${[2, 3, 4].map((p) => `<a class="cat big nav" href="#/players/${p}" style="--c:${['', '', '#4FD1C5', '#FFB547', '#A78BFA'][p]}"><b>${p}${p === 4 ? '+' : ''} Players</b><span>${plural(pc(p), 'game')}</span></a>`).join('')}</div>
      <div class="section-h"><h2>Genres</h2>${c.unknownPlayers ? `<span class="tip">Some games have no genre or player count yet — edit them on the game’s page.</span>` : ''}</div>
      <div class="cats">${Object.entries(c.genres).sort((a, b) => b[1] - a[1]).map(([k, n]) => `<a class="cat nav" href="#/cat/${encodeURIComponent(k)}" style="--c:${CAT_COLORS[k] || '#64748B'}"><b>${esc(k)}</b><span>${plural(n, 'game')}</span></a>`).join('')}
        ${c.vertical ? `<a class="cat nav" href="#/list/vertical" style="--c:#0EA5E9"><b>Vertical</b><span>${plural(c.vertical, 'game')}</span></a>` : ''}</div>`;
    $('.cat')?.focus({ preventScroll: true });
  }

  // ================= GAME LISTS (system, category, players, search) =================
  const sel = { key: null, list: [], letter: null, flowIdx: 0 };
  async function listPage(key, title, url, crumbs, extraBar = '') { const _h = location.hash;
    if (sel.key !== key) Object.assign(sel, { key, letter: null });
    setCrumbs(crumbs);
    sel.list = await api(url);
    const letters = [...new Set(sel.list.map((g) => { const c = g.title.replace(/^(the|a|an)\s+/i, '')[0].toUpperCase(); return /[A-Z]/.test(c) ? c : '#'; }))].sort();
    if (location.hash !== _h) return; view.innerHTML = `<div class="section-h"><h2>${esc(title)}</h2><span class="muted">${plural(sel.list.length, 'game')}</span></div>
      ${extraBar}
      <div class="toolbar"><div class="letters" style="display:flex;flex-wrap:wrap;gap:2px">${letters.length > 6 ? letters.map((c) => `<button class="chip nav${sel.letter === c ? ' on' : ''}" style="height:32px;padding:0 10px" data-letter="${c}">${c}</button>`).join('') : ''}</div>
        <span class="sp"></span><div class="seg"><button class="nav${S.mode === 'grid' ? ' on' : ''}" data-mode="grid" aria-label="Shelves">${icon(I.grid)}</button><button class="nav${S.mode === 'flow' ? ' on' : ''}" data-mode="flow" aria-label="Cover Flow">${icon(I.flow)}</button></div></div>
      <div id="games"></div>`;
    $$('[data-letter]').forEach((b) => b.onclick = () => { sel.letter = sel.letter === b.dataset.letter ? null : b.dataset.letter; $$('[data-letter]').forEach((x) => x.classList.toggle('on', x.dataset.letter === sel.letter)); renderList(); });
    $$('[data-mode]').forEach((b) => b.onclick = () => { S.mode = b.dataset.mode; localStorage.setItem('jd.mode', S.mode); $$('[data-mode]').forEach((x) => x.classList.toggle('on', x === b)); renderList(); });
    renderList();
  }
  function filtered() {
    let l = sel.list;
    if (sel.letter) l = l.filter((g) => { const c = g.title.replace(/^(the|a|an)\s+/i, '')[0].toUpperCase(); return sel.letter === '#' ? !/[A-Z]/.test(c) : c === sel.letter; });
    return l;
  }
  function renderList() {
    const box = $('#games'); if (!box) return;
    const l = filtered();
    if (!l.length) { box.innerHTML = `<div class="empty-state"><h2>Nothing here yet</h2><p>No games match. Player counts and genres come from the game database — you can set them yourself on a game’s page.</p></div>`; return; }
    if (S.mode === 'flow') return renderFlow(l);
    box.innerHTML = `<div class="grid">${l.map((g) => boxHtml(g)).join('')}</div>`;
    wireBoxes(box, l);
    const last = Number(sessionStorage.getItem('jd.lastGame'));
    const el = (last && $(`.box[data-id="${last}"]`, box)) || $('.box', box);
    if (el && document.activeElement !== $('#q')) { el.focus({ preventScroll: true }); if (last && el.dataset.id == last) el.scrollIntoView({ block: 'nearest' }); }
  }
  let flowStep = null, flowActive = () => false;
  function renderFlow(l) {
    const box = $('#games');
    let i = Math.max(0, l.findIndex((g) => g.id === Number(sessionStorage.getItem('jd.lastGame'))));
    box.innerHTML = `<div class="flow nav" id="flow" tabindex="0">${l.map((g, k) => `<button class="fc" data-k="${k}" tabindex="-1" aria-label="${esc(g.title)}"><img loading="lazy" src="${artUrl(g)}" alt=""></button>`).join('')}</div>
      <div class="flow-info"><h2 id="flowT"></h2><div class="muted" id="flowS"></div></div>`;
    const cards = $$('.fc', box);
    const layout = () => {
      const g = l[i];
      cards.forEach((c, k) => {
        const d = k - i, ad = Math.abs(d), s = Math.sign(d);
        if (ad > 7) { c.style.display = 'none'; return; }
        c.style.display = '';
        c.style.transform = d === 0 ? 'translateZ(90px)' : `translateX(${s * (190 + (ad - 1) * 80)}px) translateZ(-${120 + ad * 30}px) rotateY(${-s * 62}deg)`;
        c.style.zIndex = 100 - ad;
        c.style.filter = ad ? `brightness(${ad > 3 ? .45 : .72})` : 'none';
        c.style.boxShadow = d === 0 ? `0 30px 70px -15px ${S.byId[g.system]?.color}, 0 0 0 2px rgba(255,255,255,.75)` : '0 20px 40px -20px #000';
      });
      $('#flowT').textContent = g.title;
      $('#flowS').textContent = [S.byId[g.system]?.name, g.year, g.genre, g.players > 1 ? `${g.players} players` : ''].filter(Boolean).join(' · ');
      backdropSoon(g.art.snap ? artUrl(g, 'snap') : artUrl(g));
      sessionStorage.setItem('jd.lastGame', g.id);
    };
    cards.forEach((c) => c.onclick = () => { const k = Number(c.dataset.k); if (k === i) location.hash = `#/game/${l[i].id}`; else { i = k; layout(); } });
    const flow = $('#flow');
    flow.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); location.hash = `#/game/${l[i].id}`; } };
    flow.onclick = (e) => { if (e.target === flow) location.hash = `#/game/${l[i].id}`; };
    flowStep = (dir) => { i = Math.min(l.length - 1, Math.max(0, i + dir)); layout(); };
    flowActive = () => document.activeElement === flow;
    layout();
    if (document.activeElement !== $("#q")) flow.focus({ preventScroll: true });
  }
  document.addEventListener('nav:dir', (e) => {
    if (flowActive() && (e.detail === 'left' || e.detail === 'right')) { e.preventDefault(); flowStep(e.detail === 'left' ? -1 : 1); }
  });

  async function systemPage(id) { const _h = location.hash;
    if (!S.systems.length) await loadSystems();
    const s = S.byId[id];
    if (!s) return (location.hash = '#/systems');
    setGlow(s.color);
    if (!s.games) {
      setCrumbs([['Arcade', '#/arcade'], [s.name, '']]);
      if (location.hash !== _h) return; view.innerHTML = `<div class="empty-state" style="margin-top:30px"><h2>No ${esc(s.name)} games yet</h2>
        <p>${s.mode === 'native' && s.stream ? `${esc(s.name)} games run on the server and stream here. Drop them into the <b>${esc(s.folder)}</b> folder of your games folder, or here.` : s.mode === 'native' ? s.canStream ? `${esc(s.name)} runs on the server, and isn’t switched on yet. You can add games now.` : `JD can’t play ${esc(s.name)} games yet. You can add them to your library.` : `Drop them into the <b>${esc(s.folder)}</b> folder of your games folder, or here.`}</p>
        <div class="actions" style="justify-content:center"><button class="btn primary nav" id="emptyAdd">${icon(I.upload)}Add ${esc(s.name)} games</button></div></div>`;
      $('#emptyAdd').onclick = () => { uploadSystem = id; $('#file').click(); };
      $('#emptyAdd').focus();
      return;
    }
    if (compact()) return browsePage(id, null, [['Arcade', '#/arcade'], [s.name, '']]);
    await listPage('sys:' + id, s.name, `/api/arcade/games?system=${id}`, [['Arcade', '#/arcade'], ['Systems', '#/systems'], [s.name, '']]);
  }
  async function playersPage(n, genre) {
    if (compact() && !genre) return browsePage(null, 'p' + n, [['Arcade', '#/arcade'], ['Categories', '']]);
    const cats = await api('/api/arcade/categories');
    const sub = cats.players[n] || {};
    const bar = `<div class="toolbar"><a class="chip nav${!genre ? ' on' : ''}" href="#/players/${n}">All</a>${Object.entries(sub).sort((a, b) => b[1] - a[1]).map(([k, c]) => `<a class="chip nav${genre === k ? ' on' : ''}" href="#/players/${n}/${encodeURIComponent(k)}">${esc(k)} <small>${c}</small></a>`).join('')}
      <span class="sp"></span>${[2, 3, 4].map((p) => `<a class="chip nav${p === n ? ' on' : ''}" href="#/players/${p}">${p}${p === 4 ? '+' : ''}P</a>`).join('')}</div>`;
    await listPage(`p:${n}:${genre || ''}`, `${n}${n === 4 ? '+' : ''}-player games${genre ? ' · ' + genre : ''}`, `/api/arcade/games?players=${n}${genre ? '&category=' + encodeURIComponent(genre) : ''}`,
      [['Arcade', '#/arcade'], ['Categories', '#/categories'], [`${n}${n === 4 ? '+' : ''} Players`, '']], bar);
  }

  // ================= GAME PAGE =================
  async function gamePage(id) { const _h = location.hash;
    const g = await api(`/api/arcade/games/${id}`);
    if (!S.systems.length) await loadSystems();
    const s = S.byId[g.system];
    sessionStorage.setItem('jd.lastGame', g.id);
    setGlow(s.color);
    backdrop(g.art.fanart ? artUrl(g, 'fanart') : g.art.snap ? artUrl(g, 'snap') : g.art.title ? artUrl(g, 'title') : artUrl(g));
    setCrumbs([['Arcade', '#/arcade'], [s.name, `#/system/${s.id}`], [g.title, '']]);
    const streamed = s.mode === 'native' && s.stream ? s.stream : null; // runs on the server and streams here
    const blocked = s.mode === 'native' && !streamed ? (s.canStream ? `${s.name} isn’t switched on yet on this server` : `JD can’t play ${s.name} games yet`)
      : s.bios && !s.bios.ok ? `Needs a BIOS file: ${s.bios.files.filter((f) => f.required).map((f) => f.file).join(' or ')} (Settings → Games)`
      : s.threads && !window.crossOriginIsolated ? 'This system needs HTTPS — open JD through your subdomain' : '';
    if (location.hash !== _h) return; view.innerHTML = `<section class="gamepage" style="--c:${s.color}">
      <div class="case"><div class="b3"><img src="${artUrl(g)}" alt="" id="caseImg"></div></div>
      <div class="gi">
        <div class="facts">
          <span class="tag">${esc(s.name)}</span>${g.year ? `<span class="tag">${g.year}</span>` : ''}${g.genre ? `<span class="tag">${esc(g.genre)}</span>` : ''}
          ${g.players ? `<span class="tag mp">${g.players === 1 ? '1 player' : `1–${g.players} players`}</span>` : ''}${g.region ? `<span class="tag">${esc(g.region)}</span>` : ''}
          ${g.discs > 1 ? `<span class="tag">${g.discs} discs</span>` : ''}${g.favorite ? '<span class="tag star">★ Favorite</span>' : ''}</div>
        <h1>${esc(g.title)}</h1>
        <div class="muted">${[g.developer, g.publisher && g.publisher !== g.developer ? g.publisher : ''].filter(Boolean).map(esc).join(' · ') || esc(g.file)}</div>
        <div class="actions">
          <button class="btn primary nav" id="playBtn">${icon(I.play)}Play</button>
          ${g.hasSave && !blocked && !streamed ? `<button class="btn nav" id="resumeBtn">${icon(I.resume)}Resume</button>` : ''}
          ${!blocked && g.playable ? `<button class="btn nav" id="onlineBtn">${icon(I.globe)}Play online</button>` : ''}
          <button class="btn nav" id="favBtn">${icon(I.star)}${g.favorite ? 'Unfavorite' : 'Favorite'}</button>
          ${!blocked && (g.playable || streamed) ? `<button class="btn nav" id="cheatsBtn">Cheats</button>` : ''}
          <button class="btn nav" id="editBtn">${icon(I.edit)}Edit info</button>
        </div>
        <div class="note">${blocked ? `<span style="color:var(--warn)">${esc(blocked)}</span>` : streamed ? `<span><span class="dot"></span>Runs on the server and streams here</span>` : `<span><span class="dot"></span>${padSummary(g)}</span>`}${g.playCount ? `<span>Played ${g.playCount}× · ${ago(g.lastPlayed)}</span>` : ''}<span>${fmtSize(g.size)}</span></div>
        <div class="shots">${g.art.title ? `<img src="${artUrl(g, 'title')}" alt="Title screen">` : ''}${g.art.snap ? `<img src="${artUrl(g, 'snap')}" alt="Screenshot">` : ''}${g.art.back ? `<img src="${artUrl(g, 'back')}" alt="Back cover">` : ''}${g.art.disc ? `<img src="${artUrl(g, 'disc')}" alt="Disc" style="object-fit:contain">` : ''}${g.art.logo ? `<img src="${artUrl(g, 'logo')}" alt="Logo" style="object-fit:contain;background:rgba(0,0,0,.25)">` : ''}</div>
        ${artCredits(g)}
      </div></section>`;
    $('#playBtn').onclick = () => blocked ? whyNot(s, blocked) : streamed ? playStreamed(g, streamed) : launch(g, false);
    if ($('#resumeBtn')) $('#resumeBtn').onclick = () => launch(g, true);
    if ($('#onlineBtn')) $('#onlineBtn').onclick = () => playOnline(g);
    $('#favBtn').onclick = async () => { await api(`/api/arcade/games/${g.id}/favorite`, { method: 'POST' }); toast(g.favorite ? 'Removed from favorites' : `★ Added to favorites`); gamePage(g.id); };
    $('#editBtn').onclick = () => editInfo(g);
    if ($('#cheatsBtn')) $('#cheatsBtn').onclick = () => cheatsModal(g);
    if (g.versions?.length) {
      $('.note').insertAdjacentHTML('beforeend', `<span>${g.versions.length + 1} versions — showing the best one</span>`);
      $('.gi').insertAdjacentHTML('beforeend', `<details class="tip" style="margin-top:12px"><summary>Other versions (${g.versions.length})</summary>${g.versions.map((v) => `<div style="margin:6px 0"><a class="nav" href="#/game/${v.id}">${esc(v.canon || v.file_name)}</a></div>`).join('')}</details>`);
    }
    ($('#resumeBtn') || $('#playBtn')).focus({ preventScroll: true });
  }
  // Play on a game this server can't start yet: say why, and what to do about it
  function whyNot(s, why) {
    const cmd = `cd streaming && sudo ./setup.sh${{ ps2: '', gc: ' gc', x360: ' x360', ps3: ' ps3' }[s.canStream] ?? ''}`;
    modal(`<h2>${esc(why)}</h2><div class="tip">${s.mode !== 'native' ? 'Add it under Settings → Games and the game will play.' : !s.canStream ? 'The game stays in your library with its cover and details.'
      : `${esc(s.name)} games are too heavy for a browser, so they run on the server and stream here. ${isAdmin() ? `It takes one command on the server, in JD’s folder:<br><br><code>${esc(cmd)}</code><br><br>It downloads and starts the emulator (a few minutes the first time). Then press Play again.` : 'Ask the person who runs this JD to switch it on.'}`}</div>
      <div class="actions"><button class="btn primary nav" data-close>OK</button></div>`);
  }
  // Cheats chosen here come on when the game starts (and when you host it online)
  async function cheatsModal(g, fresh) {
    if (!fresh) toast('Looking for cheats…');
    const r = await api(`/api/arcade/cheats/${g.id}${fresh ? '?fresh=1' : ''}`);
    const on = new Set(r.enabled);
    const m = modal(`<h2>Cheats — ${esc(g.title)}</h2>
      <div class="tip">${r.cheats.length ? `Turn on what you want; they start with the game, and Cheats in the pause menu changes them while you play. The list is saved with the game, so it works without internet too. In online games the host’s cheats apply to everyone.` : r.source === 'offline' ? 'Internet is off, so the cheat list can’t be downloaded. You can add your own codes.' : r.source === 'unread' ? 'This game file is compressed, so JD can’t tell which version it is until it has run. Start the game once, then open Cheats in its game menu.' : 'No cheats in the database for this game. You can add your own Game Genie / Action Replay / GameShark codes.'}</div>
      <input class="inp nav" id="chQ" placeholder="Search cheats" style="margin:10px 0">
      <div class="list" id="chList" style="max-height:46vh;overflow:auto"></div>
      <details class="tip" style="margin-top:10px"><summary>Add your own code</summary><div class="field"><input class="inp nav" id="chDesc" placeholder="Name, like Infinite lives"><input class="inp nav" id="chCode" placeholder="Code"><button class="btn small nav" id="chAdd">Add</button></div></details>
      <div class="actions"><button class="btn nav" id="chFind">Look online again</button><button class="btn primary nav" data-close>Done</button></div>`);
    $('#chFind', m).onclick = async (e) => { e.target.textContent = 'Looking…'; await cheatsModal(g, true); };
    const draw = () => {
      const q = $('#chQ', m).value.toLowerCase();
      $('#chList', m).innerHTML = r.cheats.filter((c) => !q || c.desc.toLowerCase().includes(q)).slice(0, 400).map((c) => `<label class="switch li"><input type="checkbox" class="nav" data-k="${esc(c.key)}" ${on.has(c.key) ? 'checked' : ''}>${esc(c.desc)}${c.custom ? ' <span class="tip">(yours)</span>' : ''}</label>`).join('') || '<div class="tip">Nothing here yet.</div>';
      $$('[data-k]', m).forEach((b) => b.onchange = () => { b.checked ? on.add(b.dataset.k) : on.delete(b.dataset.k); api(`/api/arcade/cheats/${g.id}/enabled`, { method: 'PUT', body: JSON.stringify({ enabled: [...on] }) }); });
    };
    $('#chQ', m).oninput = draw;
    $('#chAdd', m).onclick = async () => { try { await api(`/api/arcade/cheats/${g.id}`, { method: 'POST', body: JSON.stringify({ desc: $('#chDesc', m).value, code: $('#chCode', m).value }) }); closeModal(); cheatsModal(g); } catch (e) { toast(esc(e.message)); } };
    draw();
  }
  function padSummary(g) {
    const n = navigator.getGamepads ? [...navigator.getGamepads()].filter(Boolean).length : 0;
    const p = g.players || 1;
    return n ? `${plural(n, 'controller')} ready${p > 1 ? ` — up to ${p} players` : ''}` : `Keyboard ready${p > 1 ? ` · connect controllers for up to ${p} players` : ''}`;
  }
  // Launch: the box art flies to the centre, the screen fades, then the game loads
  function launch(g, resume) {
    const src = $('#caseImg') || $(`.box[data-id="${g.id}"] img`);
    const url = `/play/${g.id}${resume ? '?resume=1' : ''}`;
    if (!src || matchMedia('(prefers-reduced-motion: reduce)').matches) { location.href = url; return; }
    const r = src.getBoundingClientRect();
    const L = document.createElement('div'); L.className = 'launch'; L.style.setProperty('--c', S.byId[g.system]?.color);
    L.innerHTML = `<div class="veil"></div><img src="${src.src}" alt="">`;
    document.body.appendChild(L);
    const img = $('img', L);
    Object.assign(img.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const h = Math.min(innerHeight * .62, 520), w = h * (r.width / r.height);
      Object.assign(img.style, { left: (innerWidth - w) / 2 + 'px', top: (innerHeight - h) / 2 + 'px', width: w + 'px', height: h + 'px' });
      L.classList.add('go');
    }));
    sessionStorage.setItem('jd.launch', JSON.stringify({ art: src.src }));
    setTimeout(() => { location.href = url; }, 820);
  }
  // Consoles that run on the server (PS2): start it there, then open the stream page
  async function playStreamed(g, p) {
    const b = $('#playBtn'); b.disabled = true;
    try { await api(`/api/stream/${p}/launch`, { method: 'POST', body: JSON.stringify({ gameId: g.id }) }); location.href = `/streamplay?p=${p}`; }
    catch (e) { toast(esc(e.message), 7000); b.disabled = false; }
  }
  async function playOnline(g) {
    const lobbies = await api('/api/party/lobbies');
    const l = lobbies[0];
    location.href = `/lobby/${l.slug}?game=${g.id}`;
  }
  // Where the pictures came from (shown under the screenshots)
  const ART_NAMES = { box: 'Front cover', back: 'Back cover', disc: 'Disc', logo: 'Logo', fanart: 'Background', snap: 'Screenshot', title: 'Title screen' };
  function artCredits(g) {
    const by = {};
    for (const [k, v] of Object.entries(g.artSrc || {})) { if (!v?.source || !g.art?.[k]) continue; const key = v.source + '|' + (v.page || v.url || ''); (by[key] = by[key] || { v, kinds: [] }).kinds.push(ART_NAMES[k] || k); }
    const parts = Object.values(by).map(({ v, kinds }) => `${kinds.join(', ')}: ${v.page || v.url ? `<a href="${esc(v.page || v.url)}" target="_blank" rel="noopener">${esc(v.source)}</a>` : esc(v.source)}${v.author ? ` · ${esc(v.author)}` : ''}${v.license ? ` · ${esc(v.license)}` : ''}`);
    return parts.length ? `<div class="tip" style="margin-top:6px;font-size:.8em;opacity:.8">Artwork — ${parts.join(' &nbsp;|&nbsp; ')}</div>` : '';
  }
  // Edit info → Artwork: your own picture for any kind, or put the automatic one back
  function artEditor(g, m) {
    const box = $('#eArt', m); if (!box) return;
    const draw = () => {
      box.innerHTML = Object.entries(ART_NAMES).map(([k, n]) => `<div style="display:flex;flex-direction:column;gap:4px;align-items:center;width:110px">
          <div style="width:100px;height:100px;border-radius:10px;background:var(--glass);display:grid;place-items:center;overflow:hidden">${g.art[k] ? `<img src="${artUrl(g, k)}${k === 'box' ? '?' : '&'}t=${Date.now()}" style="max-width:100%;max-height:100%">` : '<span class="tip">none</span>'}</div>
          <span class="tip">${n}${(g.artUser || []).includes(k) ? ' (yours)' : ''}</span>
          <button class="btn small nav" data-up="${k}">Choose…</button>${(g.artUser || []).includes(k) ? `<button class="btn small ghost nav" data-reset="${k}">Use automatic</button>` : ''}</div>`).join('');
      $$('[data-up]', box).forEach((b) => b.onclick = () => { const f = Object.assign(document.createElement('input'), { type: 'file', accept: 'image/*' }); f.onchange = async () => { if (!f.files[0]) return; const r = await fetch(`/api/arcade/games/${g.id}/art/${b.dataset.up}`, { method: 'PUT', body: f.files[0], headers: { 'Content-Type': 'application/octet-stream' } }); const j = await r.json().catch(() => ({})); if (!r.ok) return toast(esc(j.error || 'Upload failed'), 6000); toast('Saved'); reload(); }; f.click(); });
      $$('[data-reset]', box).forEach((b) => b.onclick = async () => { await api(`/api/arcade/games/${g.id}/art/${b.dataset.reset}`, { method: 'DELETE' }); reload(); });
    };
    const reload = async () => { Object.assign(g, await api(`/api/arcade/games/${g.id}`)); draw(); };
    draw();
    const again = $('#eArtAgain', m);
    if (again) again.onclick = async () => { again.disabled = true; again.textContent = 'Looking…'; try { await api(`/api/arcade/games/${g.id}/art/refresh`, { method: 'POST' }); await reload(); toast('Artwork checked again'); } catch (e) { toast(esc(e.message), 6000); } again.disabled = false; again.textContent = 'Find artwork again'; };
  }
  function editInfo(g) {
    const genres = ['Fighting', "Beat 'em Up", 'Shooter', 'Platform', 'Racing', 'Sports', 'Puzzle', 'Role-playing (RPG)', 'Adventure', 'Action', 'Strategy', 'Pinball', 'Music', 'Other'];
    modal(`<h2>Edit game info</h2>
      <div class="field"><label class="tip" style="width:100%">Title</label><input class="inp nav" id="eTitle" value="${esc(g.title)}"></div>
      <div class="field"><label class="tip" style="width:100%">Genre</label><select class="inp nav" id="eGenre"><option value="">Unknown</option>${[...new Set([g.genre, ...genres].filter(Boolean))].map((x) => `<option${x === g.genre ? ' selected' : ''}>${esc(x)}</option>`).join('')}</select></div>
      <div class="field"><label class="tip" style="width:100%">Players (the most at once)</label><div class="seg" id="ePlayers">${[1, 2, 3, 4, 6, 8].map((p) => `<button class="nav${g.players === p ? ' on' : ''}" data-p="${p}">${p}</button>`).join('')}</div></div>
      <div class="field"><label class="tip" style="width:100%">Year</label><input class="inp nav" id="eYear" inputmode="numeric" value="${g.year || ''}"></div>
      ${g.arcade ? `<div class="field"><label class="switch"><input type="checkbox" class="nav" id="eVert" ${g.vertical ? 'checked' : ''}>Vertical screen game</label></div>` : ''}
      ${isAdmin() ? `<div class="field"><label class="tip" style="width:100%">Artwork</label><div id="eArt" style="display:flex;flex-wrap:wrap;gap:10px"></div></div>
      <div class="field"><button class="btn small nav" id="eArtAgain">Find artwork again</button><span class="tip">Looks again for anything missing; pictures you chose stay.</span></div>` : ''}
      <div class="actions"><button class="btn primary nav" id="eSave">Save</button><button class="btn nav" data-close>Cancel</button></div>`, (m) => {
      artEditor(g, m);
      let players = g.players;
      $$('#ePlayers button', m).forEach((b) => b.onclick = () => { players = Number(b.dataset.p); $$('#ePlayers button', m).forEach((x) => x.classList.toggle('on', x === b)); });
      $('#eSave', m).onclick = async () => {
        await api(`/api/arcade/games/${g.id}/info`, { method: 'PUT', body: JSON.stringify({ title: $('#eTitle', m).value, genre: $('#eGenre', m).value, players, year: $('#eYear', m).value, vertical: $('#eVert', m)?.checked }) });
        closeModal(); toast('Saved'); gamePage(g.id);
      };
    });
  }

  // ---------- modal ----------
  function modal(html, wire) {
    closeModal();
    modalFrom = document.activeElement;
    const m = document.createElement('div'); m.className = 'modal'; m.id = 'modal';
    m.innerHTML = `<div class="card" role="dialog">${html}</div>`;
    document.body.appendChild(m);
    m.addEventListener('click', (e) => { if (e.target === m || e.target.closest('[data-close]')) closeModal(); });
    wire && wire(m);
    ($('input, select, button', m))?.focus();
    return m;
  }
  let modalFrom = null;
  const closeModal = () => { const m = $('#modal'); if (!m) return; const had = m.contains(document.activeElement); m.remove(); if (had && modalFrom?.isConnected) modalFrom.focus({ preventScroll: true }); modalFrom = null; };

  // ================= ONLINE: my lobbies =================
  async function onlinePage(join) { const _h = location.hash;
    setCrumbs([['Play Online', '']]); setGlow('#4FD1C5'); backdrop('');
    const lobbies = await api('/api/party/lobbies');
    if (location.hash !== _h) return; view.innerHTML = `<div class="section-h"><h2>Your lobbies</h2><span class="muted">Permanent links — bookmark them and share with friends</span></div>
      <div class="list">${lobbies.map((l) => `<div class="li"><span class="state ${l.live ? 'ok' : ''}">${l.live ? `${l.live} IN` : 'IDLE'}</span>
        <div class="grow"><b>${esc(l.name)}</b><div class="tip"><code>${esc(l.share)}</code> · ${l.hasPassword ? 'password locked' : 'anyone with the link'} · up to ${l.maxPlayers} players</div></div>
        <button class="btn small nav" data-copy="${esc(l.share)}">${icon(I.copy)}Copy link</button>
        <button class="btn small nav" data-edit="${l.id}">${icon(I.edit)}Edit</button>
        <a class="btn small primary nav" href="${esc(l.url)}">${icon(I.play)}Open</a></div>`).join('')}</div>
      <div class="field"><button class="btn nav" id="newLobby">+ New lobby</button></div>
      <div class="section-h"><h2>Join a friend</h2></div>
      <div class="panel" style="max-width:640px"><div class="tip">Paste the lobby link a friend sent you — it can be on their own JD server. You join as a guest; you don't need an account there.</div>
        <div class="field"><input class="inp nav" id="joinLink" placeholder="https://their-server.com/lobby/name"><button class="btn small primary nav" id="joinGo">Join</button></div>
        <div id="joinRecent"></div></div>
      <div class="section-h"><h2>How online play works</h2></div>
      <div class="panel tip" style="max-width:780px">You host as Player 1. Friends who join are Players 2, 3 and 4 in the order they arrive (you can move them). Everyone sees your lobby screen.
        When you pick a game it downloads to each player automatically and is removed when they leave. When you press Start, every screen runs the same game in sync — only button presses travel, so it works on ordinary internet.
        Guests confirm they own the games they play. Arcade games get Insert Coin and auto-coin.</div>`;
    $$('[data-copy]').forEach((b) => b.onclick = async () => { try { await navigator.clipboard.writeText(b.dataset.copy); toast('Link copied'); } catch { prompt('Copy this link', b.dataset.copy); } });
    $$('[data-edit]').forEach((b) => b.onclick = () => lobbyModal(lobbies.find((l) => l.id === Number(b.dataset.edit))));
    $('#newLobby').onclick = () => lobbyModal(null);
    // a friend's lobby may be on their own server: go there (the apps keep it inside the app)
    const recent = () => { try { return JSON.parse(localStorage.getItem('jd.friendLobbies') || '[]'); } catch { return []; } };
    const go = (u) => { try { localStorage.setItem('jd.friendLobbies', JSON.stringify([u, ...recent().filter((x) => x !== u)].slice(0, 6))); } catch {} location.href = u; };
    $('#joinRecent').innerHTML = recent().length ? '<div class="tip" style="margin-top:8px">Recent</div>' + recent().map((u) => `<button class="btn small nav" data-go="${esc(u)}" style="margin:4px 6px 0 0">${esc(u.replace(/^https?:\/\//, ''))}</button>`).join('') : '';
    $$('[data-go]').forEach((b) => b.onclick = () => go(b.dataset.go));
    $('#joinGo').onclick = () => {
      let v = $('#joinLink').value.trim();
      if (/^[\w-]+$/.test(v)) return go(`${location.origin}/lobby/${v}`);           // just a name: a lobby on this server
      if (!/^https?:\/\//i.test(v)) v = 'https://' + v;
      let u; try { u = new URL(v); } catch {}
      const m = u && u.pathname.match(/^\/lobby\/([\w-]+)/);
      if (m) go(u.origin + '/lobby/' + m[1]); else toast('That doesn’t look like a lobby link');
    };
    if (join) $('#joinLink').scrollIntoView({ block: 'center' });
    (join ? $('#joinLink') : $('[data-copy]'))?.focus();
  }
  function lobbyModal(l) {
    modal(`<h2>${l ? 'Edit lobby' : 'New lobby'}</h2>
      <div class="field"><label class="tip" style="width:100%">Name</label><input class="inp nav" id="lName" value="${esc(l?.name || '')}" placeholder="Friday Night Fights"></div>
      <div class="field"><label class="tip" style="width:100%">Link: ${esc(location.origin)}/lobby/…</label><input class="inp nav" id="lSlug" value="${esc(l?.slug || '')}" placeholder="friday-fights"></div>
      <div class="field"><label class="tip" style="width:100%">Password ${l?.hasPassword ? '(leave blank to keep it; type “none” to remove)' : '(blank = anyone with the link)'}</label><input class="inp nav" id="lPass" type="password" autocomplete="new-password"></div>
      <div class="field"><label class="tip" style="width:100%">Discord invite (optional — a button in the lobby opens it; JD also has built-in voice chat)</label><input class="inp nav" id="lDiscord" value="${esc(l?.discord || '')}" placeholder="https://discord.gg/…"></div>
      <div class="field"><label class="tip" style="width:100%">Players</label><div class="seg" id="lMax">${[2, 3, 4].map((p) => `<button class="nav${(l?.maxPlayers || 4) === p ? ' on' : ''}" data-p="${p}">${p}</button>`).join('')}</div></div>
      <div class="actions"><button class="btn primary nav" id="lSave">Save</button>${l ? '<button class="btn danger nav" id="lDel">Delete</button>' : ''}<button class="btn nav" data-close>Cancel</button></div>`, (m) => {
      let max = l?.maxPlayers || 4;
      $$('#lMax button', m).forEach((b) => b.onclick = () => { max = Number(b.dataset.p); $$('#lMax button', m).forEach((x) => x.classList.toggle('on', x === b)); });
      $('#lSave', m).onclick = async () => {
        const pw = $('#lPass', m).value;
        const body = { name: $('#lName', m).value, slug: $('#lSlug', m).value, maxPlayers: max, discord: $('#lDiscord', m).value.trim() };
        if (pw) body.password = pw.toLowerCase() === 'none' ? '' : pw;
        try { await api(l ? `/api/party/lobbies/${l.id}` : '/api/party/lobbies', { method: l ? 'PUT' : 'POST', body: JSON.stringify(body) }); closeModal(); onlinePage(); }
        catch (e) { toast(esc(e.message)); }
      };
      if ($('#lDel', m)) $('#lDel', m).onclick = async () => { if (!confirm('Delete this lobby? Its link will stop working.')) return; await api(`/api/party/lobbies/${l.id}`, { method: 'DELETE' }); closeModal(); onlinePage(); };
    });
  }

  // ================= SETTINGS =================
  // ---- Devices & remotes: what to buy, how to set it up, and a button tester ----
  function devicesSettings(box) {
    const url = `${location.protocol}//${location.host}`;
    const tvPref = (() => { try { return localStorage.getItem('jd.tv') || 'auto'; } catch { return 'auto'; } })();
    box.innerHTML = `<div class="settings">
      <div class="panel" style="column-span:all"><h3>TV mode (this screen)</h3>
        <div class="tip">A layout made for the couch: bigger landscape view, clear remote focus, lighter drawing for TV boxes like Fire TV. ${document.documentElement.classList.contains('tv') ? '<b>On now.</b>' : '<b>Off now.</b>'}</div>
        <div class="seg" id="tvMode" style="margin-top:10px">${[['auto', window.JDNative?.app === 'desktop' ? 'Automatic (on in this app)' : 'Automatic (TVs)'], ['1', 'Always on'], ['0', 'Off (computer layout)']].map(([v, t]) => `<button class="nav${tvPref === v ? ' on' : ''}" data-v="${v}">${t}</button>`).join('')}</div></div>
      <div class="panel" style="column-span:all"><h3>Test your remote</h3>
        <div class="tip">Press buttons on your remote, air mouse or controller. JD shows what it received and what it does with it. If a button shows nothing, JD never got it (see the remote's setup below).</div>
        <div id="keyLog" class="keylog" tabindex="0"><span class="tip">Waiting for a button…</span></div></div>

      <div class="panel"><h3>Boxes for your TV</h3><div class="list">
        <div class="li"><span class="state ok">EASIEST</span><div class="grow"><b>Amazon Fire TV Stick 4K</b><div class="tip">Plugs into the TV, comes with a remote that works in the JD app out of the box (arrows, select, back, home, play/pause). Netflix and the other services open in their own Fire TV apps. Best pick for most rooms.</div></div></div>
        <div class="li"><span class="state ok">PI PICK</span><div class="grow"><b>Raspberry Pi 5 (4 GB)</b><div class="tip">Best-supported Pi: works with your TV remote over HDMI-CEC and runs JD full screen in Chromium. 4 GB is plenty — JD's server does the heavy lifting (conversions, PS2). Add the official case with fan, the 27 W USB-C power supply and a 32 GB+ microSD. Prices rose sharply in 2026 because of memory shortages, so check current pricing; the 8 GB model isn't needed for JD.</div></div></div>
        <div class="li"><span class="state">TINKERER</span><div class="grow"><b>Orange Pi 5 / 5 Plus (RK3588)</b><div class="tip">Faster than a Pi 5 and plays 4K well, but hardware video in the browser and TV-remote (CEC) control need extra setup on Armbian. Good if you like tinkering; otherwise pick the Pi 5.</div></div></div>
        <div class="li"><span class="state">MOST POWER</span><div class="grow"><b>Mini PC (Intel N100 / N150)</b><div class="tip">Small, quiet, plays everything smoothly with hardware video, and can also run the JD desktop app and emulators locally. Costs more than a Pi but needs no tinkering.</div></div></div>
        <div class="li"><span class="state">SKIP</span><div class="grow"><b>Raspberry Pi 4 and older, Pi Zero</b><div class="tip">Fine for music and the menus, but too slow for smooth video in the browser.</div></div></div></div></div>

      <div class="panel"><h3>Remotes</h3><div class="list">
        <div class="li"><div class="grow"><b>Fire TV</b><div class="tip">Use the Fire TV remote that came with it. Nothing to set up.</div></div></div>
        <div class="li"><div class="grow"><b>Your TV's own remote (HDMI-CEC)</b><div class="tip">On a Raspberry Pi the TV remote's arrows, OK and back can drive JD. Turn on CEC in the TV's settings (Samsung calls it Anynet+, LG SimpLink, Sony Bravia Sync, Vizio CEC). On a Pi, the setup step below makes the Pi answer the TV remote; the buttons then reach JD as arrow, OK and back keys. Orange Pi CEC support depends on the image.</div></div></div>
        <div class="li"><div class="grow"><b>Air-mouse remote with a USB receiver</b><div class="tip">For any Pi or mini PC: G20S Pro, MX3 or an iPazzPort-style remote. Plug the little USB receiver into the box — no pairing, it shows up as a keyboard and mouse, with a small keyboard on the back for search. Use the USB receiver rather than Bluetooth; Bluetooth pairing on a Pi is hit and miss.</div></div></div>
        <div class="li"><div class="grow"><b>Any old IR remote (Flirc USB)</b><div class="tip">Flirc is a small USB receiver that lets a universal or old TV remote type keys. Program it once on any computer with the free Flirc app (use the "Full keyboard" layout: arrows, Enter, Esc for back, Home, media keys), then plug it into the Pi.</div></div></div>
        <div class="li"><div class="grow"><b>Game controller</b><div class="tip">Xbox or PlayStation controllers work everywhere: D-pad/stick to move, A to select, B to go back.</div></div></div></div></div>

      <div class="panel"><h3>Make a Raspberry Pi a JD box</h3><ol class="steps">
        <li>On a computer, open <b>Raspberry Pi Imager</b>, choose <b>Raspberry Pi OS (64-bit)</b> and write it to the microSD. In its settings set the Wi-Fi, a user name and turn on SSH.</li>
        <li>Boot the Pi on the TV. In <b>Raspberry Pi Configuration</b>: auto-login on, <b>Screen Blanking off</b>.</li>
        <li>Open a terminal and run this, so JD opens full screen every time the Pi starts:
          <pre class="code">sudo apt install -y v4l-utils && mkdir -p ~/.config/labwc && printf '%s\\n' 'cec-ctl -d /dev/cec0 --playback -o JD &' 'chromium --kiosk --noerrdialogs --disable-infobars --autoplay-policy=no-user-gesture-required ${esc(url)} &' >> ~/.config/labwc/autostart && sudo reboot</pre>
          The first line lets your TV remote control the Pi over HDMI-CEC; the second opens JD full screen.</li>
        <li>Sign in once with the remote; JD remembers the Pi. To leave full screen press <b>Alt+F4</b> on a keyboard.</li>
        <li>Plug in the remote's USB receiver (or Flirc), then come back to this page and use <b>Test your remote</b>.</li></ol>
        <div class="tip">Orange Pi: install Armbian, then follow its "Chromium hardware video" guide before the same kiosk step.</div></div>

      ${window.JDNative?.tv ? `<div class="panel"><h3>This app</h3><div class="tip">For a Mac mini, old Mac or mini PC used as a TV box.</div>
        <label class="switch" style="margin-top:10px"><input type="checkbox" class="nav" id="tvFull">Always full screen</label>
        <label class="switch"><input type="checkbox" class="nav" id="tvBoot">Open JD when this computer starts</label>
        <div class="tip" style="margin-top:6px">Leave full screen any time with F11 (Windows) or Ctrl+Cmd+F (Mac). Switch servers or join someone else's game from the JD menu → Servers &amp; invites (Ctrl/Cmd+Shift+S).</div></div>` : ''}
      <div class="panel"><h3>Make a Mac or PC a JD box</h3><ol class="steps">
        <li>Install the <b>JD Media Server app</b> for Mac or Windows (from the JD releases page) and connect it to this server.</li>
        <li>In the app: JD menu → tick <b>Always full screen</b> and <b>Open when this computer starts</b> (or use the switches on this page inside the app).</li>
        <li><b>Mac:</b> System Settings → Users &amp; Groups → <b>Automatically log in as</b> your TV user. System Settings → Energy (or Lock Screen) → <b>Prevent automatic sleeping</b> and turn the display off <b>Never</b>. If FileVault is on, auto-login needs it off.</li>
        <li><b>Windows:</b> Settings → Accounts → Sign-in options → turn off “Require sign-in”, or press Win+R → <code>netplwiz</code> and untick “Users must enter a user name and password”. Settings → System → Power → Screen and sleep → <b>Never</b>.</li>
        <li>Pair a remote (see Remotes) and restart — the computer comes up straight into JD.</li></ol>
        <div class="tip">Older Intel Macs need the Intel build of the app. Fire TV and Android boxes: install the JD app (.apk); it appears on the home screen's apps row.</div></div>
      <div class="panel"><h3>What each button does in JD</h3><div class="list">
        ${[['Arrows / D-pad', 'Move'], ['OK / Enter / A', 'Select'], ['Back / Esc / B', 'Back'], ['Home', 'Home screen'], ['Play/Pause', 'Play or pause what’s playing'], ['Channel +/− or Next/Previous', 'Next / previous channel or track'], ['Left on the main menu', 'Open the side menu']].map(([k, v]) => `<div class="li"><div class="grow"><b>${k}</b></div><span class="tip">${v}</span></div>`).join('')}</div></div>
    </div>`;
    $$('#tvMode button').forEach((b) => b.onclick = () => { try { if (b.dataset.v === 'auto') localStorage.removeItem('jd.tv'); else localStorage.setItem('jd.tv', b.dataset.v); } catch {} location.reload(); });
    if ($('#tvFull')) window.JDNative.tv().then((t) => { $('#tvFull').checked = t.fullscreen; $('#tvBoot').checked = t.startup; $('#tvFull').onchange = (e) => window.JDNative.tv({ fullscreen: e.target.checked }); $('#tvBoot').onchange = (e) => window.JDNative.tv({ startup: e.target.checked }).then((r) => toast(r.startup ? 'JD opens when this computer starts' : 'Won’t open at start-up')); });
    const log = $('#keyLog'); let n = 0;
    const DO = { ArrowUp: 'Move up', ArrowDown: 'Move down', ArrowLeft: 'Move left', ArrowRight: 'Move right', Enter: 'Select', ' ': 'Select', Escape: 'Back', Backspace: 'Back', BrowserBack: 'Back', GoBack: 'Back', Home: 'Home', BrowserHome: 'Home', MediaPlayPause: 'Play / pause', MediaPlay: 'Play', MediaPause: 'Pause', MediaStop: 'Stop', ChannelUp: 'Next channel', ChannelDown: 'Previous channel', MediaTrackNext: 'Next', MediaTrackPrevious: 'Previous' };
    const show = (name, what) => { if (!document.body.contains(log)) return; if (!n++) log.innerHTML = ''; const d = document.createElement('div'); d.innerHTML = `<b>${esc(name)}</b> <span class="tip">→ ${what ? esc(what) : 'not used by JD'}</span>`; log.prepend(d); while (log.children.length > 8) log.lastChild.remove(); };
    const onKey = (e) => { if (!document.body.contains(log)) return document.removeEventListener('keydown', onKey, true); show(e.key === ' ' ? 'Space' : e.key, DO[e.key]); };
    document.addEventListener('keydown', onKey, true);
    const onPad = () => { if (!document.body.contains(log)) return; const pads = navigator.getGamepads ? [...navigator.getGamepads()].filter(Boolean) : []; pads.forEach((p) => p.buttons.forEach((b, i) => { const k = `${p.index}:${i}`; if (b.pressed && !onPad[k]) show(`Controller button ${i}`, { 0: 'Select', 1: 'Back', 12: 'Move up', 13: 'Move down', 14: 'Move left', 15: 'Move right' }[i]); onPad[k] = b.pressed; })); requestAnimationFrame(onPad); };
    requestAnimationFrame(onPad);
  }

  // ---- Server dashboard (admins): machine health, what's happening now, DVR settings, recent log ----
  let srvT = 0;
  async function serverPage(box) {
    clearTimeout(srvT);
    const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
    const barH = (p, warn = 85) => `<i class="dbar${p >= warn ? ' hot' : ''}"><b style="width:${Math.min(100, p)}%"></b></i>`;
    const spark = (arr) => { if (!arr.length) return ''; const w = 220, h = 40; const pts = arr.map((v, i) => `${(i / Math.max(1, arr.length - 1)) * w},${h - (v / 100) * h}`).join(' '); return `<svg viewBox="0 0 ${w} ${h}" class="spark" preserveAspectRatio="none"><polyline points="${pts}" /></svg>`; };
    const dur = (s) => { const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60); return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`; };
    box.innerHTML = `<div class="settings"><div class="panel" style="column-span:all"><div class="tip">Loading…</div></div></div>`;
    const [x, dvr, logs] = await Promise.all([api('/api/admin/status'), api('/api/dvr/settings'), api('/api/admin/logs')]);
    const a = x.activity;
    const list = (arr, f, none) => arr.length ? `<div class="list">${arr.map((i) => `<div class="li"><div class="grow">${f(i)}</div></div>`).join('')}</div>` : `<div class="tip">${none}</div>`;
    box.innerHTML = `<div class="settings">
      <div class="panel"><h3><span class="dot on"></span> Server online</h3><div class="tip">JD ${esc(x.version)} · address <b>${esc(location.host)}</b><br>JD running ${dur(x.uptime)} · machine on ${dur(x.hostUptime)}${x.errors ? ` · <a class="nav" href="#" id="errLink" style="color:var(--warn)">${x.errors} error${x.errors > 1 ? 's' : ''} today</a>` : ''}</div>
        <h3 style="margin-top:14px">Processor <span class="tip">${x.cpu.pct}% · ${x.cpu.cores} threads · load ${x.cpu.load.join(' / ')}</span></h3>${barH(x.cpu.pct)}${spark(x.hist.cpu)}<div class="tip">${esc(x.cpu.model)}</div>
        <h3 style="margin-top:14px">Memory <span class="tip">${fmtSize(x.mem.used)} of ${fmtSize(x.mem.total)}</span></h3>${barH(pct(x.mem.used, x.mem.total))}</div>
      <div class="panel"><h3>Graphics</h3>${x.gpus.length ? x.gpus.map((g, i) => `<div style="margin-bottom:12px"><b>${esc(g.name)}</b> <span class="tip">${g.busy ?? '—'}% busy${g.temp ? ` · ${g.temp}°C` : ''}${g.vram ? ` · ${fmtSize(g.vramUsed)} of ${fmtSize(g.vram)} video memory` : ''}</span>${barH(g.busy || 0, 95)}${i === 0 ? spark(x.hist.gpu) : ''}</div>`).join('') : '<div class="tip">No graphics card visible to JD.</div>'}
        <div class="tip">Video conversions, server-played games and PS2 all share the top card.</div></div>
      <div class="panel"><h3>Storage</h3>${x.disks.map((d) => `<div style="margin-bottom:10px"><b>${esc(d.labels.join(' · '))}</b> <span class="tip">${fmtSize(d.free)} free of ${fmtSize(d.total)}</span>${barH(pct(d.used, d.total), 90)}<div class="tip"><code>${esc(d.path)}</code></div></div>`).join('')}</div>
      <div class="panel"><h3>Right now</h3>
        <b>Watching</b>${list(a.watching, (w) => `${esc(w.name)} · ${esc(w.title)}`, 'Nobody is watching a video.')}
        <b style="display:block;margin-top:10px">Video conversions</b>${list(a.conversions, (c) => `${esc(c.title)} <span class="tip">${esc(c.user)} · ${esc(c.mode)} · ${c.mins} min</span>`, 'None — everything is playing as-is.')}
        ${a.optimizing ? `<div class="tip">Making browser-ready copies: ${a.optimizing.done} / ${a.optimizing.todo}</div>` : ''}
        <b style="display:block;margin-top:10px">Streamed consoles</b>${list(a.consoles, (c) => `${esc(c.title)} <span class="tip">${esc(c.players.join(', '))} · ${c.mins} min · ${c.connections} connection${c.connections === 1 ? '' : 's'}</span>`, 'No PS2 game running.')}
        <b style="display:block;margin-top:10px">Lobbies</b>${list(a.lobbies, (l) => `${esc(l.people.join(', '))}${l.game ? ` <span class="tip">playing ${esc(l.game)}${l.server ? ' on the server' : ''}</span>` : ''}`, 'No one in a lobby.')}
        <b style="display:block;margin-top:10px">Recording</b>${list(a.recordings, (r) => `${esc(r.title)} <span class="tip">${esc(r.channel)} · until ${new Date(r.stop).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span>`, 'Nothing recording.')}
        ${a.scans.length ? `<div class="tip" style="margin-top:8px">${a.scans.map(esc).join(' · ')}</div>` : ''}</div>
      <div class="panel"><h3>DVR</h3><div class="tip">${dvr.space?.online === false ? '<b style="color:var(--warn)">The recording drive isn’t connected.</b> ' : ''}Recordings go to <code>${esc(dvr.folder)}</code> · ${fmtSize(dvr.space?.used || 0)} used${dvr.limitGB ? ` of ${dvr.limitGB} GB` : ', no limit'}.</div>
        <div class="field" style="margin-top:10px"><a class="btn small nav" href="#/tv/dvr">Drive, space limit & recording</a><a class="btn small nav" href="#/tv/recordings">Open recordings</a></div></div>
      <div class="panel" style="column-span:all"><h3>Server log <span class="tip">newest first</span></h3><div class="seg" id="logSeg"><button class="nav on" data-lv="">All</button><button class="nav" data-lv="error">Errors</button><button class="nav" data-lv="warn">Warnings</button></div>
        <div class="logbox" id="logBox"></div></div></div>`;
    const drawLog = (l) => { $('#logBox').innerHTML = l.length ? l.map((e) => `<div class="lg ${e.level}"><span>${new Date(e.t).toLocaleTimeString()}</span>${esc(e.msg)}</div>`).join('') : '<div class="tip">Nothing here.</div>'; };
    drawLog(logs);
    $$('[data-lv]').forEach((b) => b.onclick = async () => { $$('[data-lv]').forEach((y) => y.classList.toggle('on', y === b)); drawLog(await api('/api/admin/logs?level=' + b.dataset.lv)); });
    if ($('#errLink')) $('#errLink').onclick = (e) => { e.preventDefault(); $('[data-lv="error"]').click(); $('#logBox').scrollIntoView({ behavior: 'smooth' }); };
    // live refresh of the numbers while this page is open (not while typing)
    srvT = setTimeout(() => { if (document.body.contains(box) && location.hash.startsWith('#/settings/server') && !box.contains(document.activeElement?.closest('input'))) serverPage(box); }, document.documentElement.classList.contains('tv') ? 15000 : 5000);
  }

  const SIZES = [['text', 'Text', [['0.9', 'Small'], ['1', 'Normal'], ['1.15', 'Large'], ['1.3', 'Extra large']]], ['btn', 'Buttons', [['0.9', 'Small'], ['1', 'Normal'], ['1.2', 'Large'], ['1.4', 'Extra large']]], ['stage', 'Stage', [['0.8', 'Small'], ['1', 'Normal'], ['1.12', 'Large'], ['full', 'Full screen']]]];
  async function settingsPage(tab) { const _h = location.hash;
    tab = tab || 'general';
    setCrumbs([['Settings', '']]); setGlow(null); backdrop('');
    if (tab === 'movies') tab = 'videos';
    const tabs = [['general', 'General'], ['games', 'Games'], ['videos', 'Videos'], ['livetv', 'Live TV'], ['photos', 'Photos'], ['music', 'Music'], ['devices', 'Devices & remotes'], ['users', 'Users'], ['server', 'Server']].filter(([k]) => (k !== 'users' && k !== 'server') || isAdmin());
    if (location.hash !== _h) return;
    if ($('#stab')?.dataset.tab !== tab) view.innerHTML = `<div class="tabs">${tabs.map(([k, n]) => `<a class="chip nav${k === tab ? ' on' : ''}"${k === tab ? ' data-autofocus' : ''} href="#/settings/${k}">${n}</a>`).join('')}</div><div id="stab" data-tab="${tab}"></div>`;      // the same page again: what's there stays until the new one is ready
    const box = $('#stab');
    if (tab === 'games') return gamesSettings(box);
    if (tab === 'users') return usersSettings(box);
    if (tab === 'devices') return devicesSettings(box);
    if (tab === 'music') return window.JDMusic.settings(box);
    if (tab === 'server') return serverPage(box);
    if (['videos', 'livetv', 'photos'].includes(tab)) return window.JDMedia.settings(tab, box);
    const info = await api('/api/core/info'); S.info = info;
    setTimeout(() => $$('[data-navm]').forEach((b) => b.onclick = () => { window.JDSpine.set(b.dataset.navm); $$('[data-navm]').forEach((x) => x.classList.toggle('on', x === b)); toast(b.dataset.navm === 'spine' ? 'Side spine on' : 'Classic menu on'); }), 0);
    box.innerHTML = `<div class="settings">
      <div class="panel" style="column-span:all"><h3>Theme</h3><div class="tip">Changes the whole app. Pick one for this screen${isAdmin() ? ', or make it everyone’s default' : ''}.</div>
        <div class="themes">${JD_THEMES.map(([k, n, d, c]) => `<button class="theme nav${(localStorage.getItem('jd.theme') || info.settings.theme) === k ? ' on' : ''}" data-theme-set="${k}"><div class="sw" style="background:linear-gradient(135deg, ${c[0]}, ${c[0]} 55%, ${c[1]})">${c.map((x) => `<i style="background:${x}"></i>`).join('')}</div><b>${n}</b><span>${d}</span></button>`).join('')}</div>
        ${isAdmin() ? `<label class="switch" style="margin-top:12px"><input type="checkbox" class="nav" id="themeAll">Also make it the default for everyone</label>` : ''}</div>
      <div class="panel" id="sizes"><h3>Screen sizes</h3><div class="tip">Only for this screen. Changes show right away.</div>
        <div class="sizes">${SIZES.map(([k, n, l]) => `<div><b>${n}</b><div class="seg">${l.map(([v, t]) => `<button class="nav${(localStorage.getItem('jd.size.' + k) || '1') === v ? ' on' : ''}" data-size="${k}:${v}">${t}</button>`).join('')}</div></div>`).join('')}</div>
        <div class="tip" style="margin-top:12px">Stage is the 3D view. On most 4K TV boxes, app menus are drawn at 1080p and the TV enlarges them; bigger text looks sharper from the couch.</div></div>
      <div class="panel"><h3>3D look</h3><div class="tip">Each screen has its own setting: turn it on for a computer and leave it off for a TV box.</div>
        <div style="margin-top:12px"><b>Home and consoles</b><div class="tip">Home becomes a wall of glowing screens, and your consoles stand on lit pedestals.</div></div>
        <div class="seg" id="d3Seg" style="margin-top:10px">${[['off', 'Off'], ['on', 'On'], ['lite', 'On, lighter']].map(([k, n]) => `<button class="nav${(D3.on() ? D3.pref() : 'off') === k ? ' on' : ''}" data-d3="${k}">${n}</button>`).join('')}</div>
        <div style="margin-top:14px"><b>Videos and folders</b><div class="tip">Folders open and fan out their pictures, and clips light up the room. Covers Home videos, video folders and photo folders.</div></div>
        <div class="seg" id="d3vSeg" style="margin-top:10px">${[['off', 'Off'], ['on', 'On'], ['lite', 'On, lighter']].map(([k, n]) => `<button class="nav${(D3.videos() ? D3.vpref() : 'off') === k ? ' on' : ''}" data-d3v="${k}">${n}</button>`).join('')}</div>
        <div class="tip" style="margin-top:10px">${D3.pref() === 'slow' || D3.vpref() === 'slow' ? '<b>JD turned it off because this device couldn’t keep up.</b> ' : ''}TV boxes and phones always use the lighter version. If it’s still too slow, JD goes back to the normal look by itself.</div></div>
      <div class="panel"><h3>Navigation</h3><div class="tip">How you move around JD on this screen.</div>
        <div class="seg" id="navSeg" style="margin-top:10px">${[['spine', 'Side spine'], ['classic', 'Classic big menu']].map(([k, n]) => `<button class="nav${(localStorage.getItem('jd.nav') || 'spine') === k ? ' on' : ''}" data-navm="${k}">${n}</button>`).join('')}</div>
        <div class="tip" style="margin-top:8px">Side spine: a slim icon strip on the left that opens into each section’s genres, folders and systems — press Left on a remote, or hover. Classic: the big word menu on Home with tabs at the top of Media.</div></div>
      <div class="panel"><h3>Time zone</h3><div class="tip">Used for the TV guide and dates. Normally each screen uses its own clock.</div>
        <select class="inp nav" id="tzSel" style="margin-top:10px" ${isAdmin() ? '' : 'disabled'}><option value="">This device’s time zone (${esc(Intl.DateTimeFormat().resolvedOptions().timeZone)})</option>${(Intl.supportedValuesOf ? Intl.supportedValuesOf('timeZone') : []).filter((z) => /^(America|Europe|Pacific|Asia|Australia|Africa|Atlantic)\//.test(z)).map((z) => `<option ${info.settings.timezone === z ? 'selected' : ''}>${z}</option>`).join('')}</select></div>
      <div class="panel"><h3>Your account</h3><div class="list"><div class="li"><div class="grow"><b>${esc(info.user.name)}</b><div class="tip">${esc(info.user.username)} · ${info.user.role}</div></div>
        <button class="btn small nav" id="nameBtn">Change name</button><button class="btn small nav" id="pwBtn">Change password</button><button class="btn small nav" id="outBtn">Sign out</button></div></div></div>
      ${isAdmin() ? `<div class="panel"><h3>Sign-in</h3><label class="switch"><input type="checkbox" class="nav" id="lanSw" ${info.settings.lanProfiles ? 'checked' : ''}>At home, pick a profile without a password</label>
        <div class="tip" style="margin-top:8px">From outside your home network everyone signs in with their password.</div></div>
      <div class="panel"><h3>Home network only</h3><label class="switch"><input type="checkbox" class="nav" id="lanOnlySw" ${info.settings.lanOnly ? 'checked' : ''}>Only answer devices in this house (block the subdomain and anyone outside)</label>
        <div class="tip" style="margin-top:8px">TVs, phones, Macs, PCs and the JD apps at home keep working at <code>http://${esc(location.hostname)}:8484</code> — no internet needed. Online lobbies with friends outside stop working while this is on.</div></div>
      <div class="panel"><h3>Internet</h3><label class="switch"><input type="checkbox" class="nav" id="netSw" ${info.settings.allowInternet ? 'checked' : ''}>Download cover art and game info automatically</label>
        <div class="tip" style="margin-top:8px">Games always play without internet. This only lets the hub look up art and details for new games.</div></div>` : ''}
      <div class="panel"><h3>About</h3><div class="tip"><b>${esc(info.name)}</b> ${esc(info.version)} · build ${esc(info.build)}<br>Free and open source (GPL-3.0). Emulation by EmulatorJS and libretro cores; art and game info from the libretro database.</div></div></div>`;
    $$('[data-size]').forEach((b) => b.onclick = () => { const [k, v] = b.dataset.size.split(':'); if (v === '1') localStorage.removeItem('jd.size.' + k); else localStorage.setItem('jd.size.' + k, v); const R = document.documentElement; R.style.setProperty({ text: '--fs', btn: '--bs', stage: '--ss' }[k], v === 'full' ? 1 : v); if (k === 'stage') R.classList.toggle('stfull', v === 'full'); b.parentElement.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b)); requestAnimationFrame(() => b.scrollIntoView({ block: 'center' })); });
    $$('[data-d3v]').forEach((b) => b.onclick = () => { localStorage.setItem('jd.3dv', b.dataset.d3v); $$('[data-d3v]').forEach((x) => x.classList.toggle('on', x === b)); toast(b.dataset.d3v === 'off' ? '3D videos off' : '3D videos on. Open Home videos to see it'); });
    $$('[data-d3]').forEach((b) => b.onclick = () => { localStorage.setItem('jd.3d', b.dataset.d3); $$('[data-d3]').forEach((x) => x.classList.toggle('on', x === b)); toast(b.dataset.d3 === 'off' ? '3D look off' : '3D look on. Go to Home to see it'); });
    $$('[data-theme-set]').forEach((b) => b.onclick = async () => {
      const t = b.dataset.themeSet;
      if ($('#themeAll')?.checked) { await api('/api/core/settings', { method: 'PUT', body: JSON.stringify({ theme: t }) }); localStorage.removeItem('jd.theme'); }
      else localStorage.setItem('jd.theme', t);
      applyTheme(t); $$('[data-theme-set]').forEach((x) => x.classList.toggle('on', x === b));
    });
    if ($('#tzSel')) $('#tzSel').onchange = async (e) => { await api('/api/core/settings', { method: 'PUT', body: JSON.stringify({ timezone: e.target.value }) }); S.info.settings.timezone = e.target.value; toast('Time zone saved'); };
    $('#pwBtn').onclick = () => passwordModal(false);
    $('#nameBtn').onclick = () => {
      const u = info.user;
      const m = modal(`<h2>Change name</h2><div class="tip">Your name shows on your profile, in lobbies and in chat.${isAdmin() ? ' The sign-in name is what you type to sign in, and your lobby address becomes /lobby/&lt;sign-in name&gt;.' : ''}</div>
        <div class="field" style="flex-direction:column;align-items:stretch"><label class="tip">Name</label><input class="inp nav" id="nmN" value="${esc(u.name)}" maxlength="40"></div>
        ${isAdmin() ? `<div class="field" style="flex-direction:column;align-items:stretch"><label class="tip">Sign-in name</label><input class="inp nav" id="nmU" value="${esc(u.username)}" maxlength="31" autocapitalize="off"></div>` : ''}
        <div class="actions"><button class="btn primary nav" id="nmS">Save</button><button class="btn nav" data-close>Cancel</button></div>`);
      $('#nmN').focus();
      $('#nmS').onclick = async () => {
        const body = { name: $('#nmN').value.trim() };
        if ($('#nmU') && $('#nmU').value.trim().toLowerCase() !== u.username) body.username = $('#nmU').value.trim().toLowerCase();
        if (!body.name) return toast('Type a name');
        try { await api(`/api/core/users/${u.id}`, { method: 'PUT', body: JSON.stringify(body) }); closeModal(); toast('Saved'); await loadCore(); settingsPage('general'); }
        catch (e) { toast(esc(e.message), 6000); }
      };
    };
    $('#outBtn').onclick = async () => { await api('/api/core/logout', { method: 'POST' }); location.href = '/login'; };
    if ($('#lanSw')) $('#lanSw').onchange = (e) => api('/api/core/settings', { method: 'PUT', body: JSON.stringify({ lanProfiles: e.target.checked }) });
    if ($('#lanOnlySw')) $('#lanOnlySw').onchange = async (e) => { if (e.target.checked && !S.info.lan) { e.target.checked = false; return toast('Turn this on from a device at home, or you’d lock yourself out'); } await api('/api/core/settings', { method: 'PUT', body: JSON.stringify({ lanOnly: e.target.checked }) }); toast(e.target.checked ? 'Home network only' : 'Reachable from outside again'); };
    if ($('#netSw')) $('#netSw').onchange = (e) => api('/api/core/settings', { method: 'PUT', body: JSON.stringify({ allowInternet: e.target.checked }) });
  }
  function passwordModal(forced) {
    modal(`<h2>${forced ? 'Set your password' : 'Change password'}</h2>${forced ? '<p class="tip">You’re using the starter password. Pick your own now.</p>' : ''}
      <div class="field"><input class="inp nav" type="password" id="np1" placeholder="New password" autocomplete="new-password"></div>
      <div class="field"><input class="inp nav" type="password" id="np2" placeholder="Again" autocomplete="new-password"></div>
      <div class="actions"><button class="btn primary nav" id="npSave">Save</button>${forced ? '' : '<button class="btn nav" data-close>Cancel</button>'}</div>`, (m) => {
      $('#npSave', m).onclick = async () => {
        const a = $('#np1', m).value, b = $('#np2', m).value;
        if (a !== b) return toast('The passwords don’t match');
        try { await api(`/api/core/users/${S.info.user.id}`, { method: 'PUT', body: JSON.stringify({ password: a }) }); closeModal(); toast('Password saved'); } catch (e) { toast(esc(e.message)); }
      };
    });
  }

  async function usersSettings(box) {
    const users = await api('/api/core/users');
    box.innerHTML = `<div class="panel" style="max-width:820px"><h3>People</h3><div class="tip" style="margin-bottom:10px">Everyone gets their own favorites, saves and lobbies. Admins can change settings and game locations.</div>
      <div class="list">${users.map((u) => `<div class="li"><span class="padrow" style="margin:0;padding:0;background:none"><b class="p" style="background:${u.color}">${esc(u.name[0])}</b></span>
        <div class="grow"><b>${esc(u.name)}</b><div class="tip">${esc(u.username)} · ${u.role}${u.must_change ? ' · starter password' : ''}</div></div>
        ${u.id === S.info.user.id ? '<span class="tip">You</span>' : ''}<button class="btn small nav" data-edit="${u.id}">Edit</button>${u.id !== S.info.user.id ? `<button class="btn small nav" data-reset="${u.id}">Reset password</button><button class="btn small danger nav" data-del="${u.id}">${icon(I.trash)}</button>` : ''}</div>`).join('')}</div>
      <h3 style="margin-top:18px">Add a person</h3>
      <div class="field"><input class="inp nav" id="uName" placeholder="Name (shown on screen)"><input class="inp nav" id="uUser" placeholder="Username (sign-in + lobby link)"></div>
      <div class="field"><input class="inp nav" id="uPass" type="password" placeholder="Password" autocomplete="new-password"><select class="inp nav" id="uRole"><option value="member">Member</option><option value="admin">Admin</option></select><button class="btn small primary nav" id="uAdd">Add</button></div></div>`;
    $('#uAdd').onclick = async () => { try { await api('/api/core/users', { method: 'POST', body: JSON.stringify({ name: $('#uName').value, username: $('#uUser').value, password: $('#uPass').value, role: $('#uRole').value }) }); toast('Added'); usersSettings(box); } catch (e) { toast(esc(e.message)); } };
    $$('[data-del]').forEach((b) => b.onclick = async () => { if (!confirm('Remove this person? Their saves stay on disk.')) return; await api(`/api/core/users/${b.dataset.del}`, { method: 'DELETE' }); usersSettings(box); });
    // Edit anyone: name on screen, sign-in name (also the lobby address) and role
    $$('[data-edit]').forEach((b) => b.onclick = () => {
      const u = users.find((x) => x.id === Number(b.dataset.edit)), me = u.id === S.info.user.id;
      const m = modal(`<h2>Edit ${esc(u.name)}</h2>
        <label class="tip">Name on screen</label><input class="inp nav" id="eName" value="${esc(u.name)}" maxlength="40">
        <label class="tip" style="margin-top:10px;display:block">Sign-in name — also their lobby address /lobby/&lt;name&gt;</label><input class="inp nav" id="eUser" value="${esc(u.username)}" maxlength="31">
        ${me ? '' : `<label class="tip" style="margin-top:10px;display:block">Role</label><select class="inp nav" id="eRole"><option value="member" ${u.role === 'member' ? 'selected' : ''}>Member</option><option value="admin" ${u.role === 'admin' ? 'selected' : ''}>Admin</option></select>`}
        <div class="row" style="margin-top:16px;gap:8px;display:flex"><button class="btn primary nav" id="eSave">Save</button><button class="btn nav" id="eCancel">Cancel</button></div>`);
      $('#eCancel', m).onclick = closeModal;
      $('#eSave', m).onclick = async () => {
        try {
          await api(`/api/core/users/${u.id}`, { method: 'PUT', body: JSON.stringify({ name: $('#eName', m).value.trim(), username: $('#eUser', m).value.trim().toLowerCase(), ...(me ? {} : { role: $('#eRole', m).value }) }) });
          closeModal(); toast('Saved');
          if (me) { S.info = await api('/api/core/info'); $('#meName').textContent = S.info.user.name; if ($('#meDot')) $('#meDot').textContent = S.info.user.name[0]; }
          usersSettings(box);
        } catch (e) { toast(/UNIQUE/.test(e.message) ? 'That sign-in name is taken' : esc(e.message)); }
      };
      $('#eName', m).focus();
    });
    $$('[data-reset]').forEach((b) => b.onclick = async () => { const p = prompt('New password for this person'); if (!p) return; try { await api(`/api/core/users/${b.dataset.reset}`, { method: 'PUT', body: JSON.stringify({ password: p }) }); toast('Password set'); } catch (e) { toast(esc(e.message)); } });
  }

  async function gamesSettings(box) {
    const dc = isAdmin() ? await api('/api/party/discord').catch(() => ({})) : {};
    const [loc, st, bios, imgs] = await Promise.all([api('/api/arcade/locations'), api('/api/arcade/status'), api('/api/arcade/bios'), api('/api/arcade/images').catch(() => ({ helper: false, images: [] }))]);
    if (!S.systems.length) await loadSystems();
    const ps2 = isAdmin() && S.byId.ps2?.stream ? await api('/api/stream/ps2/bios').catch(() => null) : null;
    const streams = isAdmin() ? await api('/api/stream').catch(() => []) : [];
    const igdb = isAdmin() ? await api('/api/arcade/igdb').catch(() => null) : null;
    S.cache.master = loc.master;
    if (!S.systems.length) await loadSystems();
    const groups = {};
    for (const u of st.scan.unsorted || []) { const k = u.root + '|' + u.folder; (groups[k] = groups[k] || { ...u, files: [] }).files.push(u.path.split('/').pop()); }
    const sysOptions = S.systems.slice().sort((a, b) => a.name.localeCompare(b.name)).map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join('');
    const admin = isAdmin();
    box.innerHTML = `<div class="settings">
      <div class="panel"><h3>Master games folder</h3>
        <div class="tip">One folder per system lives here — drop ROMs or zips in and they’re added automatically. Art, game info, saves and BIOS files are kept in its <code>_JD</code> folder.</div>
        <div class="li" style="margin-top:10px"><span class="state ok">MASTER</span><div class="grow"><code>${esc(loc.master)}</code></div>${admin ? `<button class="btn small nav" id="chMaster">${icon(I.folder)}Change…</button>` : ''}</div>
        <div class="field"><button class="btn small nav" id="rescan">${icon(I.refresh)}Scan now</button><span class="tip" id="scanState">${st.scan.running ? `Scanning… ${st.scan.files} files` : st.scan.finishedAt ? `Last scan ${ago(st.scan.finishedAt)} · ${plural(st.scan.games, 'game')}` : ''}</span></div></div>

      <div class="panel"><h3>Other game locations</h3>
        <div class="tip">Games you keep somewhere else — another drive, the NAS, a mounted Raspberry Pi image. JD links each one into the right system folder; nothing is copied or moved.</div>
        <div class="list" style="margin-top:10px">${loc.locations.length ? loc.locations.map((l) => `<div class="li"><span class="state ${l.online ? 'ok' : 'bad'}">${l.online ? 'ONLINE' : 'OFFLINE'}</span>
          <div class="grow"><code>${esc(l.path)}</code><div class="tip">${plural(l.games, 'game')} · ${l.systems.map((s) => esc(S.byId[s]?.name || s)).join(', ')}${l.online ? '' : ' · <b>can\'t reach this drive — its games are hidden until it\'s back (JD checks every minute)</b>'}</div></div>
          ${admin && !l.online ? `<button class="btn small primary nav" data-recheck>Check again</button>` : ''}${admin ? `<button class="btn small nav" data-rmloc="${esc(l.path)}">${icon(I.trash)}Unlink</button>` : ''}</div>`).join('') : '<div class="tip">None yet.</div>'}</div>
        ${admin ? `<div class="field"><button class="btn small primary nav" id="addLoc">${icon(I.link)}Add a location…</button></div>` : ''}</div>

      ${admin ? `<div class="panel"><h3>Discord</h3>
        <div class="tip">Post to a Discord channel when someone opens a lobby, starts a game, a LAN party or a watch party — with a Join link. In Discord: Server Settings → Integrations → Webhooks → New Webhook → Copy Webhook URL. (Each lobby can also show your Discord voice channel — edit the lobby on Play online.)</div>
        <div class="field"><input class="inp nav" id="dcHook" placeholder="${dc.has ? 'Connected ' + esc(dc.webhook) + ' — paste to change' : 'https://discord.com/api/webhooks/…'}"><button class="btn small primary nav" id="dcSave">Save &amp; test</button>${dc.has ? '<button class="btn small nav" id="dcOff">Disconnect</button>' : ''}</div>
        ${dc.has ? `<div class="field">${[['lobbies', 'Lobby opened'], ['games', 'Game started'], ['lan', 'LAN party'], ['watch', 'Watch party']].map(([k, n]) => `<label class="switch"><input type="checkbox" class="nav" data-dc="${k}" ${dc[k] !== false ? 'checked' : ''}>${n}</label>`).join('')}</div>` : ''}</div>` : ''}

      <div class="panel"><h3>Raspberry Pi game images</h3>
        <div class="tip">RetroPie, Batocera or Recalbox <code>.img</code> / <code>.iso</code> files. JD opens the image read-only, finds the ROMs inside and sorts them by system — then either plays them from inside the image, or copies them out so the image isn’t needed anymore. A game that’s already in your collection only shows once.</div>
        ${imgs.helper ? '' : `<div class="tip" style="margin-top:8px;color:var(--warn)">One-time setup needed on the server: <code>sudo sh jd-host-setup.sh</code> in JD’s install folder.</div>`}
        <div class="list" style="margin-top:10px">${imgs.images.length ? imgs.images.map((i) => `<div class="li"><span class="state ${i.closed ? '' : i.online ? 'ok' : 'bad'}">${i.closed ? 'COPIED' : i.online ? 'OPEN' : 'CLOSED'}</span>
          <div class="grow"><code>${esc(i.image.split('/').pop())}</code><div class="tip">${i.systems.map((x) => esc(S.byId[x]?.name || x)).join(', ')}${i.copy ? ' · copied into the games folder' : ' · games play from inside the image'}</div></div>
          ${admin ? `<button class="btn small nav" data-rmimg="${esc(i.image)}">${icon(I.trash)}Remove</button>` : ''}</div>`).join('') : '<div class="tip">None yet.</div>'}</div>
        ${admin ? `<div class="field"><button class="btn small primary nav" id="addImg">Add a Pi image…</button></div>` : ''}</div>

      <div class="panel"><h3>Files that need a system ${Object.keys(groups).length ? `<span class="state warn">${st.scan.unsorted.length}</span>` : ''}</h3>
        ${Object.keys(groups).length ? `<div class="list">${Object.values(groups).map((g) => `<div class="li"><div class="grow"><code>${esc(g.folder || '(top folder)')}</code><div class="tip">${g.files.length} file${g.files.length > 1 ? 's' : ''}: ${esc(g.files.slice(0, 3).join(', '))}${g.files.length > 3 ? '…' : ''}</div></div>
          <select class="inp nav" data-rule-root="${esc(g.root)}" data-rule-folder="${esc(g.folder)}" ${admin ? '' : 'disabled'}><option value="">Choose system…</option>${sysOptions}</select></div>`).join('')}</div>` : `<div class="tip">Everything is sorted.</div>`}</div>

      <div class="panel" id="artMgr"><h3>Artwork Manager</h3>
        <div class="tip">JD finds pictures for every game in your library by its <b>title and console</b>: front cover, back cover, disc, logo, screenshots, title screen and background art. In this order: your own scraped media next to the games (Batocera, RetroPie, ES-DE, Skraper folders) → the free libretro cover sets → the game's Wikipedia article (only if it names the console) → its logo on Wikimedia Commons → IGDB (only if you add its keys). Pictures you choose yourself (game page → Edit info) are never replaced.</div>
        <div id="artStats" style="margin-top:12px"><div class="tip">Loading…</div></div>
        ${admin ? `<label class="switch" style="margin-top:10px"><input type="checkbox" class="nav" id="oneVer" ${S.info.settings.oneVersion !== false ? 'checked' : ''}>Show one version of each game (USA / Europe / Japan copies and arcade clone sets are tucked under the best one)</label>` : ''}
        ${admin ? `<label class="switch"><input type="checkbox" class="nav" id="artAuto">Find missing artwork automatically (after scans, and every 6 hours; games still missing a cover are retried after 1, 2, 4… days)</label>
        <div class="field"><button class="btn small primary nav" id="artScan">Scan my entire library</button><button class="btn small nav" id="artRefresh">Refresh artwork</button></div>
        <div class="tip">“Scan” looks up new games and every game still missing a cover. “Refresh” looks at every game again (your own picks stay).</div>` : ''}
        <div class="tip" id="scrapeState" style="margin-top:6px"></div></div>

      ${admin && igdb ? `<div class="panel"><h3>Covers &amp; game info: IGDB ${igdb.clientId && igdb.hasSecret ? '<span class="state ok">ON</span>' : ''}</h3>
        <div class="tip">Covers, screenshots and details for every console — especially newer ones (Xbox 360, PS3) the free cover sets barely cover. Free:</div>
        <ol class="steps"><li>Go to <b>dev.twitch.tv/console</b> and sign in (a free Twitch account; turn on two-factor if it asks).</li>
          <li><b>Register Your Application</b>: any name (e.g. “JD Media Server”), OAuth Redirect URL <code>http://localhost</code>, Category <b>Application Integration</b>, Client Type <b>Confidential</b>.</li>
          <li>Open it, copy the <b>Client ID</b>, press <b>New Secret</b> and copy the <b>Client Secret</b>. Paste both here.</li></ol>
        <div class="field"><input class="inp nav" id="igId" placeholder="Client ID" value="${esc(igdb.clientId)}"></div>
        <div class="field"><input class="inp nav" id="igSec" type="password" placeholder="${igdb.hasSecret ? 'Client Secret (saved — leave empty to keep)' : 'Client Secret'}"><button class="btn small primary nav" id="igSave">Save &amp; test</button></div>
        <div class="tip">Data and images from <b>IGDB.com</b>.</div></div>` : ''}
      <div class="panel"><h3>BIOS files</h3>
        <div class="tip" style="margin-bottom:10px">A few systems need a BIOS from your own console. They live in <code>_JD/bios</code>. BIOS files inside Pi images and RetroPie / Batocera folders you add are picked up automatically, including PS2 BIOS files and the PS3 system software (found by what's inside them, whatever they're named). Scanning your games also picks up any <code>bios</code> folder inside your game folders.</div>
        ${admin ? `<div class="field" style="margin-bottom:10px"><button class="btn small primary nav" id="biosScan">${icon(I.folder)}Find BIOS files in a folder…</button><span class="tip">A Pi image's BIOS folder, an extracted image, or a folder on your NAS (SMB shares mounted on the server show up as network drives).</span></div>` : ''}
        <div class="list">${bios.map((b) => { const have = b.files.some((f) => f.present), req = b.files.some((f) => f.required), used = b.games > 0;
          const st = have ? ['ok', 'OK'] : used && req ? ['bad', 'MISSING'] : used ? ['warn', 'OPTIONAL'] : ['', 'NO GAMES'];
          return `<div class="li" style="${!used && !have ? 'opacity:.6' : ''}"><span class="state ${st[0]}">${st[1]}</span>
          <div class="grow"><b>${esc(b.name)}</b> <span class="tip">${used ? `${b.games} game${b.games === 1 ? '' : 's'} in your library` : 'no games yet'}</span><div class="tip">${b.files.map((f) => `${esc(f.file)}${f.present ? ' ✓' : ''}${f.note ? ` <i>(${esc(f.note)})</i>` : ''}`).join(' · ')}</div></div>
          ${admin ? (b.id === 'ps2' ? `<button class="btn small nav" id="ps2Up2">${icon(I.upload)}Upload</button>` : `<button class="btn small nav" data-bios="${esc(b.files[0].file)}">${icon(I.upload)}Upload</button>`) : ''}</div>`; }).join('')}</div>
        <input type="file" id="biosFile" hidden></div>
      ${admin ? `<div class="panel"><h3>Streamed consoles</h3><div class="tip">Heavy consoles run on this server and stream into JD (Radeon video encoding). Turn one on with <code>sudo ./setup.sh gc x360 ps3</code> (gc = GameCube and Wii) in JD's <code>streaming</code> folder.</div>
        <div class="list">${streams.map((p) => `<div class="li"><span class="state ${p.ready ? 'ok' : 'warn'}">${p.ready ? 'READY' : 'OFF'}</span><div class="grow"><b>${esc(p.name)}</b><div class="tip">${p.playing ? `Playing ${esc(p.playing.title)} (${esc(p.playing.by)})` : p.id === 'ps3' && p.ready && !p.firmware ? 'Needs the PS3 system software: download PS3UPDAT.PUP from playstation.com and put it in _JD/bios' : p.ready ? 'Ready — press Play on a game' : 'Not started'}</div></div></div>`).join('')}</div></div>` : ''}
      ${admin && ps2 ? `<div class="panel"><h3>PlayStation 2 streaming</h3>
        <div class="tip" style="margin-bottom:10px">PS2 games run on the server and stream to the browser. PCSX2 needs a PS2 BIOS dumped from your own console (4 MB <code>.bin</code>). JD reads the version and region inside each file; choose the one to use.</div>
        <div class="list">${ps2.files.length ? ps2.files.map((b) => `<div class="li"><span class="state ${b.file === ps2.chosen ? 'ok' : ''}">${b.file === ps2.chosen ? 'IN USE' : 'FOUND'}</span>
          <div class="grow"><b>${esc(b.file)}</b><div class="tip">Version ${esc(b.version)} · ${esc(b.region)} · ${esc(b.date)}${b.console === 'devkit' ? ' · devkit' : ''}</div></div>
          ${b.file === ps2.chosen ? '' : `<button class="btn small nav" data-ps2bios="${esc(b.file)}">Use this</button>`}</div>`).join('') : `<div class="li"><span class="state warn">NONE</span><div class="grow">No PS2 BIOS in <code>_JD/bios</code> yet</div></div>`}</div>
        <div class="field" style="margin-top:10px"><button class="btn small nav" id="ps2Up">${icon(I.upload)}Add a PS2 BIOS</button></div>
        <input type="file" id="ps2File" accept=".bin" hidden></div>` : ''}
    </div>`;
    if ($('#biosScan')) $('#biosScan').onclick = () => window.JDMedia.folderBrowser('Find BIOS files', 'Pick the folder to look through — JD checks it and the folders inside it, and copies any BIOS it recognises into <code>_JD/bios</code>. Your originals aren’t changed.', async (p) => {
      const r = await api('/api/arcade/bios/scan', { method: 'POST', body: JSON.stringify({ path: p }) });
      closeModal();
      toast(r.got.length ? `Added ${r.got.length} BIOS file${r.got.length > 1 ? 's' : ''}: ${esc(r.got.join(', '))}` : r.already.length ? `Already have ${esc(r.already.join(', '))}` : `No BIOS files found (${r.looked} files checked)`, 8000);
      settingsPage('games');
    });
    $$('[data-ps2bios]').forEach((b) => b.onclick = async () => { try { const r = await api('/api/stream/ps2/bios', { method: 'PUT', body: JSON.stringify({ file: b.dataset.ps2bios }) }); toast(`PS2 BIOS set: ${esc(r.version)} ${esc(r.region)}`); settingsPage('games'); } catch (e) { toast(esc(e.message), 7000); } });
    if ($('#igSave')) $('#igSave').onclick = async () => { try { const r = await api('/api/arcade/igdb', { method: 'PUT', body: JSON.stringify({ clientId: $('#igId').value.trim(), clientSecret: $('#igSec').value.trim() }) }); toast(r.off ? 'IGDB turned off' : `IGDB works (found “${esc(r.test)}”) — fetching missing covers now`, 6000); settingsPage('games'); } catch (e) { toast(esc(e.message), 7000); } };
    if ($('#ps2Up2')) $('#ps2Up2').onclick = () => { const f = $('#ps2File') || Object.assign(document.createElement('input'), { type: 'file', accept: '.bin' }); f.onchange = async () => { const file = f.files[0]; if (!file) return; const r = await fetch(`/api/stream/ps2/bios/upload?name=${encodeURIComponent(file.name)}`, { method: 'PUT', body: file }); const j = await r.json(); toast(r.ok ? `Added ${esc(j.file)} (${esc(j.version)} ${esc(j.region)})` : esc(j.error), 6000); settingsPage('games'); }; f.click(); };
    if ($('#ps2Up')) $('#ps2Up').onclick = () => { const f = $('#ps2File'); f.onchange = async () => { const file = f.files[0]; if (!file) return; const r = await fetch(`/api/stream/ps2/bios/upload?name=${encodeURIComponent(file.name)}`, { method: 'PUT', body: file }); const j = await r.json(); toast(r.ok ? `Added ${esc(j.file)} (${esc(j.version)} ${esc(j.region)})` : esc(j.error), 6000); settingsPage('games'); }; f.click(); };
    $('#rescan').onclick = async () => { await api('/api/arcade/scan', { method: 'POST', body: '{}' }); toast('Scanning…'); waitScan(); };
    if ($('#chMaster')) $('#chMaster').onclick = () => folderPicker('Choose the master games folder', 'This folder gets one sub-folder per system plus _JD. Art, info and saves move with it; your old folder is kept as a linked location.', async (p) => {
      await api('/api/arcade/master', { method: 'POST', body: JSON.stringify({ path: p }) }); toast('Master folder changed'); settingsPage('games');
    }, true);
    if ($('#addLoc')) $('#addLoc').onclick = () => folderPicker('Add games', 'Pick a folder of games for one system (choose the system), or a folder of system folders — like a RetroPie/Batocera “roms” folder or a mounted Pi image. Cover art and game info are fetched automatically either way.', async (p, sys, copy) => {
      const r = await api('/api/arcade/locations', { method: 'POST', body: JSON.stringify({ path: p, system: sys || 'auto', copy }) });
      const names = [...new Set(r.links.map((l) => S.byId[l.system]?.name))].join(', ');
      if (copy) { toast(`Copying ${names} into JD’s games folder…`, 5000); copyPoll(); }
      else toast(`Linked ${plural(r.links.length, 'folder')}: ${names}`, 6000);
      settingsPage('games');
    });
    if ($('#addImg')) $('#addImg').onclick = () => imagePicker();
    if ($('#dcSave')) $('#dcSave').onclick = async () => { try { await api('/api/party/discord', { method: 'PUT', body: JSON.stringify({ webhook: $('#dcHook').value.trim(), test: true }) }); toast('Saved — check your Discord channel for a test message'); settingsPage('games'); } catch (e) { toast(esc(e.message), 8000); } };
    if ($('#dcOff')) $('#dcOff').onclick = async () => { await api('/api/party/discord', { method: 'PUT', body: JSON.stringify({ webhook: '' }) }); settingsPage('games'); };
    $$('[data-dc]').forEach((b) => b.onchange = () => api('/api/party/discord', { method: 'PUT', body: JSON.stringify({ [b.dataset.dc]: b.checked }) }));
    $$('[data-rmimg]').forEach((b) => b.onclick = async () => { if (!confirm('Remove this image from JD? Games copied out of it stay.')) return; await api('/api/arcade/images', { method: 'DELETE', body: JSON.stringify({ path: b.dataset.rmimg }) }); settingsPage('games'); });
    $$('[data-rmloc]').forEach((b) => b.onclick = async () => { await api('/api/arcade/locations', { method: 'DELETE', body: JSON.stringify({ path: b.dataset.rmloc }) }); settingsPage('games'); });
    $$('[data-rule-root]').forEach((s) => s.onchange = async () => { if (!s.value) return; await api('/api/arcade/folder-rule', { method: 'POST', body: JSON.stringify({ root: s.dataset.ruleRoot, folder: s.dataset.ruleFolder, system: s.value }) }); toast(`Sorting as ${esc(S.byId[s.value].name)}…`); waitScan(); });
    $$('[data-bios]').forEach((b) => b.onclick = () => { const f = $('#biosFile'); f.value = ''; f.onchange = async () => { const file = f.files[0]; if (!file) return; const want = b.dataset.bios, name = want && /\.pup$/i.test(want) ? want : file.name; toast(`Uploading ${esc(file.name)}…`, 4000); const r = await fetch(`/api/arcade/bios?name=${encodeURIComponent(name)}`, { method: 'PUT', body: file, headers: { 'Content-Type': 'application/octet-stream' } }); const j = await r.json(); toast(r.ok ? `BIOS saved: ${esc(file.name)}` : esc(j.error), 5000); settingsPage('games'); }; f.click(); });
    $$('[data-recheck]').forEach((b) => b.onclick = async () => { b.disabled = true; b.textContent = 'Checking…'; try { await api('/api/arcade/scan', { method: 'POST' }); } catch {} setTimeout(() => settingsPage('games'), 3000); });
    if ($('#oneVer')) $('#oneVer').onchange = async (e) => { await api('/api/core/settings', { method: 'PUT', body: JSON.stringify({ oneVersion: e.target.checked }) }); S.info.settings.oneVersion = e.target.checked; toast(e.target.checked ? 'Showing one version of each game' : 'Showing every version'); };
    if ($('#artScan')) { $('#artScan').onclick = () => artRun('scan'); $('#artRefresh').onclick = () => artRun('refresh'); $('#artAuto').onchange = async (e) => { await api('/api/arcade/artwork/auto', { method: 'PUT', body: JSON.stringify({ on: e.target.checked }) }); toast(e.target.checked ? 'Missing artwork will be found automatically' : 'Automatic artwork off'); }; }
    artPoll();
  }
  function imagePicker(startPath, preHow) {
    let how = preHow || 'link', chosen = null;
    const m = modal(`<h2>Add a Raspberry Pi image</h2><div class="tip">Click the folders to find the .img or .iso on the server, then click the file. Or send one from this computer:</div>
      <div class="field"><button class="btn small nav" id="ipUpBtn">⬆ Upload from this computer…</button><input type="file" id="ipFile" accept=".img,.iso" hidden><span class="tip" id="ipUpSt"></span></div>
      <div class="browser"><div class="path" id="ipPath"></div><div class="dirs" id="ipDirs"></div></div>
      <div class="field"><label class="tip" style="width:100%">The games should…</label><div class="seg" id="ipHow"><button class="nav on" data-how="link">Stay inside the image</button><button class="nav" data-how="copy">Be copied out into JD’s games folder</button></div></div>
      <div class="actions"><button class="btn primary nav" id="ipOpen" disabled>Open image</button><button class="btn nav" data-close>Cancel</button></div>`);
    if (how === 'copy') $$('#ipHow button', m).forEach((x) => x.classList.toggle('on', x.dataset.how === 'copy'));
    $('#ipUpBtn', m).onclick = () => $('#ipFile', m).click();
    $('#ipFile', m).onchange = () => {
      const f = $('#ipFile', m).files[0]; if (!f) return;
      const x = new XMLHttpRequest();
      x.open('PUT', `/api/arcade/images/upload?name=${encodeURIComponent(f.name)}`);
      x.upload.onprogress = (e) => { $('#ipUpSt', m).textContent = `Uploading ${f.name} — ${Math.round((e.loaded / e.total) * 100)}%`; };
      x.onload = () => {
        let r = {}; try { r = JSON.parse(x.responseText); } catch {}
        if (x.status !== 200) { $('#ipUpSt', m).textContent = r.error || (x.status === 413 ? 'Too big for the web address — open JD at http://<server-ip>:8484 to upload big images' : 'Upload failed'); return; }
        chosen = r.path; $('#ipUpSt', m).textContent = `✓ ${f.name} uploaded — press Open image`; $('#ipOpen', m).disabled = false;
      };
      x.onerror = () => { $('#ipUpSt', m).textContent = 'Upload failed'; };
      x.send(f);
    };
    $('#ipOpen', m).onclick = async () => {
      if (!chosen) return;
      const b = $('#ipOpen', m); b.disabled = true; b.textContent = 'Opening…';
      try {
        const res = await api('/api/arcade/images', { method: 'POST', body: JSON.stringify({ path: chosen, copy: how === 'copy' }) });
        closeModal();
        const names = res.systems.map((x) => S.byId[x]?.name || x).join(', ');
        toast(how === 'copy' ? `Copying games out of the image: ${esc(names)}` : `Added from the image: ${esc(names)}`, 6000);
        if (res.bios?.length) setTimeout(() => toast(`Found BIOS files in the image: ${esc(res.bios.join(', '))}`, 7000), 1500);
        if (how === 'copy') copyPoll();
        settingsPage('games');
      } catch (e) { b.disabled = false; b.textContent = 'Open image'; toast(esc(e.message), 9000); }
    };
    $$('#ipHow button', m).forEach((b) => b.onclick = () => { how = b.dataset.how; $$('#ipHow button', m).forEach((x) => x.classList.toggle('on', x === b)); });
    const go = async (p) => {
      try {
        const r = await api(`/api/arcade/images/browse?path=${encodeURIComponent(p)}`);
        $('#ipPath', m).innerHTML = r.path ? `${r.parent !== null ? '<button class="chip nav" id="ipUp">Up</button>' : ''}<code>${esc(r.path)}</code>` : '<span class="tip">Pick a starting place</span>';
        $('#ipDirs', m).innerHTML = (r.images || []).map((f) => `<button class="dir nav img${chosen === f.path ? ' on' : ''}" data-img="${esc(f.path)}" ${f.packed ? 'disabled title="Unpack it on the server first"' : ''}>💾<span>${esc(f.name)}</span><span class="sysmark">${f.packed ? 'compressed — unpack it first' : fmtSize(f.size)}</span></button>`).join('') + r.dirs.map((d) => `<button class="dir nav" data-p="${esc(d.path)}">${icon(I.folder)}<span>${esc(d.name)}</span>${d.drive ? `<span class="sysmark">${d.network ? 'network drive' : fmtSize(d.size) + ' drive'}</span>` : ''}</button>`).join('');
        $$('[data-p]', m).forEach((b) => b.onclick = () => go(b.dataset.p));
        $$('[data-img]', m).forEach((b) => b.onclick = () => { chosen = b.dataset.img; $$('[data-img]', m).forEach((x) => x.classList.toggle('on', x === b)); $('#ipOpen', m).disabled = false; });
        if ($('#ipUp', m)) $('#ipUp', m).onclick = () => go(r.parent);
      } catch (e) { toast(esc(e.message)); }
    };
    go(startPath || '');
  }
  async function copyPoll() {
    const t = toast(`<span id="cpT">Copying…</span><div class="progress"><i id="cpP"></i></div>`, 24 * 3600e3);
    for (;;) {
      await new Promise((r) => setTimeout(r, 1000));
      const c = (await api('/api/arcade/status')).copy;
      const pct = c.totalBytes ? c.bytes / c.totalBytes * 100 : 0;
      if ($('#cpT')) $('#cpT').textContent = c.running ? `Copying ${c.files} of ${c.totalFiles} files · ${fmtSize(c.bytes)} of ${fmtSize(c.totalBytes)}` : '';
      if ($('#cpP')) $('#cpP').style.width = pct.toFixed(1) + '%';
      if (!c.running) { t.remove(); toast(c.error ? `Copy stopped: ${esc(c.error)}` : `Copied ${plural(c.files, 'file')} — adding them and fetching art`, 6000); waitScan(); return; }
    }
  }
  async function artRun(mode) { try { await api('/api/arcade/artwork/scan', { method: 'POST', body: JSON.stringify({ mode }) }); toast(mode === 'refresh' ? 'Refreshing artwork for every game…' : 'Scanning your library for artwork…'); artPoll(); } catch (e) { toast(esc(e.message), 6000); } }
  let artT = 0;
  async function artPoll() {
    clearTimeout(artT);
    const box = $('#artStats'); if (!box) return;
    let a; try { a = await api('/api/arcade/artwork'); } catch { return; }
    if (!document.body.contains(box)) return;
    const r = a.run, pct = (n, d) => (d ? Math.round((n / d) * 100) : 0);
    const tile = (n, label, cls = '') => `<div class="li" style="flex-direction:column;align-items:flex-start;gap:2px;min-width:120px;flex:1"><b style="font-size:1.4em" class="${cls}">${n}</b><span class="tip">${label}</span></div>`;
    box.innerHTML = `${r.running ? `<div class="tip"><b>${r.mode === 'refresh' ? 'Refreshing' : 'Scanning'}… ${r.done} of ${r.total} games</b>${r.current ? ' — ' + esc(r.current) : ''}</div>
        <div style="height:10px;border-radius:6px;background:var(--glass);overflow:hidden;margin:6px 0 10px"><div style="height:100%;width:${pct(r.done, r.total)}%;background:var(--accent);transition:width .4s"></div></div>` : r.finishedAt && r.total ? `<div class="tip" style="margin-bottom:8px">Last run ${new Date(r.finishedAt).toLocaleString()}: ${r.done} games looked at — ${r.art} with a cover, ${r.missing} still missing${r.failed ? `, ${r.failed} errors` : ''}${r.error ? ` (${esc(r.error)})` : ''}</div>` : ''}
      <div style="display:flex;flex-wrap:wrap;gap:8px">${tile(a.total, 'games in your library')}${tile(a.scanned, 'scanned')}${tile(a.withCover, 'have a front cover', 'ok')}${tile(a.missing, 'still missing a cover', a.missing ? 'warn' : '')}${tile(a.failed, 'searched, nothing found yet', a.failed ? 'bad' : '')}</div>
      <div class="tip" style="margin-top:8px">Also found: ${a.back} back covers · ${a.disc} discs · ${a.logo} logos · ${a.snap} screenshots · ${a.fanart} backgrounds${a.internet ? '' : ' · <b>Internet is off in Settings → General: only your own media folders are used</b>'}</div>
      ${a.missingList.length ? `<details style="margin-top:8px"><summary class="tip">Games still missing a cover (${a.missing})</summary><div class="list" style="margin-top:6px;max-height:260px;overflow:auto">${a.missingList.map((g) => `<a class="li nav" href="#/game/${g.id}"><span class="grow">${esc(g.title)} <span class="tip">${esc(S.byId[g.system]?.name || g.system)}</span></span><span class="tip">${g.tries ? `tried ${g.tries}×` : 'not searched yet'}</span></a>`).join('')}</div></details>` : ''}`;
    if ($('#artAuto')) $('#artAuto').checked = a.auto;
    if ($('#artScan')) { $('#artScan').disabled = r.running; $('#artRefresh').disabled = r.running; }
    if (r.running) artT = setTimeout(artPoll, 1500);
  }
  async function scrape(force) { try { await api('/api/arcade/scrape', { method: 'POST', body: JSON.stringify({ force }) }); scrapePoll(); } catch (e) { toast(esc(e.message)); } }
  async function scrapePoll(once) {
    const el = $('#scrapeState'); if (!el) return;
    const st = (await api('/api/arcade/status')).scrape;
    el.textContent = st.running ? `Looking up ${st.done}/${st.total}… ${st.current}` : st.finishedAt ? `Last run: ${st.matched} of ${st.total} matched, ${st.art} covers${st.error ? ' — ' + st.error : ''}` : '';
    if (st.running) setTimeout(scrapePoll, 1200);
  }
  // Folder browser (server folders)
  function folderPicker(title, tip, onPick, masterMode) {
    let cur = '';
    const m = modal(`<h2>${esc(title)}</h2><div class="tip">${esc(tip)}</div><div class="browser"><div class="path" id="fbPath"></div><div class="dirs" id="fbDirs"></div></div>
      <div class="field" ${masterMode ? 'hidden' : ''}><label class="tip" style="width:100%">The games should…</label><div class="seg" id="fbHow"><button class="nav on" data-how="link">Stay where they are (link)</button><button class="nav" data-how="copy">Be copied into JD’s games folder</button></div></div>
      <div class="field" id="fbSysRow" ${masterMode ? 'hidden' : ''}><label class="tip" style="width:100%">These games are for…</label><select class="inp nav" id="fbSys"><option value="">Work it out (system folders inside)</option>${S.systems.slice().sort((a, b) => a.name.localeCompare(b.name)).map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join('')}</select></div>
      <div class="actions"><button class="btn primary nav" id="fbPick" disabled>Use this folder</button><button class="btn nav" data-close>Cancel</button></div>`);
    const go = async (p) => {
      try {
        const r = await api(`/api/arcade/${masterMode ? '' : 'images/'}browse?path=${encodeURIComponent(p)}`);
        cur = r.path;
        $('#fbPath', m).innerHTML = r.path ? `${r.parent !== null ? `<button class="chip nav" id="fbUp">${icon(I.back)}Up</button>` : ''}<code>${esc(r.path)}</code>${r.gameFiles ? `<span class="state ok">${r.gameFiles} game files here</span>` : ''}${r.guess?.kind === 'collection' ? `<span class="state ok">${r.guess.systems.length} system folders</span>` : r.guess?.kind === 'system' ? `<span class="state ok">${esc(S.byId[r.guess.system]?.name)}</span>` : ''}` : '<span class="tip">Pick a starting place</span>';
        $('#fbDirs', m).innerHTML = (r.images || []).map((f) => `<button class="dir nav img" data-fimg="${esc(f.path)}" ${f.packed ? 'disabled' : ''}>💾<span>${esc(f.name)}</span><span class="sysmark">${f.packed ? 'compressed — unpack it first' : 'Pi image · ' + fmtSize(f.size)}</span></button>`).join('') + r.dirs.map((d) => `<button class="dir nav" data-p="${esc(d.path)}">${icon(I.folder)}<span>${esc(d.name)}</span>${d.system ? `<span class="sysmark">${esc(S.byId[d.system]?.name)}</span>` : ''}${d.drive ? `<span class="sysmark">${d.network ? 'network drive' : fmtSize(d.size) + ' drive'}</span>` : ''}</button>`).join('') || '<div class="tip" style="padding:12px">No folders inside.</div>';
        $$('#fbDirs .dir[data-p]', m).forEach((b) => b.onclick = () => go(b.dataset.p));
        $$('#fbDirs [data-fimg]', m).forEach((b) => b.onclick = () => { const dir = r.path; closeModal(); imagePicker(dir, how); });
        if ($('#fbUp', m)) $('#fbUp', m).onclick = () => go(r.parent);
        $('#fbPick', m).disabled = !r.path;
        if (r.guess?.kind === 'system' && $('#fbSys', m)) $('#fbSys', m).value = r.guess.system;
      } catch (e) { toast(esc(e.message)); }
    };
    let how = 'link';
    $$('#fbHow button', m).forEach((b) => b.onclick = () => { how = b.dataset.how; $$('#fbHow button', m).forEach((x) => x.classList.toggle('on', x === b)); });
    $('#fbPick', m).onclick = async () => { try { await onPick(cur, $('#fbSys', m)?.value, how === 'copy'); closeModal(); } catch (e) { toast(esc(e.message), 6000); } };
    go('');
  }
  async function waitScan() {
    for (let k = 0; k < 600; k++) {
      await new Promise((r) => setTimeout(r, 1000));
      const st = (await api('/api/arcade/status')).scan;
      if (!st.running) { toast(`Scan done — ${plural(st.games, 'game')}${st.unsorted.length ? `, ${st.unsorted.length} need a system` : ''}`); route(); return st; }
    }
  }

  // ================= SEARCH / LISTS =================
  let qT;
  // On a console's page the search box looks in that console first; one tap widens it to everything
  const scopeSys = () => (location.hash.match(/^#\/(?:system|sys-search)\/(\w+)/) || [])[1] || (location.hash.startsWith('#/systems') ? S.sysFront : null) || null;
  $('#q').addEventListener('input', (e) => { clearTimeout(qT); qT = setTimeout(() => {
    const v = e.target.value.trim(), sys = scopeSys();
    location.hash = v ? (sys ? `#/sys-search/${sys}/${encodeURIComponent(v)}` : `#/search/${encodeURIComponent(v)}`) : sys ? `#/system/${sys}` : '#/';
  }, 300); });

  // ================= UPLOAD (drop-in) =================
  let uploadSystem = null;
  function uploadOne(file, system, onp) {
    return new Promise((resolve, reject) => {
      const x = new XMLHttpRequest();
      x.open('PUT', `/api/arcade/upload?name=${encodeURIComponent(file.name)}${system ? `&system=${system}` : ''}`);
      x.upload.onprogress = (e) => onp(e.loaded / e.total);
      x.onload = () => (x.status < 300 ? resolve(JSON.parse(x.responseText)) : reject(new Error(x.responseText)));
      x.onerror = () => reject(new Error('Upload failed'));
      x.send(file);
    });
  }
  async function uploadFiles(files) {
    files = [...files].filter((f) => f.size > 0);
    if (!files.length) return;
    const t = toast(`<span id="upT">Adding ${plural(files.length, 'file')}…</span><div class="progress"><i id="upP"></i></div>`, 600000);
    const sys = uploadSystem; uploadSystem = null;
    const placed = {}; let unsorted = 0;
    for (let k = 0; k < files.length; k++) {
      $('#upT').textContent = `Adding ${k + 1} of ${files.length}: ${files[k].name}`;
      try { const r = await uploadOne(files[k], sys, (p) => { $('#upP').style.width = ((k + p) / files.length * 100).toFixed(1) + '%'; }); if (r.system) placed[r.system] = (placed[r.system] || 0) + 1; else unsorted++; }
      catch { toast(`Couldn’t add ${esc(files[k].name)}`); }
    }
    await api('/api/arcade/upload/done', { method: 'POST' });
    t.remove();
    toast(`Added ${Object.entries(placed).map(([s, n]) => `${n} ${esc(S.byId[s]?.name || s)}`).join(', ') || 'nothing'}${unsorted ? ` · ${unsorted} need a system (Settings → Games)` : ''}. Fetching art…`, 6000);
    await waitScan();
  }
  $('#addBtn').onclick = () => { uploadSystem = location.hash.match(/#\/system\/(\w+)/)?.[1] || null; $('#file').click(); };
  $('#file').onchange = (e) => { uploadFiles(e.target.files); e.target.value = ''; };
  let dragN = 0;
  window.addEventListener('dragenter', (e) => { if ([...e.dataTransfer.types].includes('Files')) { dragN++; $('#drop').classList.add('on'); } });
  window.addEventListener('dragleave', () => { if (--dragN <= 0) { dragN = 0; $('#drop').classList.remove('on'); } });
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => { e.preventDefault(); dragN = 0; $('#drop').classList.remove('on'); uploadSystem = location.hash.match(/#\/system\/(\w+)/)?.[1] || null; uploadFiles(e.dataTransfer.files); });

  $('#meBtn').onclick = async () => { await api('/api/core/logout', { method: 'POST' }); location.href = '/login'; };

  // ---------- controller shortcuts ----------
  document.addEventListener('nav:back', () => {
    if ($('#modal')) return closeModal();
    if (window.JDMedia?.back?.()) return;
    if (location.hash && location.hash !== '#/') history.back();
  });
  // Home: the Home key, the controller's Guide button, or Select + Start
  document.addEventListener('nav:home', () => { if (window.JDMedia?.back?.()) {} closeModal(); location.hash = '#/'; });
  document.addEventListener('nav:favorite', async () => {
    const id = document.activeElement?.dataset?.id || location.hash.match(/#\/game\/(\d+)/)?.[1];
    if (!id) return;
    const g = await api(`/api/arcade/games/${id}/favorite`, { method: 'POST' });
    toast(g.favorite ? `★ ${esc(g.title)} added to favorites` : `${esc(g.title)} removed from favorites`);
  });
  document.addEventListener('nav:start', () => { const m = location.hash.match(/#\/game\/(\d+)/); if (m && !$('#playBtn')?.disabled) $('#playBtn').click(); });
  function cycle(dir) {
    const m = location.hash.match(/#\/system\/(\w+)/); if (!m) return;
    const list = S.systems.filter((s) => s.games).sort((a, b) => a.year - b.year);
    const k = list.findIndex((s) => s.id === m[1]);
    location.hash = `#/system/${list[(k + dir + list.length) % list.length].id}`;
  }
  document.addEventListener('nav:prev', () => cycle(-1));
  document.addEventListener('nav:next', () => cycle(1));

  // shared with media.js (Videos, Live TV, Streaming, Photos)
  window.JD = { S, api, toast, modal, closeModal, esc, icon, I, $, $$, view, setCrumbs, backdrop, backdropSoon, setGlow, isAdmin, fmtSize, ago, plural, settingsPage };

  // ================= ROUTER =================
  async function route() {
    const h = location.hash || '#/';
    let m;
    closeModal();
    if (B) { B.off?.(); B = null; } document.body.classList.remove('browsing');
    if (!h.startsWith('#/search') && !h.startsWith('#/sys-search')) $('#q').value = '';
    { const sys = (h.match(/^#\/(?:system|sys-search)\/(\w+)/) || [])[1]; $('#q').placeholder = sys && S.byId[sys] ? `Search ${S.byId[sys].name} games…` : 'Search movies, shows, channels, games…'; }
    document.body.dataset.page = h.split('/')[1] || 'home';
    $('#addBtn').hidden = !/^#\/(arcade|system|systems|categories|cat|list|players|game|settings\/games)?(\/|$)/.test(h.replace(/^#?\/?$/, '#/'));
    window.JDMedia && window.JDMedia.leave && window.JDMedia.leave();
    D3.leave();
    try {
      if ((m = h.match(/^#\/game\/(\d+)/))) return await gamePage(m[1]);
      if ((m = h.match(/^#\/system\/(\w+)/))) return await systemPage(m[1]);
      if ((m = h.match(/^#\/players\/(\d)(?:\/(.+))?/))) return await playersPage(Number(m[1]), m[2] ? decodeURIComponent(m[2]) : null);
      if ((m = h.match(/^#\/cat\/(.+)/))) { const c = decodeURIComponent(m[1]); if (compact()) return await browsePage(null, c, [['Arcade', '#/arcade'], ['Categories', '']]); return await listPage('c:' + c, c, `/api/arcade/games?category=${encodeURIComponent(c)}`, [['Arcade', '#/arcade'], ['Categories', '#/categories'], [c, '']]); }
      if ((m = h.match(/^#\/list\/(\w+)/))) {
        const k = m[1], map = { fav: ['Favorites', 'fav=1'], recent: ['Recently played', 'recent=1'], vertical: ['Vertical games', 'vertical=1'] };
        const [t, q] = map[k] || map.fav;
        if (compact()) return await browsePage(null, k, [['Arcade', '#/arcade'], [t, '']]);
        return await listPage('l:' + k, t, `/api/arcade/games?${q}`, [['Arcade', '#/arcade'], [t, '']]);
      }
      if ((m = h.match(/^#\/search\/(.+)/))) { const q = decodeURIComponent(m[1]); if ($('#q').value !== q) $('#q').value = q; return await window.JDMedia.search(q); }
      if ((m = h.match(/^#\/sys-search\/(\w+)\/(.+)/))) {
        const sid = m[1], q = decodeURIComponent(m[2]), sn = S.byId[sid]?.name || sid;
        if ($('#q').value !== q) $('#q').value = q;
        return await listPage('ss:' + sid + q, `${sn} games matching “${q}”`, `/api/arcade/games?system=${sid}&q=${encodeURIComponent(q)}&limit=2000`, [['Arcade', '#/arcade'], [sn, `#/system/${sid}`], ['Search', '']],
          `<div class="libchips"><a class="chip nav on" href="#/sys-search/${sid}/${encodeURIComponent(q)}">Only ${esc(sn)}</a><a class="chip nav" href="#/search/${encodeURIComponent(q)}">Search everything</a></div>`);
      }
      if ((m = h.match(/^#\/games-search\/(.+)/))) { const q = decodeURIComponent(m[1]); return await listPage('s:' + q, `Games matching “${q}”`, `/api/arcade/games?q=${encodeURIComponent(q)}&limit=500`, [['Search', `#/search/${encodeURIComponent(q)}`], ['Games', '']]); }
      if (window.JDMedia && (await window.JDMedia.route(h)) !== false) return;
      if (h.startsWith('#/music')) return await window.JDMusic.route(h);
      if (h.startsWith('#/arcade')) return await store();
      if (h.startsWith('#/systems')) return await systemsPage();
      if (h.startsWith('#/categories')) return await categoriesPage();
      if (h.startsWith('#/online')) return await onlinePage(h.includes('join'));
      if ((m = h.match(/^#\/settings\/?(\w+)?/))) return await settingsPage(m[1]);
      return await home();
    } catch (e) { if (e.message !== 'login') view.innerHTML = `<div class="empty-state"><h2>Something went wrong</h2><p>${esc(e.message)}</p></div>`; }
  }
  // Back to a page you were on: same scroll spot, same item selected (not the top of the page)
  const spot = {};
  const keyOf = (el) => el && (el.getAttribute('href') ? 'href=' + el.getAttribute('href') : ['data-play', 'data-pid', 'data-ch', 'data-id', 'data-mem'].map((a) => el.getAttribute(a) ? `${a}=${el.getAttribute(a)}` : '').find(Boolean)) || null;
  const findKey = (k) => { if (!k) return null; const i = k.indexOf('='), a = k.slice(0, i), v = k.slice(i + 1); return [...document.querySelectorAll(`#view [${a}]`)].find((e) => e.getAttribute(a) === v) || null; };
  window.addEventListener('hashchange', (e) => {
    const old = (e.oldURL || '').split('#')[1];
    if (old != null) spot['#' + old] = { y: window.scrollY, key: keyOf(document.activeElement && document.querySelector('#view')?.contains(document.activeElement) ? document.activeElement.closest('[href],[data-play],[data-pid],[data-ch],[data-id],[data-mem]') : null) };
    const here = location.hash || '#/', back = spot[here];
    route().then(() => {
      window.JDSpine && window.JDSpine.onRoute();
      if (!back) return window.JDNav?.land();
      requestAnimationFrame(() => {
        window.scrollTo(0, back.y);
        const el = findKey(back.key);
        if (!el) return window.JDNav?.land();
        { el.focus({ preventScroll: true }); if (el.getBoundingClientRect().bottom > innerHeight || el.getBoundingClientRect().top < 0) el.scrollIntoView({ block: 'center' }); }
      });
    });
  });
  // "Still working" pill in the top bar while games are scraped or videos/photos indexed
  let busyWas = false;
  async function busyPoll() {
    let txt = '';
    try {
      const [a, m] = await Promise.all([fetch('/api/arcade/status').then((r) => r.json()), fetch('/api/media/status').then((r) => r.json())]);
      if (a.scan?.running) txt = `Finding games… ${a.scan.files || ''}`;
      else if (a.scrape?.running) txt = `Getting cover art ${a.scrape.done} / ${a.scrape.total}`;
      else if (a.copy?.running) txt = `Copying games ${a.copy.files} / ${a.copy.totalFiles}`;
      else if (m.scan?.running) txt = `${m.scan.phase}${m.scan.todo ? ` ${m.scan.done} / ${m.scan.todo}` : ''}`;
    } catch {}
    const b = $('#busy'); b.hidden = !txt; b.textContent = txt;
    if (busyWas && !txt && /^#\/(|arcade|system|systems|categories|cat|list|players)(\/|$)/.test(location.hash || '#/')) route(); // refresh to show the new art
    busyWas = !!txt;
    setTimeout(busyPoll, txt ? 3000 : 15000);
  }
  setTimeout(busyPoll, 1500);
  // Someone invited you into a server-run console game: offer to join
  const seenInv = new Set();
  async function invitePoll() {
    try {
      for (const i of await api('/api/stream/invites/mine')) {
        const k = `${i.platform}:${i.title}:${i.slot}`;
        if (seenInv.has(k) || location.pathname === '/streamplay') continue;
        seenInv.add(k);
        toast(`${esc(i.by)} invited you to ${esc(i.title)} ${i.slot ? `as Player ${i.slot}` : 'to watch'} — <a href="/streamplay?p=${i.platform}" style="color:inherit;font-weight:700">Join</a>`, 15000);
      }
    } catch {}
    setTimeout(invitePoll, 15000);
  }
  setTimeout(invitePoll, 4000);
  loadCore().then(() => window.JDSpine && window.JDSpine.apply()).then(route).then(() => { window.JDSpine && window.JDSpine.onRoute(); window.JDNav?.land(); }).catch((e) => { if (e.message !== 'login') view.innerHTML = `<div class="empty-state"><h2>Can’t reach the JD hub</h2><p>${esc(e.message)}</p></div>`; });
})();
