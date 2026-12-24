// Photos: a justified timeline grouped by month with a year scrubber, memories ("on this day"),
// albums, folders, favorites, a full-screen viewer with slideshow — and Immich, when it's turned on.
(function () {
  const JD = window.JD;
  const { api, toast, modal, closeModal, esc, $, $$, view, setCrumbs, backdrop, setGlow } = JD;
  const M = window.JDMedia;
  const PH = (M.photos = {});
  const thumb = (id) => `/api/photos/${id}/thumb`, big = (id) => `/api/photos/${id}/view`;
  const ithumb = (id) => `/api/immich/img/${id}`, ibig = (id) => `/api/immich/img/${id}?size=preview`;
  let io = null, list = [], src = { thumb, big, local: true }, sel = null, resizeT;
  PH.leave = () => { io?.disconnect(); io = null; closeViewer(); };

  let onlyIm = false;      // Immich is connected and JD has no photo folders of its own
  const tabs = (on, immich) => `<div class="tabs">${(onlyIm ? [['immich', 'All photos']] : [['', 'Timeline'], ['memories', 'Memories'], ['albums', 'Albums'], ['folders', 'Folders'], ['fav', 'Favorites'], ...(immich ? [['immich', 'Immich']] : [])]).map(([k, n]) => `<a class="chip nav${on === k ? ' on' : ''}" href="#/photos${k ? '/' + k : ''}">${n}</a>`).join('')}
    <span style="flex:1"></span>${on === 'immich' ? '' : '<button class="chip nav" id="phSel">Select</button>'}<button class="chip nav" id="phShow">▶ Slideshow</button></div>`;
  const immich = async () => !!(await api('/api/immich/status').catch(() => ({}))).enabled;

  // ---------- justified layout ----------
  function layout(box, photos) {
    const W = box.clientWidth || view.clientWidth - 20;
    const H = W < 600 ? 120 : W < 1100 ? 180 : 230, gap = 4;
    let html = '', rowP = [], sum = 0;
    const flush = (last) => {
      if (!rowP.length) return;
      const h = last ? Math.min(H, (W - gap * (rowP.length - 1)) / sum) : (W - gap * (rowP.length - 1)) / sum;
      html += `<div class="jrow" style="height:${Math.floor(h)}px">${rowP.map((p) => `<button class="ph nav${sel?.has(p.id) ? ' sel' : ''}" data-pid="${p.id}" style="width:${Math.floor((p.w / p.h) * h)}px"><img loading="lazy" src="${src.thumb(p.id)}" alt="">${p.fav ? '<i class="pf">★</i>' : ''}</button>`).join('')}</div>`;
      rowP = []; sum = 0;
    };
    for (const p of photos) { rowP.push(p); sum += p.w / p.h; if (sum * H >= W) flush(false); }
    flush(true);
    box.innerHTML = html;
  }
  const monthName = (ym) => { const [y, m] = ym.split('-').map(Number); return new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' }); };
  function groupByMonth(photos) {
    const g = new Map();
    for (const p of photos) { const d = p.t ? new Date(p.t) : null; const k = d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` : 'undated'; if (!g.has(k)) g.set(k, []); g.get(k).push(p); }
    return g;
  }
  function renderGroups(container, photos) {
    const g = groupByMonth(photos);
    container.innerHTML = [...g.keys()].map((k) => `<section class="mgrp" data-ym="${k}"><h3 class="mgroup">${k === 'undated' ? 'No date' : esc(monthName(k))}<small>${g.get(k).length}</small></h3><div class="jbox"></div></section>`).join('');
    for (const [k, l] of g) layout($(`.mgrp[data-ym="${k}"] .jbox`, container), l);
    wirePhotos(container);
  }
  function wirePhotos(root) {
    $$('[data-pid]', root).forEach((b) => b.onclick = () => {
      const id = b.dataset.pid;
      if (sel) { sel.has(id) ? sel.delete(id) : sel.add(id); b.classList.toggle('sel'); selBar(); return; }
      openViewer(list.findIndex((p) => String(p.id) === id));
    });
  }
  window.addEventListener('resize', () => { clearTimeout(resizeT); resizeT = setTimeout(() => { const c = $('#phGroups'); if (c && list.length) renderGroups(c, list); }, 200); });

  // ---------- timeline ----------
  async function timeline(opts = {}) {
    setCrumbs([['Photos', opts.title ? '#/photos' : ''], ...(opts.title ? [[opts.title, '']] : [])]); setGlow(null);
    src = { thumb, big, local: true }; sel = null;
    const base = new URLSearchParams(opts.qs || {});
    const [months, mem, im] = await Promise.all([api(`/api/photos/months?${base}`), opts.memories === false ? null : api('/api/photos/memories').catch(() => null), immich()]);
    if (!months.length && !opts.qs && im) return immichPage();
    onlyIm = false;
    if (!months.length && !opts.qs) {
      backdrop('');
      view.innerHTML = `${tabs('', im)}<div class="empty-state"><h2>No photos yet</h2><p>Add your photo folders — JD only picks up pictures from them (videos in the same folders stay in Movies & TV), reads the date and camera, and makes thumbnails.</p>${JD.isAdmin() ? '<a class="btn primary nav" href="#/settings/photos">Add photos</a>' : ''}</div>`;
      wireTop(); return;
    }
    const years = [...new Set(months.map((m) => String(m.ym || '').slice(0, 4)))].filter((y) => /^\d+$/.test(y));
    const memHtml = mem && mem.onThisDay.length ? `<div class="memories">${mem.onThisDay.map((d) => `<button class="mem nav" data-mem="${d.ids.join(',')}"><img src="${thumb(d.ids[0])}" alt=""><span><b>${d.ago} year${d.ago > 1 ? 's' : ''} ago</b>${d.ids.length} photos · ${d.year}</span></button>`).join('')}${mem.rediscover.length ? `<button class="mem nav" data-mem="${mem.rediscover.join(',')}"><img src="${thumb(mem.rediscover[0])}" alt=""><span><b>Rediscover</b>A random mix</span></button>` : ''}</div>` : '';
    view.innerHTML = `${opts.noTabs ? '' : tabs(opts.tab ?? '', im)}${opts.head || ''}${opts.tab === undefined || opts.tab === '' ? memHtml : ''}
      <div class="phwrap"><div id="phGroups" class="phgroups"></div><nav class="scrub">${years.map((y) => `<button class="nav" data-yr="${y}">${y}</button>`).join('')}</nav></div><div id="phMore" class="tip" style="padding:30px;text-align:center"></div>`;
    $$('[data-mem]').forEach((b) => b.onclick = () => slideshow(b.dataset.mem.split(',').map((id) => ({ id: Number(id), w: 4, h: 3 }))));
    $$('[data-yr]').forEach((b) => b.onclick = () => { $$('[data-yr]').forEach((x) => x.classList.toggle('on', x === b)); start(new Date(Number(b.dataset.yr) + 1, 0, 1).getTime()); });
    wireTop();
    let before = null, busy = false, done = false;
    const more = async () => {
      if (busy || done) return; busy = true;
      const qs = new URLSearchParams(base); qs.set('limit', '300'); if (before) qs.set('before', before);
      const r = await api(`/api/photos/timeline?${qs}`);
      list = list.concat(r.photos); before = r.before; done = !r.more;
      renderGroups($('#phGroups'), list);
      $('#phMore').textContent = done ? `${list.length.toLocaleString()} photos` : 'Loading…';
      if (list.length && !$('#vplayer')) backdrop(big(list[Math.floor(Math.random() * Math.min(40, list.length))].id));
      busy = false;
    };
    const start = async (b) => { list = []; before = b || null; done = false; await more(); window.scrollTo({ top: 0 }); };
    io?.disconnect();
    io = new IntersectionObserver((e) => { if (e[0].isIntersecting) more(); }, { rootMargin: '1200px' });
    await start();
    io.observe($('#phMore'));
    $('.ph')?.focus({ preventScroll: true });
  }
  function wireTop() {
    if ($('#phShow')) $('#phShow').onclick = () => (list.length ? slideshow(list) : toast('No photos here'));
    if ($('#phSel')) $('#phSel').onclick = () => { sel = sel ? null : new Set(); $('#phSel').classList.toggle('on', !!sel); $$('.ph.sel').forEach((x) => x.classList.remove('sel')); selBar(); };
  }
  function selBar() {
    let b = $('#selbar');
    if (!sel) { b?.remove(); return; }
    if (!b) { b = document.createElement('div'); b.id = 'selbar'; b.className = 'selbar'; document.body.appendChild(b); }
    b.innerHTML = `<b>${sel.size} selected</b><button class="btn small nav" id="sbAlb" ${sel.size ? '' : 'disabled'}>Add to album</button><button class="btn small nav" id="sbShow" ${sel.size ? '' : 'disabled'}>Slideshow</button><button class="btn small nav" id="sbX">Done</button>`;
    $('#sbAlb').onclick = () => albumPicker([...sel]);
    $('#sbShow').onclick = () => slideshow(list.filter((p) => sel.has(String(p.id))));
    $('#sbX').onclick = () => { sel = null; $('#phSel')?.classList.remove('on'); $$('.ph.sel').forEach((x) => x.classList.remove('sel')); selBar(); };
  }

  // ---------- albums & folders ----------
  async function albumsPage() {
    setCrumbs([['Photos', '#/photos'], ['Albums', '']]); backdrop('');
    const [al, im] = await Promise.all([api('/api/photos/albums'), immich()]);
    view.innerHTML = `${tabs('albums', im)}<div class="agrid"><button class="acard new nav" id="newAlb"><div class="aimg">＋</div><b>New album</b></button>${al.map((a) => `<a class="acard nav" href="#/photos/album/${a.id}"><div class="aimg">${a.cover ? `<img loading="lazy" src="${thumb(a.cover)}" alt="">` : ''}</div><b>${esc(a.name)}</b><span>${a.n} photos</span></a>`).join('')}</div>`;
    $('#newAlb').onclick = () => newAlbum([]);
    wireTop();
  }
  function newAlbum(items) {
    modal(`<h2>New album</h2><input class="inp nav" id="naN" placeholder="Beach trip 2024"><label class="switch" style="margin-top:10px"><input type="checkbox" id="naS" checked>Everyone in the family can see it</label><div class="actions"><button class="btn primary nav" id="naGo">Create</button><button class="btn nav" data-close>Cancel</button></div>`, (m) => {
      $('#naGo', m).onclick = async () => { try { const r = await api('/api/photos/albums', { method: 'POST', body: JSON.stringify({ name: $('#naN', m).value, shared: $('#naS', m).checked, items }) }); closeModal(); location.hash = `#/photos/album/${r.id}`; } catch (e) { toast(esc(e.message)); } };
    });
  }
  async function albumPicker(ids) {
    const al = await api('/api/photos/albums');
    modal(`<h2>Add ${ids.length} photo${ids.length > 1 ? 's' : ''} to…</h2><div class="list">${al.map((a) => `<button class="li nav" data-al="${a.id}">${esc(a.name)} <span class="tip">${a.n}</span></button>`).join('')}<button class="li nav" id="alNew">＋ New album</button></div>`, (m) => {
      $$('[data-al]', m).forEach((b) => b.onclick = async () => { await api(`/api/photos/albums/${b.dataset.al}`, { method: 'PUT', body: JSON.stringify({ add: ids }) }); closeModal(); toast('Added'); });
      $('#alNew', m).onclick = () => newAlbum(ids);
    });
  }
  async function albumPage(id) {
    const a = (await api('/api/photos/albums')).find((x) => x.id === Number(id));
    if (!a) { location.hash = '#/photos/albums'; return; }
    await timeline({ qs: { album: id }, tab: 'albums', title: a.name, memories: false, head: `<div class="listhead"><h1>${esc(a.name)}</h1><span class="pill">${a.n}</span><button class="chip nav" id="alRen">Rename</button><button class="chip nav" id="alDel">Delete album</button></div>` });
    $('#alRen').onclick = () => { const n = prompt('Album name', a.name); if (n) api(`/api/photos/albums/${a.id}`, { method: 'PUT', body: JSON.stringify({ name: n }) }).then(() => albumPage(id)); };
    $('#alDel').onclick = async () => { if (confirm('Delete this album? The photos stay.')) { await api(`/api/photos/albums/${a.id}`, { method: 'DELETE' }); location.hash = '#/photos/albums'; } };
  }
  // Folders: browse your own folder structure, like Movies & TV — subfolders on top, that folder's photos below
  async function foldersPage(dir = '') {
    const [t, im] = await Promise.all([api(`/api/photos/tree?dir=${encodeURIComponent(dir)}`), immich()]);
    const href = (d) => `#/photos/folders/${encodeURIComponent(d)}`;
    const can3 = JD3D.videos() && t.folders.length > 0;
    const crumbs = `<div class="listhead"><h1><a class="nav" href="#/photos/folders">Folders</a>${t.path.map((c) => ` <span class="tip">›</span> <a class="nav" href="${href(c.dir)}">${esc(c.name)}</a>`).join('')}</h1>${can3 ? '<button class="chip nav" id="v3on">✨ 3D</button>' : ''}</div>`, wire3 = () => { if ($('#v3on')) $('#v3on').onclick = () => { localStorage.setItem('jd.pf3d', '1'); foldersPage(dir); }; };
    const grid = t.folders.length ? `<div class="agrid">${t.folders.map((x) => `<a class="acard nav" href="${href(x.dir)}"><div class="aimg"><img loading="lazy" src="${thumb(x.cover)}" alt=""></div><b>📁 ${esc(x.name)}</b><span>${x.count.toLocaleString()} photos</span></a>`).join('')}</div>` : '';
    const title = t.path.length ? t.path[t.path.length - 1].name : 'Folders';
    if (JD3D.videos() && t.folders.length && localStorage.getItem('jd.pf3d') !== '0') {
      setCrumbs([['Photos', '#/photos'], ['Folders', t.path.length ? '#/photos/folders' : ''], ...t.path.map((c) => [c.name, href(c.dir)])]); backdrop('');
      const here = t.here ? [{ type: 'folder', id: 'here', name: 'Photos in this folder', note: `${t.here.count.toLocaleString()} photos`, href: `#/photos/folder/${t.here.source}/${encodeURIComponent(t.here.folder)}`, pics: (t.here.covers || []).map(thumb), color: '#f59e0b' }] : [];
      const p = M.stage3({ items: [...here, ...t.folders.map((x) => M.folder3(x, href(x.dir), `${x.count.toLocaleString()} photos`, (x.covers || [x.cover]).map(thumb)))], crumbs: `<a class="nav" href="#/photos">Photos</a><span>›</span><a class="nav" href="#/photos/folders">Folders</a>${t.path.map((c) => `<span>›</span><a class="nav" href="${href(c.dir)}">${esc(c.name)}</a>`).join('')}`, tools: '<button class="nav chip" id="v3off">▦ Grid</button>', key: location.hash });
      $('#v3off').onclick = () => { localStorage.setItem('jd.pf3d', '0'); foldersPage(dir); };
      return void await p;
    }
    JD3D.skip = false;
    if (t.here) {
      await timeline({ qs: { source: t.here.source, folder: t.here.folder }, tab: 'folders', title, memories: false, head: crumbs + grid + (grid ? `<h3 class="mgroup">${t.here.count.toLocaleString()} photos in this folder</h3>` : '') });
      setCrumbs([['Photos', '#/photos'], ['Folders', '#/photos/folders'], ...t.path.map((c) => [c.name, href(c.dir)])]); wire3();
      return;
    }
    setCrumbs([['Photos', '#/photos'], ['Folders', t.path.length ? '#/photos/folders' : ''], ...t.path.map((c) => [c.name, href(c.dir)])]); backdrop('');
    view.innerHTML = `${tabs('folders', im)}${crumbs}${grid || '<div class="empty-state"><p>No photos here</p></div>'}`;
    wireTop();
    wire3();
  }

  // ---------- viewer ----------
  let V = null;
  function openViewer(i, slides) {
    closeViewer();
    const items = slides || list;
    if (!items[i]) return;
    const el = document.createElement('div');
    el.className = 'pviewer' + (slides ? ' slides' : ''); el.id = 'pviewer';
    el.innerHTML = `<div class="pvimg"><img id="pvA" alt=""><img id="pvB" alt=""></div>
      <div class="pvbar"><button class="btn small" id="pvX">‹ Back</button><span id="pvT" class="tip"></span><span style="flex:1"></span>
        <button class="btn small" id="pvPlay">${slides ? '❚❚ Pause' : '▶ Slideshow'}</button>${src.local ? '<button class="btn small" id="pvTog">Show together</button>' : ''}${src.local ? '<button class="btn small" id="pvFav">☆</button><button class="btn small" id="pvAlb">Add to album</button><button class="btn small" id="pvInfo">Info</button><a class="btn small" id="pvDl">Download</a>' : ''}</div>
      <button class="pvnav l" id="pvL" aria-label="Previous">‹</button><button class="pvnav r" id="pvR" aria-label="Next">›</button><div class="pvinfo" id="pvI" hidden></div>`;
    document.body.appendChild(el);
    V = { i, items, el, layer: 0, playing: !!slides, t: null };
    show(0);
    $('#pvX').onclick = closeViewer;
    if ($('#pvTog')) $('#pvTog').onclick = () => M.party.startPhotos(V.items.map((p) => p.id), V.i);
    $('#pvL').onclick = () => step(-1);
    $('#pvR').onclick = () => step(1);
    $('#pvPlay').onclick = () => { V.playing = !V.playing; el.classList.toggle('slides', V.playing); $('#pvPlay').textContent = V.playing ? '❚❚ Pause' : '▶ Slideshow'; tick(); };
    if (src.local) {
      $('#pvFav').onclick = async () => { const p = V.items[V.i]; const r = await api(`/api/photos/${p.id}/favorite`, { method: 'POST' }); p.fav = r.favorite; $('#pvFav').textContent = r.favorite ? '★' : '☆'; };
      $('#pvAlb').onclick = () => albumPicker([V.items[V.i].id]);
      $('#pvInfo').onclick = () => { const b = $('#pvI'); b.hidden = !b.hidden; if (!b.hidden) info(); };
    }
    let x0 = null;
    el.addEventListener('touchstart', (e) => (x0 = e.touches[0].clientX), { passive: true });
    el.addEventListener('touchend', (e) => { if (x0 === null) return; const dx = e.changedTouches[0].clientX - x0; if (Math.abs(dx) > 50) step(dx < 0 ? 1 : -1); x0 = null; });
    el.requestFullscreen?.().catch(() => {});
    tick();
  }
  function show(dir) {
    const p = V.items[V.i];
    const a = $(V.layer ? '#pvB' : '#pvA'), b = $(V.layer ? '#pvA' : '#pvB');
    b.classList.remove('on', 'kb');
    b.onload = () => { b.classList.add('on'); if (V.playing) { void b.offsetWidth; b.classList.add('kb'); } a.classList.remove('on'); };
    b.src = src.big(p.id);
    V.layer ^= 1;
    $('#pvT').textContent = `${p.t ? new Date(p.t).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : ''}${p.place ? ' · ' + p.place : ''} · ${V.i + 1} / ${V.items.length}`;
    if (src.local && $('#pvFav')) { $('#pvFav').textContent = p.fav ? '★' : '☆'; $('#pvDl').href = `/api/photos/${p.id}/original`; if (!$('#pvI').hidden) info(); }
    const n = V.items[V.i + 1]; if (n) new Image().src = src.big(n.id);
  }
  function step(d) { if (!V) return; V.i = (V.i + d + V.items.length) % V.items.length; show(d); tick(); if (PH.onStep && !PH.remote) PH.onStep(V.i); }
  PH.showIndex = (i) => { if (!V || !V.items[i] || V.i === i) return; PH.remote = true; V.i = i; show(0); PH.remote = false; };
  PH.openIds = (ids, i) => { src = { thumb, big, local: true }; openViewer(i || 0, ids.map((id) => ({ id, w: 4, h: 3 }))); V.playing = false; V.el.classList.remove('slides'); $('#pvPlay').textContent = '▶ Slideshow'; clearTimeout(V.t); };
  function tick() { clearTimeout(V.t); if (V.playing) V.t = setTimeout(() => step(1), 6000); }
  async function info() {
    const p = await api(`/api/photos/${V.items[V.i].id}/info`);
    $('#pvI').innerHTML = `<b>${esc(p.name)}</b><div>${p.t ? new Date(p.t).toLocaleString() : 'No date'}</div>${p.cam ? `<div>📷 ${esc(p.cam)}</div>` : ''}<div>${p.w} × ${p.h} · ${JD.fmtSize(p.size || 0)}</div>${p.lat != null ? `<div>📍 ${p.lat.toFixed(4)}, ${p.lon.toFixed(4)}</div>` : ''}${p.albums.length ? `<div>Albums: ${p.albums.map((a) => esc(a.name)).join(', ')}</div>` : ''}${p.path ? `<div class="tip"><code>${esc(p.path)}</code></div>` : ''}`;
  }
  function closeViewer() { if (!V) return; clearTimeout(V.t); V.el.remove(); V = null; if (PH.onStep) { PH.onStep = null; M.party?.party.closed(); } if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); }
  function slideshow(items) { openViewer(0, items.slice().sort(() => Math.random() - 0.5)); }
  PH.viewerOpen = () => !!V;
  PH.closeViewer = closeViewer;
  document.addEventListener('keydown', (e) => {
    if (!V || $('#modal')) return;
    if (e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); step(1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); step(-1); }
    else if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); $('#pvPlay').click(); }
    else if (e.key === 'Escape' || e.key === 'Backspace') { e.preventDefault(); e.stopPropagation(); closeViewer(); }
    else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); e.stopPropagation(); }
  }, true);

  // ---------- memories ----------
  async function memoriesPage() {
    setCrumbs([['Photos', '#/photos'], ['Memories', '']]);
    const [mem, im] = await Promise.all([api('/api/photos/memories'), immich()]);
    backdrop(mem.rediscover[0] ? big(mem.rediscover[0]) : '');
    view.innerHTML = `${tabs('memories', im)}<div class="memgrid">${mem.onThisDay.map((d) => `<button class="memcard nav" data-mem="${d.ids.join(',')}"><img src="${big(d.ids[0])}" alt=""><span><small>On this day</small><b>${d.ago} year${d.ago > 1 ? 's' : ''} ago</b>${d.ids.length} photos from ${d.year}</span></button>`).join('')}
      ${mem.rediscover.length ? `<button class="memcard nav" data-mem="${mem.rediscover.join(',')}"><img src="${big(mem.rediscover[1] || mem.rediscover[0])}" alt=""><span><small>Shuffle</small><b>Rediscover</b>A random mix from all your photos</span></button>` : ''}</div>
      ${!mem.onThisDay.length ? '<div class="tip" style="margin-top:14px">Nothing from this day in past years — come back tomorrow, or try Rediscover.</div>' : ''}`;
    $$('[data-mem]').forEach((b) => b.onclick = () => { src = { thumb, big, local: true }; slideshow(b.dataset.mem.split(',').map((id) => ({ id: Number(id), w: 4, h: 3 }))); });
    $('.memcard')?.focus({ preventScroll: true });
    wireTop();
  }

  // ---------- Immich ----------
  async function immichPage(albumId) {
    setCrumbs([['Photos', '#/photos'], ['Immich', albumId ? '#/photos/immich' : ''], ...(albumId ? [['Album', '']] : [])]);
    src = { thumb: ithumb, big: ibig, local: false }; sel = null; const _h = location.hash;
    onlyIm = !(await api('/api/media/libraries').catch(() => [{ kind: 'photos' }])).some((l) => l.kind === 'photos');
    try {
      if (albumId) {
        const a = await api(`/api/immich/albums/${albumId}`);
        list = a.assets.map((x) => ({ ...x, t: x.taken, w: x.w || 4, h: x.h || 3 }));
        view.innerHTML = `${tabs('immich', true)}<div class="listhead"><h1>${esc(a.name)}</h1><span class="pill">${list.length}</span></div><div id="phGroups" class="phgroups"></div>`;
        renderGroups($('#phGroups'), list); wireTop(); return;
      }
      const [al, tl] = await Promise.all([api('/api/immich/albums'), api('/api/immich/timeline?page=1')]);
      if (location.hash !== _h) return;
      const pics = (l) => l.map((x) => ({ ...x, t: x.taken, w: x.w || 4, h: x.h || 3 }));
      list = pics(tl.assets);
      view.innerHTML = `${tabs('immich', true)}<div class="agrid">${al.map((a) => `<a class="acard nav" href="#/photos/immich/${a.id}"><div class="aimg">${a.cover ? `<img loading="lazy" src="${ithumb(a.cover)}" alt="">` : ''}</div><b>${esc(a.name)}</b><span>${a.count} items</span></a>`).join('')}</div><h3 class="mgroup">All photos</h3><div id="phGroups" class="phgroups"></div><div id="phMore" class="tip" style="padding:30px;text-align:center"></div>`;
      renderGroups($('#phGroups'), list); wireTop();
      // the rest comes in as you scroll
      let next = tl.next, busy = false; const note = () => { if ($('#phMore')) $('#phMore').textContent = next ? 'Loading…' : `${list.length.toLocaleString()} photos`; }; note();
      const more = async () => {
        if (busy || !next || location.hash !== _h) return; busy = true;
        try { const r = await api(`/api/immich/timeline?page=${next}`); if (location.hash !== _h) return; list = list.concat(pics(r.assets)); next = r.next; const f = document.activeElement?.dataset?.pid; renderGroups($('#phGroups'), list); if (f) $(`[data-pid="${f}"]`)?.focus({ preventScroll: true }); note(); } catch { next = null; if ($('#phMore')) $('#phMore').textContent = 'Couldn’t load more from Immich'; }
        busy = false; const m = $('#phMore'); if (m && next && m.getBoundingClientRect().top < innerHeight + 1200) more();
      };
      io = new IntersectionObserver((e) => { if (e[0].isIntersecting) more(); }, { rootMargin: '1200px' }); io.observe($('#phMore'));
    } catch (e) { view.innerHTML = `${tabs('immich', true)}<div class="empty-state"><h2>Can’t reach Immich</h2><p>${esc(e.message)}</p></div>`; }
  }

  PH.route = (h) => {
    let m;
    io?.disconnect(); list = [];
    if (h.startsWith('#/photos/memories')) return memoriesPage();
    if ((m = h.match(/^#\/photos\/album\/(\d+)/))) return albumPage(m[1]);
    if (h.startsWith('#/photos/albums')) return albumsPage();
    if ((m = h.match(/^#\/photos\/folder\/(\d+)\/(.*)/))) return timeline({ qs: { source: m[1], folder: decodeURIComponent(m[2]) }, tab: 'folders', title: decodeURIComponent(m[2]) || 'Folder', memories: false });
    if ((m = h.match(/^#\/photos\/folders\/(.+)/))) return foldersPage(decodeURIComponent(m[1]));
    if (h.startsWith('#/photos/folders')) return foldersPage();
    if (h.startsWith('#/photos/fav')) return timeline({ qs: { fav: 1 }, tab: 'fav', title: 'Favorites', memories: false });
    if ((m = h.match(/^#\/photos\/immich(?:\/([\w-]+))?/))) return immichPage(m[1]);
    return timeline({ tab: '' });
  };
  PH.slideshow = (ids) => { src = { thumb, big, local: true }; slideshow(ids.map((id) => ({ id, w: 4, h: 3 }))); };
})();
