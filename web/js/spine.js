// JD Media Server — the side spine: a thin strip of icons on the left that opens (hover, click, or
// Left on a remote) into labels, and opens the chosen section's own list underneath it (genres,
// folders, systems…). Built from what you actually have: every library you add gets its own entry.
// Settings → General → Navigation picks Side spine (default) or Classic, per device.
(function () {
  const JD = window.JD;
  const { api, esc, $, $$ } = JD;
  const mode = () => localStorage.getItem('jd.nav') || 'spine';
  const P = {
    home: '<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
    movies: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 9h18M7 5l2 4M12 5l2 4M17 5l2 4"/>',
    tv: '<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M8 21h8M9 2l3 4 3-4"/>',
    home2: '<rect x="3" y="7" width="13" height="11" rx="2"/><path d="M16 11l5-3v9l-5-3"/>',
    other: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M10 9l5 3-5 3z"/>',
    live: '<circle cx="12" cy="12" r="2"/><path d="M8.5 8.5a5 5 0 0 0 0 7M15.5 8.5a5 5 0 0 1 0 7M5.6 5.6a9 9 0 0 0 0 12.8M18.4 5.6a9 9 0 0 1 0 12.8"/>',
    stream: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
    star: '<path d="M12 3l2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9z"/>',
    photos: '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="10" r="2"/><path d="M21 16l-5-5-9 8"/>',
    arcade: '<rect x="2" y="7" width="20" height="10" rx="5"/><path d="M7 10v4M5 12h4"/><circle cx="16" cy="11" r="1"/><circle cx="18" cy="13" r="1"/>',
    music: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>'
  };
  const svg = (k) => `<svg viewBox="0 0 24 24" aria-hidden="true">${P[k] || P.other}</svg>`;

  let sections = [], open = null, built = false;

  async function load() {
    const [libs, im] = await Promise.all([api('/api/media/libraries').catch(() => []), api('/api/immich/status').catch(() => ({}))]);
    const games = (JD.S.systems || []).reduce((n, s) => n + (s.games || 0), 0);
    const vids = libs.filter((l) => l.kind !== 'photos');
    const photos = libs.filter((l) => l.kind === 'photos');
    const KIND_ICON = { movies: 'movies', tv: 'tv', home: 'home2', other: 'other' };
    sections = [
      { id: 'home', icon: 'home', label: 'Home', href: '#/', match: /^#\/?$/ },
      ...vids.map((l) => ({ id: 'lib' + l.id, icon: KIND_ICON[l.kind] || 'other', label: l.name, href: `#/videos/lib/${l.id}`, match: new RegExp(`^#/videos/lib/${l.id}(/|$)`), lib: l })),
      { id: 'live', icon: 'live', label: 'Live TV', href: '#/tv', match: /^#\/tv/, kids: [['Guide', '#/tv'], ['Favorites', '#/tv/fav'], ['Find a show', '#/tv/find'], ['Recordings', '#/tv/recordings']] },
      { id: 'stream', icon: 'stream', label: 'Streaming', href: '#/watch', match: /^#\/(watch|title)/, kids: [['Discover', '#/watch'], ['Watchlist', '#/watch/list'], ['My services', '#/watch/services']] },
      { id: 'mylist', icon: 'star', label: 'My list', href: '#/mylist', match: /^#\/mylist/ },
      // Photos shows up for photo folders added to JD, for a connected Immich, or both
      ...(photos.length ? [{ id: 'photos', icon: 'photos', label: 'Photos', href: '#/photos', match: /^#\/photos/, kids: [['Timeline', '#/photos'], ['Memories', '#/photos/memories'], ['Albums', '#/photos/albums'], ['Folders', '#/photos/folders'], ['Favorites', '#/photos/fav'], ...(im.enabled ? [['Immich', '#/photos/immich']] : [])] }]
        : im.enabled ? [{ id: 'photos', icon: 'photos', label: 'Photos', href: '#/photos/immich', match: /^#\/photos/, immich: true }] : []),
      { id: 'music', icon: 'music', label: 'Music', href: '#/music/radio', match: /^#\/music/, kids: [['Radio', '#/music/radio'], ['Spotify', '#/music/spotify'], ['Apple Music', '#/music/apple'], ['YouTube Music', '#/music/youtube'], ['More services', '#/music/services']] },
      ...(games ? [{ id: 'arcade', icon: 'arcade', label: 'Arcade', href: '#/arcade', match: /^#\/(arcade|system|systems|game|categories|cat|list|players|online|sys-search|games-search)/, arcade: true }] : []),
      { id: 'settings', icon: 'settings', label: 'Settings', href: '#/settings/general', match: /^#\/settings/, bottom: true }
    ];
    if (!vids.length) sections.splice(1, 0, { id: 'addvideos', icon: 'movies', label: 'Movies & TV', href: '#/videos', match: /^#\/(videos|movie|show)/ });
  }

  // the list under a section, fetched the first time it opens
  async function kidsOf(s) {
    if (s.kids) return s.kids;
    if (s.lib) {
      const l = s.lib, out = [['All', `#/videos/lib/${l.id}`]];
      if (l.kind === 'home' || l.kind === 'other') {
        out.push(['📁 Folders', `#/videos/lib/${l.id}/f/`]);
        const f = await api(`/api/media/folders?library=${l.id}&dir=`).catch(() => null);
        if (f) for (const d of f.folders.slice(0, 10)) out.push([d.name, `#/videos/lib/${l.id}/f/${encodeURIComponent(d.dir)}`]);
      } else {
        const g = await api(`/api/media/genres?library=${l.id}`).catch(() => []);
        for (const x of g.slice(0, 12)) out.push([x.name, `#/videos/genre/${encodeURIComponent(x.name)}`]);
      }
      for (const t of [...new Set(l.sources.flatMap((x) => x.tags))].slice(0, 6)) out.push(['# ' + t, `#/videos/tag/${encodeURIComponent(t)}`]);
      return (s.kids = out);
    }
    if (s.immich) {
      const al = await api('/api/immich/albums').catch(() => null), out = [['All photos', '#/photos/immich'], ...(al || []).slice(0, 12).map((a) => [a.name, `#/photos/immich/${a.id}`])];
      if (al) s.kids = out; return out;
    }
    if (s.arcade) {
      const sys = (JD.S.systems || []).filter((x) => x.games).sort((a, b) => b.games - a.games);   // every console you have games for
      return (s.kids = [['Game store', '#/arcade'], ['Play online', '#/online'], ['All systems', '#/systems'], ...sys.map((x) => [x.name, `#/system/${x.id}`])]);
    }
    return [];
  }

  function current() { const h = location.hash || '#/'; return sections.find((s) => s.match.test(h)) || null; }

  function render() {
    let el = $('#spine');
    if (!el) { el = document.createElement('nav'); el.id = 'spine'; el.setAttribute('aria-label', 'Main menu'); document.body.appendChild(el); wire(el); }
    const cur = current();
    if (!open) open = cur && cur.id;
    const item = (s) => `<div class="sp-sec${s.id === open ? ' open' : ''}${cur && cur.id === s.id ? ' cur' : ''}" data-s="${s.id}">
        <a class="sp-i nav" href="${s.href}" data-sid="${s.id}"><span class="sp-ic">${svg(s.icon)}</span><span class="sp-l">${esc(s.label)}</span></a>
        <div class="sp-kids" id="kids-${s.id}"></div></div>`;
    el.innerHTML = `<a class="sp-brand nav" href="#/" aria-label="Home"><span class="logo">JD</span><span class="sp-l"><b>JD Media Server</b><small>Your media. Your way.</small></span></a>
      <div class="sp-list">${sections.filter((s) => !s.bottom).map(item).join('')}</div>
      <div class="sp-bottom">${sections.filter((s) => s.bottom).map(item).join('')}</div>`;
    if (open) fillKids(open);
  }
  async function fillKids(id) {
    const s = sections.find((x) => x.id === id); if (!s) return;
    const box = $(`#kids-${id}`); if (!box) return;
    const kids = await kidsOf(s);
    const h = location.hash || '#/';
    box.innerHTML = kids.map(([n, href]) => `<a class="sp-k nav${decodeURIComponent(h) === decodeURIComponent(href) ? ' on' : ''}" href="${href}">${esc(n)}</a>`).join('');
  }
  // Something was chosen: the menu gets out of the way at once, even with the pointer still on it (it opens again when the pointer comes back)
  function fold() {
    const el = $('#spine'); if (!el) return;
    clearTimeout(closeT);
    if (el.contains(document.activeElement)) { if (window.JDNav) window.JDNav.want = Date.now() - lastKey < 1500; document.activeElement.blur(); }
    el.classList.remove('wide');
  }
  let openAtDown = null;
  function setOpen(id) {
    if (open === id) return;
    open = id;
    $$('#spine .sp-sec').forEach((x) => x.classList.toggle('open', x.dataset.s === id));
    fillKids(id);
  }
  const isTV = () => document.documentElement.classList.contains('tv');
  // remote/keyboard in use: ignore "hover" (Fire TV keeps a phantom pointer parked over the menu, so it never folded)
  let lastKey = 0;
  document.addEventListener('keydown', () => { lastKey = Date.now(); }, true);
  const hovering = (el) => Date.now() - lastKey > 3000 && el.matches(':hover');
  // TV: a page was chosen from the menu: close it and put the highlight on that page
  const tvPicked = () => { const el = $('#spine'); if (!isTV() || !el || !el.classList.contains('wide')) return; el.classList.remove('wide'); $$('#spine .tvopen').forEach((x) => x.classList.remove('tvopen')); if (el.contains(document.activeElement)) document.activeElement.blur(); };
  let closeT = 0;
  const expand = (on) => { clearTimeout(closeT); const el = $('#spine'); if (!el) return; if (on) el.classList.add('wide'); else closeT = setTimeout(() => { el.classList.remove('wide'); $$('#spine .sp-sec.tvopen').forEach((x) => x.classList.remove('tvopen')); const c = current(); if (c) setOpen(c.id); }, isTV() ? 0 : 160); };
  function wire(el) {
    el.addEventListener('mouseenter', () => { if (!isTV() && Date.now() - lastKey > 3000) expand(true); });
    el.addEventListener('pointerdown', () => { openAtDown = open; }, true);
    el.addEventListener('mouseleave', () => { if (isTV()) { if (!document.documentElement.classList.contains('keys')) window.JDNav.closeMenu(); return; } if (!el.contains(document.activeElement)) expand(false); });
    el.addEventListener('focusin', (e) => {
      if (isTV()) return;   // TV: nav.js opens and closes the menu (Left at the edge / Right or Back)
      expand(true); const sec = e.target.closest('.sp-sec'); if (sec && e.target.classList.contains('sp-i')) setOpen(sec.dataset.s);
    });
    el.addEventListener('focusout', () => setTimeout(() => { if (!el.contains(document.activeElement) && !isTV() && !hovering(el)) expand(false); }, 0));
    el.addEventListener('click', (e) => {
      const a = e.target.closest('.sp-i'); if (!a) return;
      const sec = a.closest('.sp-sec');
      // TV remote: OK on a section that has a list (Home videos, Live TV, Photos, Music, Arcade) opens that list here;
      // OK on a section without one (Home, My list, Settings) goes straight to it
      if (isTV() && sec) {
        const s = sections.find((x) => x.id === sec.dataset.s);
        if (s && (s.kids || s.lib || s.arcade)) {
          e.preventDefault();
          const was = sec.classList.contains('tvopen');
          $$('#spine .sp-sec.tvopen').forEach((x) => x.classList.remove('tvopen'));
          if (!was) { sec.classList.add('tvopen'); fillKids(s.id).then(() => { if (e.detail === 0) sec.querySelector('.sp-k')?.focus(); }); }
          return;
        }
      }
      // mouse or touch on a section with a list: the first click opens its list, the next one goes to its page
      const s = sec && sections.find((x) => x.id === sec.dataset.s);
      if (s && !isTV() && e.detail > 0 && openAtDown !== s.id && (s.kids || s.lib || s.arcade) && getComputedStyle(el).flexDirection !== 'row') { e.preventDefault(); setOpen(s.id); openAtDown = s.id; return; }
      if (sec) setOpen(sec.dataset.s);
    });
    // clicking a link inside closes the spine on touch screens
    el.addEventListener('click', (e) => {
      const l = e.target.closest('a');
      if (isTV()) { if (l && !e.defaultPrevented && l.getAttribute('href') === (location.hash || '#/')) { e.preventDefault(); window.JDNav.closeMenu(); } return; }   // already on that page
      if (l && !e.defaultPrevented) fold(); });
  }

  async function apply() {
    const on = mode() === 'spine';
    document.body.classList.toggle('spine', on);
    if (!on) { $('#spine')?.remove(); return; }
    if (!built) { built = true; await load(); }
    open = null; render();
  }
  window.JDSpine = {
    apply, mode, refresh: async () => { built = false; await apply(); },
    async sections() { if (!sections.length) await load(); return sections.map((s) => ({ ...s, svg: P[s.icon] || P.other })); },
    set(m) { localStorage.setItem('jd.nav', m); built = false; apply(); },
    onRoute() {
      if (isTV()) tvPicked(); else if ($('#spine.wide')) fold();
      if (mode() !== 'spine') return;
      const el = $('#spine'); if (!el) return render();
      const c = current(), h = decodeURIComponent(location.hash || '#/');
      $$('#spine .sp-sec').forEach((x) => x.classList.toggle('cur', !!c && x.dataset.s === c.id));
      $$('#spine .sp-k').forEach((k) => k.classList.toggle('on', decodeURIComponent(k.getAttribute('href')) === h));
      if (c && !el.contains(document.activeElement)) setOpen(c.id);
    }
  };
})();
