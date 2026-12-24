// Settings → Videos, Live TV, Photos (libraries, folders, cloud accounts, TMDB, Immich, channel lists)
(function () {
  const JD = window.JD;
  const { api, toast, modal, closeModal, esc, $, $$, isAdmin, ago, plural } = JD;
  const M = window.JDMedia;
  const KIND = { movies: 'Movies', tv: 'TV shows', home: 'Home videos', other: 'Other videos', photos: 'Photos' };

  M.settings = async function (tab, box) {
    if (tab === 'livetv') return liveTv(box);
    await libraries(tab, box);
    if (tab !== 'photos' && isAdmin()) { await optimizePanel(box); streamingPanel(box); }
  };

  // ---------- browser-ready copies ----------
  async function optimizePanel(box) {
    const o = await api('/api/media/optimize');
    const gb = (b) => (b / 1e9 >= 1 ? (b / 1e9).toFixed(1) + ' GB' : Math.round(b / 1e6) + ' MB');
    const el = document.createElement('div');
    el.className = 'panel'; el.style.marginTop = '16px';
    el.innerHTML = `<h3>Play everything without converting</h3>
      <div class="tip">Videos a browser can’t play as they are (old camera clips, MKV, AVI, HEVC…) get a browser-ready MP4 copy made in the background, one at a time at low priority. Then they start instantly on every TV, phone and computer. Your originals are never touched.</div>
      <div class="seg" id="optSeg" style="margin-top:10px">${[['anytime', 'Anytime'], ['night', 'Overnight (1–7 am)'], ['off', 'Off']].map(([k, n]) => `<button class="nav${o.mode === k ? ' on' : ''}" data-om="${k}">${n}</button>`).join('')}</div>
      <div class="tip" style="margin-top:10px">${o.running ? `Working on <b>${esc(o.current || '')}</b> · ` : ''}${o.todo ? `${o.todo.toLocaleString()} left to do · ` : 'All caught up · '}${o.usage.files.toLocaleString()} copies (${gb(o.usage.bytes)})${o.failedN ? ` · ${o.failedN} couldn’t be copied (they still play, converted live)` : ''}</div>
      <div class="field">${o.failedN ? '<button class="btn small nav" id="optRetry">Try the failed ones again</button>' : ''}${o.usage.files ? '<button class="btn small danger nav" id="optClear">Delete all copies</button>' : ''}</div>`;
    (box.querySelector('.settings') || box).appendChild(el);
    el.querySelectorAll('[data-om]').forEach((b) => b.onclick = async () => { await api('/api/media/optimize', { method: 'PUT', body: JSON.stringify({ mode: b.dataset.om }) }); el.querySelectorAll('[data-om]').forEach((x) => x.classList.toggle('on', x === b)); toast('Saved'); });
    el.querySelector('#optRetry')?.addEventListener('click', async () => { await api('/api/media/optimize/retry', { method: 'POST' }); toast('Trying again'); });
    el.querySelector('#optClear')?.addEventListener('click', async () => { if (!confirm('Delete all browser-ready copies? Those videos will convert while you watch again until new copies are made.')) return; await api('/api/media/optimize/clear', { method: 'POST' }); toast('Copies deleted'); el.remove(); optimizePanel(box); });
  }

  // ---------- which streaming services show on the Streaming page (all on unless hidden) ----------
  async function streamingPanel(box) {
    const sv = await api('/api/watch/services');
    const hidden = new Set(sv.hidden || []);
    const KINDS = [['sub', 'Subscriptions'], ['live', 'Live TV services'], ['sports', 'Sports'], ['free', 'Free']];
    const el = document.createElement('div');
    el.className = 'panel'; el.style.marginTop = '16px';
    el.innerHTML = `<h3>Streaming services</h3><div class="tip">Turn off the ones this home doesn’t use — they disappear from the Streaming page for everyone.</div>
      ${KINDS.map(([k, n]) => `<div class="tip" style="margin:12px 0 4px;font-weight:700">${n}</div><div class="svtoggles">${sv.all.filter((s) => s.kind === k).map((s) => `<label class="switch"><input type="checkbox" class="nav" data-svh="${s.id}" ${hidden.has(s.id) ? '' : 'checked'}>${esc(s.name)}</label>`).join('')}</div>`).join('')}
      <div class="field"><button class="btn small nav" id="svAll">Show all</button></div>`;
    (box.querySelector('.settings') || box).appendChild(el);
    const save = () => api('/api/watch/services', { method: 'PUT', body: JSON.stringify({ hidden: [...hidden] }) }).then(() => { M.resetServices && M.resetServices(); toast('Saved'); });
    el.querySelectorAll('[data-svh]').forEach((c) => c.onchange = () => { if (c.checked) hidden.delete(c.dataset.svh); else hidden.add(c.dataset.svh); save(); });
    el.querySelector('#svAll').onclick = () => { hidden.clear(); el.querySelectorAll('[data-svh]').forEach((c) => (c.checked = true)); save(); };
  }

  // ---------- libraries (Videos tab: movies/tv/home/other; Photos tab: photos) ----------
  async function libraries(tab, box) {
    const photos = tab === 'photos';
    const [libs, st, cl, set, im] = await Promise.all([api('/api/media/libraries'), api('/api/media/status'), api('/api/cloud'), isAdmin() ? api('/api/media/settings') : {}, photos ? api('/api/immich/status') : null]);
    const mine = libs.filter((l) => (photos ? l.kind === 'photos' : l.kind !== 'photos'));
    const admin = isAdmin();
    const scan = st.scan;
    box.innerHTML = `<div class="settings">
      ${!photos && admin ? `<div class="panel"><h3>Posters &amp; movie info (TMDB)</h3>
        <div class="tip">Free for personal use. Make an account at <a href="https://www.themoviedb.org/signup" target="_blank" rel="noopener">themoviedb.org</a>, then go to <a href="https://www.themoviedb.org/settings/api" target="_blank" rel="noopener">Settings → API</a>, ask for a key (choose “Developer”, personal use), and paste the <b>API Key</b> or the <b>API Read Access Token</b> here. The same key turns on Streaming (trending, coming soon, where to watch). Folders with their own <code>.nfo</code> and <code>poster.jpg</code> files are used first.</div>
        <div class="field"><input class="inp nav" id="tmdbK" placeholder="${set.tmdbKey ? 'Saved: ' + esc(set.tmdbKey) : 'Paste your TMDB key'}" autocomplete="off"><button class="btn small primary nav" id="tmdbS">Save</button>${set.tmdbKey ? '<button class="btn small nav" id="tmdbR">Refresh all info</button>' : ''}</div>
        <div class="tip">This product uses the TMDB API but is not endorsed or certified by TMDB.</div></div>` : ''}

      <div class="panel"><h3>${photos ? 'Photo libraries' : 'Video libraries'}</h3>
        <div class="tip">${photos ? 'Folders added here only show their pictures — any videos in the same folders stay out of Photos (add the folder to Home videos for those).' : 'Movies and TV get posters and info; Home videos are sorted by date. Folders added here only show their videos — pictures in the same folders stay out.'} A file found in two places shows once. Add as many folders as you like: they all go into the same library.</div>
        <div class="list" style="margin-top:10px">${mine.map((l) => `<div class="libbox">
          <div class="li"><span class="state ok">${esc(KIND[l.kind])}</span><div class="grow"><b>${esc(l.name)}</b><div class="tip">${l.count.toLocaleString()} ${l.kind === 'tv' ? 'shows' : l.kind === 'photos' ? 'photos' : 'videos'}</div></div>
            ${admin ? `<button class="btn small nav" data-addsrc="${l.id}">＋ Folder</button>${cl.remotes.length ? `<button class="btn small nav" data-addcloud="${l.id}">＋ Cloud folder</button>` : ''}<button class="btn small nav" data-renlib="${l.id}">Rename</button><button class="btn small danger nav" data-dellib="${l.id}">Remove</button>` : ''}</div>
          ${l.sources.map((s) => `<div class="li sub"><span class="state ${s.status === 'offline' ? 'bad' : 'ok'}">${s.mode === 'cloud' ? 'CLOUD' : s.mode === 'copy' ? 'COPIED' : s.status === 'offline' ? 'OFFLINE' : 'IN PLACE'}</span>
            <div class="grow"><code>${esc(s.mode === 'cloud' ? `${s.remote}:${s.path || '/'}` : s.path)}</code><div class="tip">${s.files.toLocaleString()} files${s.tags.length ? ' · tags: ' + s.tags.map(esc).join(', ') : ''}</div></div>
            ${admin ? `<button class="btn small nav" data-tagsrc="${s.id}" data-tags="${esc(s.tags.join(', '))}">Tags</button><button class="btn small nav" data-delsrc="${s.id}">${JD.icon(JD.I.trash)}</button>` : ''}</div>`).join('')}
        </div>`).join('') || '<div class="tip">None yet.</div>'}</div>
        ${admin ? `<div class="field"><button class="btn small primary nav" id="newLib">＋ Add ${photos ? 'photos' : 'videos'}</button></div>` : ''}</div>

      ${photos ? `<div class="panel"><h3>Immich (optional)</h3>
        <div class="tip">Already use Immich? Show its library here too — photos stay in Immich. Get an API key in Immich → Account settings → API keys.</div>
        <label class="switch" style="margin-top:10px"><input type="checkbox" class="nav" id="imOn" ${im.enabled ? 'checked' : ''} ${admin ? '' : 'disabled'}>Show my Immich library in Photos</label>
        <div class="field" id="imF" ${im.enabled ? '' : 'hidden'}><input class="inp nav" id="imU" value="${esc(im.url || '')}" placeholder="http://10.0.0.5:2283"><input class="inp nav" id="imK" placeholder="${im.hasKey ? 'Key saved — paste to change' : 'API key'}" autocomplete="off"><button class="btn small primary nav" id="imS">Connect</button></div></div>` : ''}

      <div class="panel"><h3>Cloud accounts</h3>
        <div class="tip">Google Drive, Box, Dropbox, OneDrive and more. Sign in once; then add cloud folders to any library, and choose to stream from the cloud or copy to the server. (Google <i>Photos</i> doesn’t let apps read your library anymore — use a Google Takeout export into a folder instead. iCloud Photos: sync it to a folder with the iCloud app.)</div>
        ${cl.available ? `<div class="list" style="margin-top:10px">${cl.remotes.map((r) => `<div class="li"><span class="state ok">${esc(r.typeName)}</span><div class="grow"><b>${esc(r.name)}</b></div>${admin ? `<button class="btn small nav" data-delrem="${esc(r.name)}">Disconnect</button>` : ''}</div>`).join('') || '<div class="tip">None connected.</div>'}</div>
          ${admin ? `<div class="field">${cl.types.map((t) => `<button class="btn small nav" data-conn="${t.id}" data-pw="${t.password ? 1 : ''}">＋ ${esc(t.name)}</button>`).join('')}</div>` : ''}` : '<div class="tip" style="color:var(--warn)">Cloud support (rclone) isn’t in this install. Rebuild with the latest version.</div>'}</div>

      ${admin ? `<div class="panel"><h3>Copies go to</h3><div class="tip">When you choose “copy” while adding a folder, the files go here. Folders you leave in place are never copied.</div>
        <div class="li" style="margin-top:10px"><div class="grow"><code>${esc(st.mediaFolder)}</code></div><button class="btn small nav" id="mfCh">Change…</button></div></div>` : ''}

      <div class="panel"><h3>Status</h3>
        <div class="tip" id="mScan">${scan.running ? `${esc(scan.phase)}… ${scan.todo ? `${scan.done} / ${scan.todo}` : ''}` : scan.last ? `Up to date · last checked ${ago(scan.last)}` : 'Not scanned yet'}${scan.copy?.running ? ` · copying ${scan.copy.done ?? ''}${scan.copy.files ? ' / ' + scan.copy.files : ''} ${esc(scan.copy.line || '')}` : ''}</div>
        <div class="tip">Video conversion: ${st.gpu ? '<b>graphics card</b> (fast)' : 'CPU — run <code>sudo sh jd-host-setup.sh</code> on the server to use your graphics card'}${st.streams.length ? ` · now playing: ${st.streams.map((s) => `${esc(s.user)} – ${esc(s.item)} (${esc(s.mode)})`).join(', ')}` : ''}</div>
        ${admin ? `<div class="field"><button class="btn small nav" id="mScanB">Scan now</button></div>` : ''}</div>
    </div>`;

    const again = () => JD.settingsPage(tab), re = () => { window.JDSpine?.refresh(); return again(); };      // the menu follows what was just added or removed
    if ($('#tmdbS')) $('#tmdbS').onclick = async () => { try { await api('/api/media/settings', { method: 'PUT', body: JSON.stringify({ tmdbKey: $('#tmdbK').value.trim() }) }); toast('TMDB key saved — fetching posters and info'); re(); } catch (e) { toast(esc(e.message), 8000); } };
    if ($('#tmdbR')) $('#tmdbR').onclick = async () => { await api('/api/media/rescrape', { method: 'POST', body: JSON.stringify({ all: true }) }); toast('Refreshing all info…'); };
    if ($('#newLib')) $('#newLib').onclick = () => newLibrary(photos, re);
    $$('[data-addsrc]').forEach((b) => b.onclick = () => addFolder(libs.find((l) => l.id === Number(b.dataset.addsrc)), libs, re));
    $$('[data-addcloud]').forEach((b) => b.onclick = () => addCloudFolder(libs.find((l) => l.id === Number(b.dataset.addcloud)), cl.remotes, re));
    $$('[data-renlib]').forEach((b) => b.onclick = async () => { const l = libs.find((x) => x.id === Number(b.dataset.renlib)); const n = prompt('Library name', l.name); if (n) { await api(`/api/media/libraries/${l.id}`, { method: 'PUT', body: JSON.stringify({ name: n }) }); re(); } });
    $$('[data-dellib]').forEach((b) => b.onclick = async () => { if (!confirm('Remove this library from JD? Your files are not touched.')) return; await api(`/api/media/libraries/${b.dataset.dellib}`, { method: 'DELETE' }); re(); });
    $$('[data-delsrc]').forEach((b) => b.onclick = async () => { if (!confirm('Remove this folder from the library? Your files are not touched.')) return; await api(`/api/media/sources/${b.dataset.delsrc}`, { method: 'DELETE' }); re(); });
    $$('[data-tagsrc]').forEach((b) => b.onclick = async () => { const t = prompt('Tags for everything in this folder (comma separated), e.g. home videos, kids', b.dataset.tags); if (t !== null) { await api(`/api/media/sources/${b.dataset.tagsrc}`, { method: 'PUT', body: JSON.stringify({ tags: t }) }); re(); } });
    $$('[data-delrem]').forEach((b) => b.onclick = async () => { if (!confirm('Disconnect this cloud account? Folders from it stop working.')) return; await api(`/api/cloud/${encodeURIComponent(b.dataset.delrem)}`, { method: 'DELETE' }); re(); });
    $$('[data-conn]').forEach((b) => b.onclick = () => connectCloud(b.dataset.conn, b.textContent.replace('＋ ', ''), !!b.dataset.pw, re));
    if ($('#mScanB')) $('#mScanB').onclick = async () => { await api('/api/media/scan', { method: 'POST' }); toast('Scanning…'); setTimeout(re, 1500); };
    if ($('#mfCh')) $('#mfCh').onclick = () => folderBrowser('Where should copies go?', 'Pick a folder with plenty of space.', async (p) => { await api('/api/media/settings', { method: 'PUT', body: JSON.stringify({ mediaFolder: p }) }); re(); });
    if ($('#imOn')) {
      $('#imOn').onchange = async (e) => { $('#imF').hidden = !e.target.checked; if (!e.target.checked) { await api('/api/immich/settings', { method: 'PUT', body: JSON.stringify({ enabled: false }) }); toast('Immich hidden'); window.JDSpine?.refresh(); } };
      $('#imS').onclick = async () => { try { const r = await api('/api/immich/settings', { method: 'PUT', body: JSON.stringify({ enabled: true, url: $('#imU').value, key: $('#imK').value }) }); toast(`Connected to Immich${r.user ? ' as ' + esc(r.user) : ''}`); re(); } catch (e) { toast(esc(e.message), 9000); } };
    }
    if (scan.running || scan.copy?.running) setTimeout(() => { if (location.hash.includes(`/settings/${tab}`) && !document.getElementById('modal')) again(); }, document.documentElement.classList.contains('tv') ? 8000 : 4000);
  }

  // Pick what it is, then the folder. There is one Movies, one TV, one Home videos and one Photos: new folders join it.
  async function newLibrary(photos, done) {
    const libs = await api('/api/media/libraries'), pick = (kind, name) => { closeModal(); addFolder(kind !== 'other' && libs.find((l) => l.kind === kind) || { id: null, kind, name: name || KIND[kind] }, libs, done); };
    if (photos) return pick('photos');
    modal(`<h2>What are you adding?</h2><div class="kinds">${['movies', 'tv', 'home', 'other'].map((k) => `<button class="btn nav" data-k="${k}">${KIND[k]}</button>`).join('')}</div>
      <div class="field" id="nlO" hidden><input class="inp nav" id="nlN" maxlength="60" placeholder="Name for the menu, like Sermons"><button class="btn primary nav" id="nlGo">Next</button></div>
      <div class="actions"><button class="btn nav" data-close>Cancel</button></div>`, (m) => {
      $$('[data-k]', m).forEach((b) => b.onclick = () => { if (b.dataset.k !== 'other') return pick(b.dataset.k); $('#nlO', m).hidden = false; $('#nlN', m).focus(); });
      $('#nlGo', m).onclick = () => { const n = $('#nlN', m).value.trim(); if (!n) return toast('Type a name first'); const have = libs.find((l) => l.kind === 'other' && l.name.toLowerCase() === n.toLowerCase()); if (have) { closeModal(); return addFolder(have, libs, done); } pick('other', n); };
    });
  }

  // folder browser with photo/video counts
  function folderBrowser(title, tip, onPick, extra = '', onRender) {
    let cur = '', last = null;
    const m = modal(`<h2>${esc(title)}</h2><div class="tip">${tip}</div><div class="browser"><div class="path" id="mbP"></div><div class="dirs" id="mbD"></div></div>${extra}
      <div class="actions"><button class="btn primary nav" id="mbGo" disabled>Use this folder</button><button class="btn nav" data-close>Cancel</button></div>`);
    const go = async (p) => {
      try {
        const r = await api(`/api/media/browse?path=${encodeURIComponent(p)}`);
        cur = r.path; last = r;
        $('#mbP', m).innerHTML = r.path ? `${r.parent !== null ? '<button class="chip nav" id="mbUp">Up</button>' : ''}<code>${esc(r.path)}</code>${r.counts ? `<span class="state ok">${r.counts.videos}${r.counts.more ? '+' : ''} videos</span><span class="state ok">${r.counts.photos}${r.counts.more ? '+' : ''} photos</span>` : ''}` : '<span class="tip">Pick a starting place</span>';
        $('#mbD', m).innerHTML = r.dirs.map((d) => `<button class="dir nav" data-p="${esc(d.path)}">${JD.icon(JD.I.folder)}<span>${esc(d.name)}</span>${d.drive ? `<span class="state ok">${d.network ? 'NETWORK · ' : ''}${JD.fmtSize(d.size)} DRIVE</span>` : ''}</button>`).join('') || '<div class="tip" style="padding:12px">No folders inside.</div>';
        $$('[data-p]', m).forEach((b) => b.onclick = () => go(b.dataset.p));
        if ($('#mbUp', m)) $('#mbUp', m).onclick = () => go(r.parent);
        $('#mbGo', m).disabled = !r.path;
        onRender && onRender(r, m);
        if (document.documentElement.classList.contains('tv') && !document.activeElement?.closest('.dirs, .path')) $('.dir', m)?.focus({ preventScroll: true });
      } catch (e) { toast(esc(e.message)); }
    };
    $('#mbGo', m).onclick = async () => { try { await onPick(cur, m, last); } catch (e) { toast(esc(e.message), 7000); } };
    go('');
    return m;
  }
  M.folderBrowser = folderBrowser;

  function addFolder(lib, libs, done) {
    const photos = lib.kind === 'photos';
    const other = libs.filter((l) => (photos ? l.kind === 'home' : l.kind === 'photos'));
    let how = 'link';
    folderBrowser(`Add a folder to ${lib.name}`, `JD only picks up ${photos ? 'pictures' : 'videos'} from it.${lib.kind === 'movies' ? ' Best: one folder per movie named like <code>Movie Name (2010)</code>.' : lib.kind === 'tv' ? ' Best: <code>Show Name/Season 1/Show Name - S01E02.mkv</code>.' : ''}`, async (p, m) => {
      const tags = $('#afT', m).value;
      if (!lib.id) lib.id = (await api('/api/media/libraries', { method: 'POST', body: JSON.stringify({ kind: lib.kind, name: lib.name }) })).id;      // only now, so backing out leaves nothing behind
      const r = await api(`/api/media/libraries/${lib.id}/sources`, { method: 'POST', body: JSON.stringify({ path: p, copy: how === 'copy', tags }) });
      const also = $('#afAlso', m);
      if (also && !also.hidden && $('#afAlsoC', m).checked && $('#afAlsoL', m).value) await api(`/api/media/libraries/${$('#afAlsoL', m).value}/sources`, { method: 'POST', body: JSON.stringify({ path: p, copy: how === 'copy', tags }) });
      closeModal();
      toast(r.copying ? 'Copying in the background — they show up as they arrive' : 'Added — indexing now (thumbnails and info follow)', 6000);
      done();
    }, `<div class="field"><label class="tip" style="width:100%">The files should…</label><div class="seg" id="afH"><button class="nav on" data-h="link">Stay where they are</button><button class="nav" data-h="copy">Be copied to the server’s media folder</button></div></div>
      <div class="field"><label class="tip" style="width:100%">Tags for everything in this folder (optional)</label><input class="inp nav" id="afT" placeholder="${photos ? 'family, vacations' : lib.kind === 'home' ? 'home videos' : 'action movies, kids'}"></div>
      <div class="field" id="afAlso" hidden><label class="switch"><input type="checkbox" id="afAlsoC"><span id="afAlsoT"></span></label><select class="inp nav" id="afAlsoL">${other.map((l) => `<option value="${l.id}">${esc(l.name)}</option>`).join('')}</select></div>`,
    (r, m) => {
      if (!m.dataset.wired) { m.dataset.wired = 1; $$('#afH button', m).forEach((b) => b.onclick = () => { how = b.dataset.h; $$('#afH button', m).forEach((x) => x.classList.toggle('on', x === b)); }); }
      const n = photos ? r.counts?.videos : r.counts?.photos;
      const box = $('#afAlso', m);
      box.hidden = !(n && other.length);
      if (!box.hidden) $('#afAlsoT', m).textContent = `This folder also has ${n}${r.counts.more ? '+' : ''} ${photos ? 'videos' : 'photos'} — add the folder to this library too, for those:`;
    });
  }

  async function addCloudFolder(lib, remotes, done) {
    let remote = remotes[0].name, cur = '', how = 'cloud';
    const m = modal(`<h2>Add a cloud folder to ${esc(lib.name)}</h2>
      <div class="seg" id="acR">${remotes.map((r, i) => `<button class="nav${i ? '' : ' on'}" data-r="${esc(r.name)}">${esc(r.name)} <small>${esc(r.typeName)}</small></button>`).join('')}</div>
      <div class="browser"><div class="path" id="acP"></div><div class="dirs" id="acD"></div></div>
      <div class="field"><div class="seg" id="acH"><button class="nav on" data-h="cloud">Stream from the cloud</button><button class="nav" data-h="copy">Copy to the server</button></div></div>
      <div class="field"><input class="inp nav" id="acT" placeholder="Tags (optional)"></div>
      <div class="actions"><button class="btn primary nav" id="acGo">Use this folder</button><button class="btn nav" data-close>Cancel</button></div>`);
    const go = async (p) => {
      $('#acD', m).innerHTML = '<div class="tip" style="padding:12px">Loading…</div>';
      try {
        const r = await api(`/api/cloud/${encodeURIComponent(remote)}/browse?path=${encodeURIComponent(p)}`);
        cur = r.path;
        $('#acP', m).innerHTML = `${cur ? '<button class="chip nav" id="acUp">Up</button>' : ''}<code>${esc(remote)}:/${esc(cur)}</code><span class="state ok">${r.videos} videos</span><span class="state ok">${r.photos} photos</span>`;
        $('#acD', m).innerHTML = r.dirs.map((d) => `<button class="dir nav" data-p="${esc(d.path)}">${JD.icon(JD.I.folder)}<span>${esc(d.name)}</span></button>`).join('') || '<div class="tip" style="padding:12px">No folders inside.</div>';
        $$('[data-p]', m).forEach((b) => b.onclick = () => go(b.dataset.p));
        if ($('#acUp', m)) $('#acUp', m).onclick = () => go(cur.split('/').slice(0, -1).join('/'));
      } catch (e) { $('#acD', m).innerHTML = `<div class="tip" style="padding:12px;color:var(--bad)">${esc(e.message)}</div>`; }
    };
    $$('#acR button', m).forEach((b) => b.onclick = () => { remote = b.dataset.r; $$('#acR button', m).forEach((x) => x.classList.toggle('on', x === b)); go(''); });
    $$('#acH button', m).forEach((b) => b.onclick = () => { how = b.dataset.h; $$('#acH button', m).forEach((x) => x.classList.toggle('on', x === b)); });
    $('#acGo', m).onclick = async () => {
      try { const r = await api(`/api/media/libraries/${lib.id}/sources`, { method: 'POST', body: JSON.stringify({ cloud: { remote, path: cur }, copy: how === 'copy', tags: $('#acT', m).value }) }); closeModal(); toast(r.copying ? 'Copying from the cloud in the background' : 'Added — indexing the cloud folder', 6000); done(); }
      catch (e) { toast(esc(e.message)); }
    };
    go('');
  }

  function connectCloud(type, name, password, done) {
    if (password) {
      modal(`<h2>Connect ${esc(name)}</h2><div class="field"><input class="inp nav" id="ccN" placeholder="A short name, like nas"></div>
        ${type === 'webdav' ? '<div class="field"><input class="inp nav" id="ccU" placeholder="https://cloud.example.com/remote.php/dav/files/you"></div>' : ''}
        <div class="field"><input class="inp nav" id="ccUser" placeholder="User name / email"><input class="inp nav" id="ccP" type="password" placeholder="Password or app password"></div>
        <div class="actions"><button class="btn primary nav" id="ccGo">Connect</button><button class="btn nav" data-close>Cancel</button></div>`, (m) => {
        $('#ccGo', m).onclick = async () => { try { await api('/api/cloud/direct', { method: 'POST', body: JSON.stringify({ type, name: $('#ccN', m).value.trim(), url: $('#ccU', m)?.value, vendor: type === 'webdav' ? 'nextcloud' : undefined, user: $('#ccUser', m).value, pass: $('#ccP', m).value }) }); closeModal(); toast('Connected'); done(); } catch (e) { toast(esc(e.message), 8000); } };
      });
      return;
    }
    const m = modal(`<h2>Connect ${esc(name)}</h2>
      <div class="field"><label class="tip" style="width:100%">1. Give it a short name</label><input class="inp nav" id="ccN" value="${esc(type === 'drive' ? 'gdrive' : type)}"><button class="btn small primary nav" id="ccStart">Sign in…</button></div>
      <div id="ccStep2" hidden><div class="tip">2. A ${esc(name)} sign-in page opened in a new tab. Sign in and allow access. It then goes to a page that <b>won’t load</b> (an address starting with <code>http://127.0.0.1:53682/</code>) — that’s expected.</div>
        <div class="field"><label class="tip" style="width:100%">3. Copy that whole address from the address bar and paste it here:</label><input class="inp nav" id="ccURL" placeholder="http://127.0.0.1:53682/?state=…&code=…"><button class="btn small primary nav" id="ccFin">Finish</button></div>
        <div class="tip" id="ccLink"></div></div>
      <div class="actions"><button class="btn nav" data-close>Cancel</button></div>`);
    $('#ccStart', m).onclick = async () => {
      try {
        const r = await api('/api/cloud/auth/start', { method: 'POST', body: JSON.stringify({ type, name: $('#ccN', m).value.trim() }) });
        $('#ccStep2', m).hidden = false;
        $('#ccLink', m).innerHTML = `Didn’t open? <a href="${esc(r.url)}" target="_blank" rel="noopener">Open the sign-in page</a>`;
        window.open(r.url, '_blank', 'noopener');
        $('#ccURL', m).focus();
      } catch (e) { toast(esc(e.message), 7000); }
    };
    $('#ccFin', m).onclick = async () => {
      try { await api('/api/cloud/auth/finish', { method: 'POST', body: JSON.stringify({ name: $('#ccN', m).value.trim(), url: $('#ccURL', m).value }) }); closeModal(); toast(`${esc(name)} connected — now add a cloud folder to a library`, 6000); done(); }
      catch (e) { toast(esc(e.message), 8000); }
    };
  }

  // ---------- Live TV ----------
  async function liveTv(box) {
    const [srcs, presets] = await Promise.all([api('/api/tv/sources'), api('/api/tv/presets')]);
    const admin = isAdmin();
    box.innerHTML = `<div class="settings">
      <div class="panel"><h3>Your channel lists</h3>
        <div class="list">${srcs.map((s) => `<div class="li"><span class="state ${s.error ? 'bad' : s.enabled ? 'ok' : ''}">${s.error ? 'PROBLEM' : s.enabled ? 'ON' : 'OFF'}</span>
          <div class="grow"><b>${esc(s.name)}</b><div class="tip">${s.channels.toLocaleString()} channels${s.check === 'checking' ? ' · checking which play…' : s.checkedn ? ` · ${s.working.toLocaleString()} working` : ''}${s.epg_url ? ` · guide: ${esc(s.epg || 'yes')}` : ' · no guide'}${s.error ? ` · ${esc(s.error)}` : ''}${s.updated_at ? ` · updated ${ago(s.updated_at)}` : ''}</div></div>
          ${admin ? `<label class="switch"><input type="checkbox" class="nav" data-en="${s.id}" ${s.enabled ? 'checked' : ''}>On</label><button class="btn small nav" data-epg="${s.id}" data-u="${esc(s.epg_url || '')}">Guide…</button><button class="btn small nav" data-ref="${s.id}">${JD.icon(JD.I.refresh)}</button><button class="btn small nav" data-del="${s.id}">${JD.icon(JD.I.trash)}</button>` : ''}</div>`).join('') || '<div class="tip">None yet — add one below.</div>'}</div></div>
      ${admin ? `<div class="panel"><h3>Popular free channel lists</h3>
        <div class="tip">Free, legal-to-watch streams collected by public projects. Channels come and go — JD refreshes the lists twice a day.</div>
        <div class="presets">${presets.map((p) => `<div class="preset${p.added ? ' on' : ''}"><b>${esc(p.name)}</b>${p.recommended ? '<span class="state ok">RECOMMENDED</span>' : ''}<p class="tip">${esc(p.note)}</p>${p.added ? '<span class="state ok">ADDED</span>' : `<button class="btn small nav" data-pre="${p.id}">Add</button>`}</div>`).join('')}</div></div>
      <div class="panel"><h3>Add your own</h3>
        <div class="tip">Any M3U / M3U8 playlist link (from an IPTV service you pay for, an HDHomeRun, etc.) and, optionally, its XMLTV guide link.</div>
        <div class="field"><input class="inp nav" id="lvN" placeholder="Name"><input class="inp nav" id="lvU" placeholder="https://…/playlist.m3u"></div>
        <div class="field"><input class="inp nav" id="lvE" placeholder="Guide (XMLTV) link — optional"><button class="btn small primary nav" id="lvAdd">Add</button></div></div>` : ''}
    </div>`;
    const re = () => JD.settingsPage('livetv');
    $$('[data-pre]').forEach((b) => b.onclick = async () => { b.disabled = true; await api('/api/tv/sources', { method: 'POST', body: JSON.stringify({ preset: b.dataset.pre }) }); toast('Added — loading channels…'); setTimeout(re, 2500); });
    $$('[data-en]').forEach((b) => b.onchange = () => api(`/api/tv/sources/${b.dataset.en}`, { method: 'PUT', body: JSON.stringify({ enabled: b.checked }) }));
    $$('[data-ref]').forEach((b) => b.onclick = async () => { await api(`/api/tv/sources/${b.dataset.ref}`, { method: 'PUT', body: JSON.stringify({ refresh: true }) }); toast('Refreshing…'); setTimeout(re, 3000); });
    $$('[data-del]').forEach((b) => b.onclick = async () => { if (confirm('Remove this channel list?')) { await api(`/api/tv/sources/${b.dataset.del}`, { method: 'DELETE' }); re(); } });
    $$('[data-epg]').forEach((b) => b.onclick = async () => { const u = prompt('Guide (XMLTV) link for this list — blank for none', b.dataset.u); if (u !== null) { await api(`/api/tv/sources/${b.dataset.epg}`, { method: 'PUT', body: JSON.stringify({ epg: u.trim() }) }); toast('Loading the guide…'); setTimeout(re, 3000); } });
    if ($('#lvAdd')) $('#lvAdd').onclick = async () => { try { await api('/api/tv/sources', { method: 'POST', body: JSON.stringify({ name: $('#lvN').value, url: $('#lvU').value, epg: $('#lvE').value }) }); toast('Added — loading channels…'); setTimeout(re, 2500); } catch (e) { toast(esc(e.message)); } };
  }
})();
