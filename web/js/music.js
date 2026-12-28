// Music: radio, Spotify, Apple Music and YouTube Music playing inside JD, with one "now playing" bar
// that stays put while you move around the app; plus the other music services as shortcuts.
(() => {
  const { api, toast, esc, $, $$, setCrumbs, backdrop, setGlow, isAdmin, modal, closeModal } = window.JD;
  const view = document.getElementById('view');
  const M = {};
  let CFG = null;
  const cfg = async (fresh) => (CFG && !fresh ? CFG : (CFG = await api('/api/music/config')));
  const loadScript = (src) => new Promise((ok, no) => { if (document.querySelector(`script[src="${src}"]`)) return ok(); const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => no(new Error('Couldn’t load ' + new URL(src).host)); document.head.appendChild(s); });
  const tabs = (on) => `<div class="tabs">${[['radio', 'Radio'], ['spotify', 'Spotify'], ['apple', 'Apple Music'], ['youtube', 'YouTube Music'], ['services', 'More services']].map(([k, n]) => `<a class="chip nav${on === k ? ' on' : ''}" href="#/music/${k}">${n}</a>`).join('')}</div>`;
  const initial = (t) => `<span class="mletter">${esc((t || '?').trim()[0] || '?')}</span>`;

  // ================= one player for everything =================
  const P = { src: null, item: null, playing: false };
  const bar = document.createElement('div');
  bar.id = 'mbar'; bar.hidden = true;
  bar.innerHTML = `<div class="mb-art" id="mbArt"></div><div class="mb-t"><b id="mbTitle"></b><span id="mbSub"></span></div>
    <div class="mb-c"><button class="nav" id="mbPrev" aria-label="Previous">⏮</button><button class="nav mb-pp" id="mbPP" aria-label="Play or pause">▶</button><button class="nav" id="mbNext" aria-label="Next">⏭</button></div>
    <input type="range" id="mbVol" min="0" max="100" value="80" aria-label="Volume" class="nav"><button class="nav" id="mbFull" aria-label="Full-screen player" title="Full-screen player">⤢</button><button class="nav mb-x" id="mbStop" aria-label="Stop">✕</button>`;
  document.body.appendChild(bar);
  const ytBox = document.createElement('div'); ytBox.id = 'ytBox'; ytBox.hidden = true;
  ytBox.innerHTML = '<div class="yt-top"><button class="nav" id="ytBig">Open player</button><button class="nav" id="ytX">✕ Close</button></div><div class="yt-v"></div>';
  document.body.appendChild(ytBox);
  // Big "now playing" panel: the screen splits while music plays on the Music pages
  const np = document.createElement('aside');
  np.id = 'mnp'; np.hidden = true;
  np.innerHTML = `<div class="np-bg" id="npBg"></div><canvas class="np-viz" id="npViz"></canvas><div class="np-top"><span id="npSrc"></span><span><button class="nav np-hide np-skinb" id="npSkin" title="Player look">Look</button> <button class="nav np-hide" id="npFull" aria-label="Full screen" title="Full screen">⤢</button> <button class="nav np-hide" id="npHide" aria-label="Hide player">⟩</button> <button class="nav np-hide np-skinb" id="npStop">✕ Stop</button></span></div>
    <div class="np-art" id="npArt"></div><h2 id="npTitle"></h2><div class="np-sub" id="npSub"></div>
    <div class="np-seek"><span id="npPos">0:00</span><input type="range" id="npBar" min="0" max="1000" value="0" class="nav" aria-label="Position"><span id="npDur"></span></div>
    <div class="np-c"><button class="nav" id="npShuf" aria-label="Shuffle" title="Shuffle">⤮</button><button class="nav" id="npPrev" aria-label="Previous" title="Previous">⏮</button><button class="nav" id="npBack" aria-label="Back 10 seconds" title="Back 10 s">↺10</button>
      <button class="nav np-pp" id="npPP" aria-label="Play or pause">▶</button><button class="nav" id="npFwd" aria-label="Forward 10 seconds" title="Forward 10 s">10↻</button><button class="nav" id="npNext" aria-label="Next" title="Next">⏭</button><button class="nav" id="npRep" aria-label="Repeat" title="Repeat">↻</button></div>
    <div class="np-vol">🔈<input type="range" id="npVol" min="0" max="100" value="80" class="nav" aria-label="Volume">🔊</div>
    <h3 class="np-h" id="npUpH">Up next</h3><div class="np-q" id="npQ"></div>`;
  document.body.appendChild(np);
  const SRC_NAME = { radio: 'Radio', spotify: 'Spotify', apple: 'Apple Music', youtube: 'YouTube Music' };
  const fmt = (s) => { s = Math.max(0, Math.floor(s || 0)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
  const wantPanel = () => P.src && (location.hash || '').startsWith('#/music') && localStorage.getItem('jd.mnp') !== '0';
  function layout() {
    const on = !!wantPanel();
    np.hidden = !on; document.body.classList.toggle('mnp-open', on);
    bar.hidden = !P.src || on; document.body.classList.toggle('has-mbar', !!P.src && !on);
    np.classList.toggle('yt', P.src === 'youtube');
    if (on) { applySkin(); tickPanel(); viz(); }
    dock();
  }
  // YouTube's picture sits in the panel where the cover goes; on other pages it's the small window in the corner
  function dock() {
    const on = !np.hidden && !ytBox.hidden, st = ytBox.style;
    ytBox.classList.toggle('docked', on);
    if (!on) { st.left = st.top = st.width = st.height = st.zIndex = ''; return; }
    const b = $('#npArt').getBoundingClientRect();
    st.left = `${b.left}px`; st.top = `${b.top}px`; st.width = `${b.width}px`; st.height = `${b.height}px`; st.zIndex = np.classList.contains('full') ? 201 : 56;
  }
  new ResizeObserver(dock).observe($('#npArt')); new ResizeObserver(dock).observe(np);
  window.addEventListener('resize', dock); np.addEventListener('scroll', dock, true);
  window.addEventListener('hashchange', () => setTimeout(layout, 0));
  $('#npHide').onclick = () => { if (np.classList.contains('full')) return exitFull(); localStorage.setItem('jd.mnp', '0'); layout(); };
  // ---- full screen: big art, blurred backdrop, moving visual ----
  function enterFull() { np.classList.add('full'); (P.src === 'youtube' ? document.documentElement : np).requestFullscreen?.().catch(() => {}); setTimeout(dock, 60); $('#npFull').textContent = '⤡'; viz(); }
  function exitFull() { np.classList.remove('full'); if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); setTimeout(dock, 60); $('#npFull').textContent = '⤢'; }
  $('#npFull').onclick = () => (np.classList.contains('full') ? exitFull() : enterFull());
  document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && np.classList.contains('full')) exitFull(); });
  np.addEventListener('keydown', (e) => { if (e.key === 'Escape' && np.classList.contains('full')) { e.stopPropagation(); exitFull(); } });
  M.fullscreen = () => { if (P.src) { localStorage.setItem('jd.mnp', '1'); if (!(location.hash || '').startsWith('#/music')) location.hash = '#/music/' + P.src; setTimeout(() => { layout(); enterFull(); }, 300); } };
  // ---- player looks: follow the theme, or pick one (Modern, Winamp-style, Media Player-style) ----
  const SKINS = { auto: 'Match my theme', modern: 'Modern', winamp: 'Classic (Winamp style)', wmp: 'Media Player (2000s gloss)' };
  const THEME_SKIN = { y90: 'winamp', y80: 'winamp', y2000: 'wmp' };
  const skin = () => { const k = localStorage.getItem('jd.mskin') || 'auto'; return k === 'auto' ? THEME_SKIN[document.documentElement.dataset.theme] || 'modern' : k; };
  const applySkin = () => { np.dataset.skin = skin(); bar.dataset.skin = skin(); };
  $('#npSkin').onclick = () => {
    const keys = Object.keys(SKINS), cur = localStorage.getItem('jd.mskin') || 'auto';
    const nx = keys[(keys.indexOf(cur) + 1) % keys.length];
    localStorage.setItem('jd.mskin', nx); applySkin(); viz(); toast(`Player look: ${SKINS[nx]}${nx === 'auto' ? ` (${SKINS[skin()]})` : ''}`);
  };
  new MutationObserver(applySkin).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  applySkin();
  // Radio plays through JD, so its real sound drives the bars; Spotify/Apple are protected streams, so the bars just move with the beat-ish
  let actx = null, analyser = null, vizRaf = 0;
  function radioAnalyser() {
    if (analyser || !window.AudioContext) return;
    try { actx = new AudioContext(); const src = actx.createMediaElementSource(radio); analyser = actx.createAnalyser(); analyser.fftSize = 256; src.connect(analyser); analyser.connect(actx.destination); } catch { analyser = null; }
  }
  function viz() {
    cancelAnimationFrame(vizRaf);
    const c = $('#npViz'), g = c.getContext('2d');
    const bins = new Uint8Array(128), peaks = new Float32Array(64);
    let t = 0;
    const accent = () => getComputedStyle(np).getPropertyValue('--accent').trim() || '#4FD1C5';
    const draw = () => {
      if (np.hidden) return;
      const sk = np.dataset.skin, full = np.classList.contains('full');
      if (!full && sk === 'modern') return;            // the modern side panel has no visual; full screen and the classic looks do
      const w = (c.width = c.clientWidth * devicePixelRatio), h = (c.height = c.clientHeight * devicePixelRatio);
      if (!w || !h) { vizRaf = requestAnimationFrame(draw); return; }
      g.clearRect(0, 0, w, h);
      let real = false;
      if (P.src === 'radio' && analyser) { analyser.getByteFrequencyData(bins); real = bins.some((v) => v > 0); }
      t += P.playing ? 0.045 : 0.006;
      const level = (i, n) => { const v = real ? bins[Math.floor((i / n) * 100)] / 255 : P.playing ? 0.35 + 0.3 * Math.sin(t * 2.1 + i * 0.35) * Math.sin(t * 0.7 + i * 0.12) + 0.25 * Math.abs(Math.sin(t * 3.3 + i * 0.9)) : 0.04; return Math.max(0.02, Math.min(1, v)); };
      if (sk === 'winamp') {
        // classic segmented spectrum: green -> yellow -> red, with falling peaks
        if (!full) { g.fillStyle = '#000'; g.fillRect(0, 0, w, h); }
        const n = full ? 48 : 28, bw = w / n, seg = Math.max(3, h / 18);
        for (let i = 0; i < n; i++) {
          const v = level(i, n), segs = Math.round((v * h) / seg);
          for (let k = 0; k < segs; k++) { const f = k / (h / seg); g.fillStyle = f > 0.8 ? '#ff3b1f' : f > 0.55 ? '#f5d211' : '#19e619'; g.fillRect(i * bw + 1, h - (k + 1) * seg + 1, bw - 2, seg - 2); }
          peaks[i] = Math.max(v, peaks[i] - 0.012); g.fillStyle = '#d0d0d0'; g.fillRect(i * bw + 1, h - peaks[i] * h - 2, bw - 2, 2);
        }
      } else if (sk === 'wmp') {
        // 2000s "ambience": glowing rings that breathe with the music
        const cx = w / 2, cy = h / 2, R = Math.min(w, h) * 0.32;
        for (let ring = 0; ring < 5; ring++) {
          g.beginPath();
          for (let a = 0; a <= 64; a++) { const ang = (a / 64) * Math.PI * 2, v = level((a + ring * 7) % 64, 64); const r = R * (0.45 + ring * 0.16) + v * R * 0.35 * Math.sin(t * 2 + ring); g.lineTo(cx + Math.cos(ang + t * (0.2 + ring * 0.05)) * r, cy + Math.sin(ang + t * (0.2 + ring * 0.05)) * r); }
          g.closePath(); g.strokeStyle = `hsla(${200 + ring * 18}, 90%, ${55 + ring * 5}%, ${0.55 - ring * 0.07})`; g.lineWidth = 2.5 * devicePixelRatio; g.shadowColor = '#3aa0ff'; g.shadowBlur = 18; g.stroke();
        }
        g.shadowBlur = 0;
      } else {
        // modern: soft bars in the theme's accent colour
        const n = 64, bw = w / n; g.fillStyle = accent();
        for (let i = 0; i < n; i++) { const v = level(i, n), bh = v * h * 0.9; g.globalAlpha = 0.25 + v * 0.55; g.beginPath(); g.roundRect ? g.roundRect(i * bw + bw * 0.18, h - bh, bw * 0.64, bh, bw * 0.3) : g.rect(i * bw + bw * 0.18, h - bh, bw * 0.64, bh); g.fill(); }
        g.globalAlpha = 1;
      }
      vizRaf = requestAnimationFrame(draw);
    };
    draw();
  }

  let seeking = false;
  $('#npBar').addEventListener('input', () => { seeking = true; });
  $('#npBar').addEventListener('change', async (e) => { const st = await engines[P.src]?.state?.(); if (st?.dur) await engines[P.src].seek(Number(e.target.value) / 1000 * st.dur); seeking = false; });
  $('#npPP').onclick = () => engines[P.src]?.toggle();
  $('#npPrev').onclick = () => engines[P.src]?.prev?.();
  $('#npNext').onclick = () => engines[P.src]?.next?.();
  $('#npBack').onclick = async () => { const st = await engines[P.src]?.state?.(); if (st?.dur) engines[P.src].seek(Math.max(0, st.pos - 10)); };
  $('#npFwd').onclick = async () => { const st = await engines[P.src]?.state?.(); if (st?.dur) engines[P.src].seek(Math.min(st.dur - 1, st.pos + 10)); };
  $('#npShuf').onclick = async () => { await engines[P.src]?.shuffle?.(); tickPanel(); };
  $('#npRep').onclick = async () => { await engines[P.src]?.repeat?.(); tickPanel(); };
  $('#npVol').oninput = (e) => { $('#mbVol').value = e.target.value; engines[P.src]?.vol(Number(e.target.value) / 100); };
  let npT = 0, qKey = '';
  async function tickPanel() {
    clearTimeout(npT);
    if (np.hidden || !P.src) return;
    const it = P.item || {};
    $('#npSrc').textContent = SRC_NAME[P.src] || '';
    $('#npTitle').textContent = it.title || ''; $('#npSub').textContent = it.sub || '';
    const artKey = it.art || it.title;
    if ($('#npArt').dataset.k !== artKey) { $('#npArt').dataset.k = artKey; $('#npArt').innerHTML = it.art ? `<img src="${esc(it.art)}" alt="" onerror="this.remove()">` : initial(it.title); $('#npBg').style.backgroundImage = it.art ? `url("${it.art.replace(/"/g, '%22')}")` : ''; }
    $('#npPP').textContent = P.playing ? '❚❚' : '▶';
    let st = null; try { st = await engines[P.src]?.state?.(); } catch {}
    const live = !st || !st.dur;
    $('.np-seek', np).style.visibility = live ? 'hidden' : '';
    for (const id of ['npBack', 'npFwd']) $('#' + id).hidden = live;
    for (const id of ['npPrev', 'npNext']) $('#' + id).hidden = P.src === 'radio';
    $('#npShuf').hidden = !engines[P.src]?.shuffle; $('#npRep').hidden = !engines[P.src]?.repeat;
    if (st) {
      if (!live) { $('#npPos').textContent = fmt(st.pos); $('#npDur').textContent = fmt(st.dur); if (!seeking) $('#npBar').value = Math.round((st.pos / st.dur) * 1000); }
      $('#npShuf').classList.toggle('on', !!st.shuffle);
      $('#npRep').classList.toggle('on', !!st.repeat); $('#npRep').textContent = st.repeat === 'one' ? '↻1' : '↻';
      const next = st.next || [];
      const k = next.map((n) => n.title).join('|');
      if (k !== qKey) {
        qKey = k;
        $('#npUpH').hidden = !next.length;
        $('#npQ').innerHTML = next.map((n, i) => `<button class="np-qi nav" data-qi="${i}">${n.art ? `<img src="${esc(n.art)}" alt="" loading="lazy">` : initial(n.title)}<span><b>${esc(n.title)}</b><small>${esc(n.sub || '')}</small></span></button>`).join('');
        $$('[data-qi]', np).forEach((b) => b.onclick = () => engines[P.src]?.jump?.(next[Number(b.dataset.qi)]));
      }
    } else { $('#npUpH').hidden = true; $('#npQ').innerHTML = P.src === 'radio' ? '<div class="tip">Live radio</div>' : ''; qKey = ''; }
    npT = setTimeout(tickPanel, 1000);
  }
  function show(item, src) {
    P.item = item; P.src = src;
    $('#mbTitle').textContent = item.title || ''; $('#mbSub').textContent = item.sub || '';
    $('#mbArt').innerHTML = item.art ? `<img src="${esc(item.art)}" alt="" onerror="this.remove()">` : initial(item.title);
    $('#mbPrev').hidden = $('#mbNext').hidden = src === 'radio';
    layout();
  }
  function setPlaying(on) { P.playing = on; $('#mbPP').textContent = on ? '❚❚' : '▶'; $('#npPP').textContent = on ? '❚❚' : '▶'; }
  async function stopAll(except) {
    if (except !== 'radio') { radio.pause(); radio.removeAttribute('src'); radio.load(); if (hls) { hls.destroy(); hls = null; } }
    if (except !== 'spotify' && SP.player && P.src === 'spotify') await SP.player.pause().catch(() => {});
    if (except !== 'apple' && AM.mk && P.src === 'apple') { try { AM.mk.stop(); } catch {} }
    if (except !== 'youtube') { $('.yt-v', ytBox).innerHTML = ''; ytBox.hidden = true; }
  }
  const amArt = (a, n = 300) => (a?.url || '').replace('{w}x{h}', `${n}x${n}`);
  const engines = {
    radio: { toggle: () => (radio.paused ? radio.play().catch(() => {}) : radio.pause()), vol: (v) => { radio.volume = v; }, state: () => null },
    spotify: {
      toggle: () => SP.player?.togglePlay(), next: () => SP.player?.nextTrack(), prev: () => SP.player?.previousTrack(), vol: (v) => SP.player?.setVolume(v),
      state: async () => {
        const s = await SP.player?.getCurrentState(); if (!s) return null;
        SP.ctx = s.context?.uri || null;
        return { pos: s.position / 1000, dur: s.duration / 1000, shuffle: s.shuffle, repeat: s.repeat_mode === 2 ? 'one' : s.repeat_mode === 1 ? 'all' : null,
          next: (s.track_window.next_tracks || []).map((t) => ({ title: t.name, sub: t.artists.map((a) => a.name).join(', '), art: t.album.images[0]?.url, uri: t.uri })) };
      },
      seek: (sec) => SP.player?.seek(Math.round(sec * 1000)),
      shuffle: async () => { const s = await SP.player.getCurrentState(); await sp(`/me/player/shuffle?state=${!s?.shuffle}&device_id=${SP.device}`, { method: 'PUT' }).catch((e) => toast(esc(e.message))); },
      repeat: async () => { const s = await SP.player.getCurrentState(); const nxt = ['context', 'track', 'off'][s?.repeat_mode ?? 0]; await sp(`/me/player/repeat?state=${nxt}&device_id=${SP.device}`, { method: 'PUT' }).catch((e) => toast(esc(e.message))); },
      jump: (n) => sp(`/me/player/play?device_id=${SP.device}`, { method: 'PUT', body: JSON.stringify(SP.ctx ? { context_uri: SP.ctx, offset: { uri: n.uri } } : { uris: [n.uri] }) }).catch((e) => toast(esc(e.message)))
    },
    apple: {
      toggle: () => (AM.mk.isPlaying ? AM.mk.pause() : AM.mk.play()), next: () => AM.mk.skipToNextItem(), prev: () => AM.mk.skipToPreviousItem(), vol: (v) => { AM.mk.volume = v; },
      state: () => {
        const mk = AM.mk; if (!mk) return null;
        const items = mk.queue?.items || [], at = mk.queue?.position ?? 0;
        return { pos: mk.currentPlaybackTime || 0, dur: mk.currentPlaybackDuration || 0, shuffle: !!mk.shuffleMode, repeat: mk.repeatMode === 1 ? 'one' : mk.repeatMode === 2 ? 'all' : null,
          next: items.slice(at + 1, at + 16).map((x, i) => ({ title: x.title || x.attributes?.name, sub: x.artistName || x.attributes?.artistName, art: amArt(x.attributes?.artwork, 120), index: at + 1 + i })) };
      },
      seek: (sec) => AM.mk.seekToTime(sec),
      shuffle: () => { AM.mk.shuffleMode = AM.mk.shuffleMode ? 0 : 1; },
      repeat: () => { AM.mk.repeatMode = AM.mk.repeatMode === 0 ? 2 : AM.mk.repeatMode === 2 ? 1 : 0; },
      jump: (n) => AM.mk.changeToMediaAtIndex(n.index)
    },
    youtube: { toggle: () => { yt(P.playing ? 'pauseVideo' : 'playVideo'); setPlaying(!P.playing); }, next: () => yt('nextVideo'), prev: () => yt('previousVideo'), vol: (v) => yt('setVolume', [Math.round(v * 100)]), state: () => null }
  };
  $('#mbPP').onclick = () => engines[P.src]?.toggle();
  $('#mbNext').onclick = () => engines[P.src]?.next?.();
  $('#mbFull').onclick = () => M.fullscreen();
  $('#mbPrev').onclick = () => engines[P.src]?.prev?.();
  $('#mbVol').oninput = (e) => engines[P.src]?.vol(Number(e.target.value) / 100);
  async function stop() {
    const lost = np.contains(document.activeElement) || ytBox.contains(document.activeElement) || bar.contains(document.activeElement);
    if (np.classList.contains('full')) exitFull();
    await stopAll(); setPlaying(false); P.src = null; layout();
    const f = lost && document.querySelector('#view .nav'); if (f) window.JDNav ? window.JDNav.focus(f) : f.focus({ preventScroll: true });
  }
  $('#mbStop').onclick = $('#npStop').onclick = $('#ytX').onclick = stop;
  $('#ytBig').onclick = () => { localStorage.setItem('jd.mnp', '1'); if ((location.hash || '').startsWith('#/music')) layout(); else location.hash = '#/music/youtube'; setTimeout(() => { const f = $('#npPP'); if (!np.hidden) window.JDNav ? window.JDNav.focus(f) : f.focus(); }, 500); };
  // Back: out of the full-screen player first; and on the Home screen, where there's nothing left to go back to, it closes the YouTube window
  document.addEventListener('nav:back', (e) => {
    if ($('#modal') || $('#spine.wide')) return;
    if (np.classList.contains('full')) { e.stopImmediatePropagation(); return exitFull(); }
    if (ytBox.hidden || (location.hash || '#/') !== '#/') return;
    e.stopImmediatePropagation(); stop();
    history.replaceState(history.state, '', '#/-'); setTimeout(() => history.replaceState(history.state, '', '#/'), 0);      // (so the TV app doesn't count this press as leaving JD)
  }, true);
  // With a remote, YouTube's frame must never swallow the buttons
  window.addEventListener('blur', () => setTimeout(() => {
    const f = document.activeElement; if (!f || f.tagName !== 'IFRAME' || !ytBox.contains(f) || !document.documentElement.classList.contains('tv') || document.documentElement.classList.contains('desk')) return;
    const t = np.hidden ? $('#ytX') : $('#npPP'); window.focus(); f.blur(); window.JDNav ? window.JDNav.focus(t) : t.focus();
  }, 0));
  // Tapping the mini bar opens the big player
  $('#mbArt').onclick = $('.mb-t', bar).onclick = () => { localStorage.setItem('jd.mnp', '1'); if (!(location.hash || '').startsWith('#/music')) location.hash = `#/music/${P.src === 'radio' ? 'radio' : P.src}`; else layout(); };
  // Remote / keyboard media keys control music when no video is on screen
  document.addEventListener('nav:playpause', (e) => { if (!P.src || [...document.querySelectorAll('video')].some((v) => v.currentSrc && !v.paused)) return; e.preventDefault(); engines[P.src].toggle(); });
  document.addEventListener('nav:next', () => P.src && engines[P.src].next?.());
  document.addEventListener('nav:prev', () => P.src && engines[P.src].prev?.());
  if ('mediaSession' in navigator) {
    navigator.mediaSession.setActionHandler('play', () => P.src && !P.playing && engines[P.src].toggle());
    navigator.mediaSession.setActionHandler('pause', () => P.src && P.playing && engines[P.src].toggle());
    navigator.mediaSession.setActionHandler('nexttrack', () => P.src && engines[P.src].next?.());
    navigator.mediaSession.setActionHandler('previoustrack', () => P.src && engines[P.src].prev?.());
  }
  const meta = (item) => { if ('mediaSession' in navigator && window.MediaMetadata) navigator.mediaSession.metadata = new MediaMetadata({ title: item.title || '', artist: item.sub || '', artwork: item.art ? [{ src: item.art, sizes: '300x300' }] : [] }); };

  // ================= radio =================
  const radio = new Audio(); radio.preload = 'none';
  let hls = null;
  radio.onplaying = () => P.src === 'radio' && setPlaying(true);
  radio.onpause = () => P.src === 'radio' && setPlaying(false);
  radio.onerror = () => { if (P.src === 'radio' && radio.getAttribute('src')) toast('That station isn’t playing right now — try another'); };
  async function playStation(s) {
    await stopAll('radio');
    const src = `/api/music/radio/${s.id}/play`;
    show({ title: s.name, sub: [s.tags?.slice(0, 2).join(' · '), s.country].filter(Boolean).join(' · ') || 'Radio', art: s.logo }, 'radio'); meta(P.item);
    if (s.hls && window.Hls?.isSupported() && !radio.canPlayType('application/vnd.apple.mpegurl')) { hls = new window.Hls(); hls.loadSource(src); hls.attachMedia(radio); }
    else radio.src = src;
    radio.volume = Number($('#mbVol').value) / 100;
    radioAnalyser(); actx?.resume?.();
    radio.play().catch(() => {});
  }
  let favs = [];
  const stationTile = (s) => `<div class="mtile"><button class="mt-main nav" data-st="${esc(s.id)}">${s.logo ? `<img src="${esc(s.logo)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.replaceWith(Object.assign(document.createElement('span'),{className:'mletter',textContent:${JSON.stringify((s.name || '?')[0])}}))">` : initial(s.name)}<b>${esc(s.name)}</b><span>${esc((s.tags || []).slice(0, 2).join(' · ') || s.country || '')}</span></button>
    <button class="mt-fav nav${favs.some((f) => f.id === s.id) ? ' on' : ''}" data-fav="${esc(s.id)}" aria-label="Favorite">★</button></div>`;
  async function radioPage(qs = {}) {
    setCrumbs([['Music', '#/music'], ['Radio', '']]); setGlow(null); backdrop('');
    const c = await cfg();
    view.innerHTML = `${tabs('radio')}<form class="wsearch" id="rF"><input class="inp nav" id="rQ" placeholder="Find a station — name, city or call letters" value="${esc(qs.q || '')}" autocomplete="off">
      <select class="inp nav" id="rC" style="max-width:170px"><option value="${esc(c.radioCountry)}">${esc(c.radioCountry)} stations</option><option value="all" ${qs.country === 'all' ? 'selected' : ''}>All countries</option></select><button class="btn primary nav">Search</button></form>
      <div class="libchips" id="rTags"></div><div id="rFav"></div><h3 class="svh" id="rHead">${qs.q ? `Stations matching “${esc(qs.q)}”` : qs.tag ? esc(qs.tag) : 'Most listened'}</h3><div class="mgrid" id="rList"><div class="tip">Loading stations…</div></div>`;
    $('#rF').onsubmit = (e) => { e.preventDefault(); radioPage({ q: $('#rQ').value.trim(), country: $('#rC').value }); };
    $('#rC').onchange = () => radioPage({ ...qs, country: $('#rC').value });
    favs = await api('/api/music/radio/favs').catch(() => []);
    const wireTiles = (box, list) => {
      $$('[data-st]', box).forEach((b) => b.onclick = () => playStation(list.find((s) => s.id === b.dataset.st)));
      $$('[data-fav]', box).forEach((b) => b.onclick = async () => { const s = list.find((x) => x.id === b.dataset.fav); const on = b.classList.toggle('on'); await api('/api/music/radio/favs', { method: 'POST', body: JSON.stringify({ ...s, remove: !on }) }); toast(on ? 'Added to favorites' : 'Removed'); });
    };
    if (favs.length && !qs.q && !qs.tag) { $('#rFav').innerHTML = `<h3 class="svh">Your stations</h3><div class="mgrid">${favs.map(stationTile).join('')}</div>`; wireTiles($('#rFav'), favs); }
    api('/api/music/radio/tags').then((t) => { $('#rTags').innerHTML = t.slice(0, 24).map((x) => `<a class="chip nav${qs.tag === x ? ' on' : ''}" href="#/music/radio/tag/${encodeURIComponent(x)}">${esc(x)}</a>`).join(''); }).catch(() => {});
    try {
      const p = new URLSearchParams(); if (qs.q) p.set('q', qs.q); if (qs.tag) p.set('tag', qs.tag); if (qs.country) p.set('country', qs.country);
      const list = await api(`/api/music/radio?${p}`);
      $('#rList').innerHTML = list.length ? list.map(stationTile).join('') : '<div class="tip">No stations found.</div>';
      wireTiles($('#rList'), list);
    } catch (e) { $('#rList').innerHTML = `<div class="tip">${esc(e.message)}</div>`; }
  }

  // ================= Spotify (Web Playback SDK, needs Premium) =================
  const SP = { player: null, device: null };
  const SCOPES = 'streaming user-read-email user-read-private user-read-playback-state user-modify-playback-state playlist-read-private playlist-read-collaborative user-library-read user-top-read';
  const spRedirect = () => `${location.origin}/music-callback`;
  const spStore = () => { try { return JSON.parse(localStorage.getItem('jd.spotify') || 'null'); } catch { return null; } };
  // the sign-in lives with your JD account on the server: connect on any screen, every screen you sign in on has it
  const spSave = (t) => { localStorage.setItem('jd.spotify', JSON.stringify(t)); api('/api/music/spotify/session', { method: 'PUT', body: JSON.stringify(t) }).catch(() => {}); };
  const spPull = async () => { try { const t = await api('/api/music/spotify/session'); if (t && t.refresh) { localStorage.setItem('jd.spotify', JSON.stringify(t)); return t; } } catch {} return null; };
  const spForget = () => { localStorage.removeItem('jd.spotify'); api('/api/music/spotify/session', { method: 'DELETE' }).catch(() => {}); };
  async function spToken() {
    let t = spStore() || await spPull(); if (!t) throw new Error('not connected');
    if (Date.now() < t.exp - 60e3) return t.access;
    t = (await spPull()) || t;   // another screen may already have refreshed it
    if (Date.now() < t.exp - 60e3) return t.access;
    const c = await cfg();
    const r = await fetch('https://accounts.spotify.com/api/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: t.refresh, client_id: c.spotify.clientId }) });
    const j = await r.json();
    if (!r.ok) { spForget(); throw new Error('Spotify sign-in expired — connect again'); }
    spSave({ access: j.access_token, refresh: j.refresh_token || t.refresh, exp: Date.now() + j.expires_in * 1000 });
    return j.access_token;
  }
  const sp = async (p, o = {}) => {
    const r = await fetch('https://api.spotify.com/v1' + p, { ...o, headers: { Authorization: 'Bearer ' + (await spToken()), 'Content-Type': 'application/json' } });
    if (r.status === 204) return null;
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error?.message || `Spotify: ${r.status}`);
    return j;
  };
  async function spConnect() {
    const c = await cfg();
    const v = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(48)))).replace(/[+/=]/g, (x) => ({ '+': '-', '/': '_', '=': '' })[x]);
    const ch = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(v))))).replace(/[+/=]/g, (x) => ({ '+': '-', '/': '_', '=': '' })[x]);
    localStorage.setItem('jd.spotify.pkce', JSON.stringify({ v, clientId: c.spotify.clientId, redirect: spRedirect() }));
    location.href = 'https://accounts.spotify.com/authorize?' + new URLSearchParams({ client_id: c.spotify.clientId, response_type: 'code', redirect_uri: spRedirect(), code_challenge_method: 'S256', code_challenge: ch, scope: SCOPES });
  }
  async function spPlayer() {
    if (SP.device) return SP.device;
    await new Promise((ok, no) => { window.onSpotifyWebPlaybackSDKReady = ok; loadScript('https://sdk.scdn.co/spotify-player.js').catch(no); if (window.Spotify) ok(); });
    SP.player = new window.Spotify.Player({ name: 'JD Media Server', getOAuthToken: (cb) => spToken().then(cb).catch(() => {}), volume: Number($('#mbVol').value) / 100 });
    SP.player.addListener('player_state_changed', (s) => {
      if (!s || P.src !== 'spotify') return;
      const t = s.track_window.current_track;
      show({ title: t.name, sub: t.artists.map((a) => a.name).join(', '), art: t.album.images[0]?.url }, 'spotify'); meta(P.item); setPlaying(!s.paused);
    });
    const ready = new Promise((ok, no) => {
      SP.player.addListener('ready', ({ device_id }) => { SP.device = device_id; ok(device_id); });
      SP.player.addListener('account_error', () => no(new Error('Spotify needs a Premium account to play here')));
      SP.player.addListener('authentication_error', () => { localStorage.removeItem('jd.spotify'); no(new Error('Spotify sign-in expired — connect again')); });
      SP.player.addListener('initialization_error', (e) => no(new Error('This device can’t play Spotify (' + e.message + ')')));
      setTimeout(() => no(new Error('Spotify player didn’t start — this browser may lack DRM (Widevine)')), 15000);
    });
    SP.player.connect();
    return ready;
  }
  async function spPlay(body) {
    try {
      SP.player?.activateElement?.();
      const dev = await spPlayer();
      await stopAll('spotify'); P.src = 'spotify';
      await sp(`/me/player/play?device_id=${dev}`, { method: 'PUT', body: JSON.stringify(body) });
    } catch (e) { toast(esc(e.message), 7000); }
  }
  const card = (x, play) => `<button class="mtile mcard nav" data-play='${esc(JSON.stringify(play))}'>${x.art ? `<img src="${esc(x.art)}" alt="" loading="lazy">` : initial(x.title)}<b>${esc(x.title)}</b><span>${esc(x.sub || '')}</span></button>`;
  const spImg = (a) => a?.[0]?.url;
  const spCount = (p) => p.items?.total ?? p.tracks?.total ?? '';
  // a playlist's songs (Spotify renamed /tracks → /items and track → item in 2026; old apps still use the old names)
  async function spPlaylistItems(id) {
    let r; try { r = await sp(`/playlists/${id}/items?limit=100`); } catch { r = await sp(`/playlists/${id}/tracks?limit=100`); }
    const out = (r.items || []).map((x) => x.item || x.track).filter((t) => t && t.uri);
    let next = r.next;
    while (next && out.length < 500) { const n = await sp(next.replace('https://api.spotify.com/v1', '')); out.push(...(n.items || []).map((x) => x.item || x.track).filter((t) => t && t.uri)); next = n.next; }
    return out;
  }
  const trackRows = (tracks) => `<div class="list sptracks">${tracks.map((t, i) => `<button class="li nav" data-i="${i}" style="width:100%;text-align:left">
      <span class="tip" style="width:28px;text-align:right">${i + 1}</span>${spImg(t.album?.images) ? `<img src="${esc(spImg(t.album.images.slice(-1)))}" alt="" style="width:40px;height:40px;border-radius:6px">` : ''}
      <div class="grow"><b>${esc(t.name)}</b><div class="tip">${esc((t.artists || []).map((a) => a.name).join(', '))}${t.album?.name ? ' · ' + esc(t.album.name) : ''}</div></div>
      <span class="tip">${t.duration_ms ? Math.floor(t.duration_ms / 60000) + ':' + String(Math.floor(t.duration_ms / 1000) % 60).padStart(2, '0') : ''}</span></button>`).join('')}</div>`;
  function spShell(q) {
    const _h = location.hash;
    setCrumbs([['Music', '#/music'], ['Spotify', '']]); setGlow('#1DB954'); backdrop('');
    return _h;
  }
  async function spGate(_h) {
    const c = await cfg();
    if (location.hash !== _h) return false;
    if (!c.spotify) { view.innerHTML = `${tabs('spotify')}${setupNote('Spotify', 'a free Spotify developer app (2 minutes)')}`; return false; }
    if (!window.isSecureContext) { view.innerHTML = `${tabs('spotify')}<div class="panel"><h3>Open JD with https to use Spotify</h3><div class="tip">Spotify only signs in on a secure address. Use your https address (for example https://media.danielholmstock.com) on this device.</div></div>`; return false; }
    if (!spStore() && !(await spPull())) { view.innerHTML = `${tabs('spotify')}<div class="panel"><h3>Connect Spotify</h3><div class="tip">Plays full songs and your playlists right here. Needs Spotify Premium; each person signs in with their own account.</div><button class="btn primary nav" id="spGo" style="margin-top:12px">Connect Spotify</button></div>`; $('#spGo').onclick = spConnect; return false; }
    return true;
  }
  function spHeader(q) {
    view.innerHTML = `${tabs('spotify')}<form class="wsearch" id="sF"><input class="inp nav" id="sQ" placeholder="Search songs, artists, albums, playlists" value="${esc(q || '')}" autocomplete="off"><button class="btn primary nav">Search</button><button type="button" class="btn nav" id="spOut">Disconnect</button></form><div id="sBody"><div class="tip">Loading…</div></div>`;
    $('#sF').onsubmit = (e) => { e.preventDefault(); const v = $('#sQ').value.trim(); location.hash = v ? '#/music/spotify/search/' + encodeURIComponent(v) : '#/music/spotify'; };
    $('#spOut').onclick = () => { spForget(); SP.player?.disconnect(); SP.player = null; SP.device = null; spotifyPage(); };
    return $('#sBody');
  }
  async function spotifyPage(q) {
    const _h = spShell(q);
    if (!(await spGate(_h))) return;
    const body = spHeader(q);
    try {
      let html = '';
      if (q) {
        const r = await sp('/search?' + new URLSearchParams({ q, type: 'track,album,playlist', limit: '20' }));
        const tracks = (r.tracks?.items || []).filter(Boolean);
        html += tracks.length ? `<h3 class="svh">Songs</h3><div class="mgrid">${tracks.map((t, i) => card({ title: t.name, sub: t.artists.map((a) => a.name).join(', '), art: spImg(t.album.images) }, { uris: tracks.slice(i).map((x) => x.uri) })).join('')}</div>` : '';
        const al = (r.albums?.items || []).filter(Boolean);
        html += al.length ? `<h3 class="svh">Albums</h3><div class="mgrid">${al.map((a) => card({ title: a.name, sub: a.artists.map((x) => x.name).join(', '), art: spImg(a.images) }, { context_uri: a.uri })).join('')}</div>` : '';
        const pl = (r.playlists?.items || []).filter(Boolean);
        html += pl.length ? `<h3 class="svh">Playlists</h3><div class="mgrid">${pl.map((p) => card({ title: p.name, sub: p.owner?.display_name, art: spImg(p.images) }, { context_uri: p.uri })).join('')}</div>` : '';
      } else {
        const pl = await sp('/me/playlists?limit=50');
        const tile = (href, title, sub, art) => `<a class="mtile mcard nav" href="${href}">${art ? `<img src="${esc(art)}" alt="" loading="lazy">` : initial(title)}<b>${esc(title)}</b><span>${esc(sub)}</span></a>`;
        html += `<h3 class="svh">Your playlists</h3><div class="mgrid">${tile('#/music/spotify/liked', 'Liked Songs', 'Your liked songs', '')}${(pl.items || []).filter(Boolean).map((p) => tile('#/music/spotify/playlist/' + p.id, p.name, `${spCount(p)} songs`, spImg(p.images))).join('')}</div>`;
      }
      if (location.hash !== _h || !body.isConnected) return;
      body.innerHTML = html || '<div class="tip">Nothing found.</div>';
      body.querySelectorAll('[data-play]').forEach((b) => b.onclick = () => spPlay(JSON.parse(b.dataset.play)));
    } catch (e) { if (body.isConnected) body.innerHTML = `<div class="tip">${esc(e.message)}</div>`; }
  }
  // one playlist (or Liked Songs): its songs, Play / Shuffle, click a song to play from there
  async function spotifyList(id) {
    const _h = spShell();
    if (!(await spGate(_h))) return;
    const body = spHeader('');
    try {
      let title, sub, art, tracks, ctx = null;
      if (id === 'liked') {
        title = 'Liked Songs'; tracks = [];
        let next = '/me/tracks?limit=50';
        while (next && tracks.length < 500) { const r = await sp(next.replace('https://api.spotify.com/v1', '')); tracks.push(...(r.items || []).map((x) => x.track || x.item).filter(Boolean)); next = r.next; }
        sub = `${tracks.length} songs`;
      } else {
        const p = await sp(`/playlists/${id}?fields=name,uri,images,owner(display_name),description`);
        title = p.name; art = spImg(p.images); ctx = p.uri; sub = p.owner?.display_name || '';
        tracks = await spPlaylistItems(id).catch(() => []);
        sub += ` · ${tracks.length} songs`;
      }
      setCrumbs([['Music', '#/music'], ['Spotify', '#/music/spotify'], [title, '']]);
      if (location.hash !== _h || !body.isConnected) return;
      body.innerHTML = `<div class="sphead" style="display:flex;gap:18px;align-items:flex-end;margin:10px 0 16px">${art ? `<img src="${esc(art)}" alt="" style="width:140px;height:140px;border-radius:12px;object-fit:cover">` : ''}
          <div><h2 style="margin:0">${esc(title)}</h2><div class="tip">${esc(sub)}</div>
          <div style="margin-top:10px;display:flex;gap:8px"><button class="btn primary nav" id="spAll">▶ Play</button><button class="btn nav" id="spShuf">🔀 Shuffle</button><a class="btn nav" href="#/music/spotify">← Playlists</a></div></div></div>
        ${tracks.length ? trackRows(tracks) : '<div class="tip">Spotify doesn’t share the songs of this playlist with apps (only playlists you own or collaborate on). You can still press Play.</div>'}`;
      const play = (i, shuffle) => {
        const b = ctx ? { context_uri: ctx, ...(i != null && tracks[i] ? { offset: { uri: tracks[i].uri } } : {}) } : { uris: tracks.slice(i || 0).map((t) => t.uri).slice(0, 300) };
        spPlay(b).then(() => shuffle && sp(`/me/player/shuffle?state=true`, { method: 'PUT' }).catch(() => {}));
      };
      $('#spAll').onclick = () => play(0); $('#spShuf').onclick = () => play(Math.floor(Math.random() * Math.max(1, tracks.length)), true);
      body.querySelectorAll('[data-i]').forEach((b) => b.onclick = () => play(Number(b.dataset.i)));
    } catch (e) { if (body.isConnected) body.innerHTML = `<div class="tip">${esc(e.message)}</div>`; }
  }

  // ================= Apple Music (MusicKit JS) =================
  const AM = { mk: null };
  async function amReady() {
    if (AM.mk) return AM.mk;
    const { token } = await api('/api/music/apple/token');
    await loadScript('https://js-cdn.music.apple.com/musickit/v3/musickit.js');
    if (!window.MusicKit) await new Promise((ok) => document.addEventListener('musickitloaded', ok, { once: true }));
    await window.MusicKit.configure({ developerToken: token, app: { name: 'JD Media Server', build: '1' } });
    AM.mk = window.MusicKit.getInstance();
    AM.mk.addEventListener('nowPlayingItemDidChange', () => { const i = AM.mk.nowPlayingItem; if (!i || P.src !== 'apple') return; show({ title: i.title, sub: i.artistName, art: i.artworkURL || (i.attributes?.artwork?.url || '').replace('{w}x{h}', '300x300') }, 'apple'); meta(P.item); });
    AM.mk.addEventListener('playbackStateDidChange', () => P.src === 'apple' && setPlaying(AM.mk.isPlaying));
    return AM.mk;
  }
  const art = (a) => (a?.url || '').replace('{w}x{h}', '300x300');
  async function amPlay(q) {
    try { const mk = await amReady(); await stopAll('apple'); P.src = 'apple'; mk.volume = Number($('#mbVol').value) / 100; await mk.setQueue({ ...q, startPlaying: true }); await mk.play(); }
    catch (e) { toast(esc(e.message || 'Apple Music couldn’t play that'), 7000); }
  }
  async function applePage(q) {
    setCrumbs([['Music', '#/music'], ['Apple Music', '']]); setGlow('#FA243C'); backdrop('');
    const c = await cfg();
    if (!c.apple) return (view.innerHTML = `${tabs('apple')}${setupNote('Apple Music', 'a MusicKit key from your Apple developer account')}`);
    view.innerHTML = `${tabs('apple')}<form class="wsearch" id="aF"><input class="inp nav" id="aQ" placeholder="Search songs, albums, playlists" value="${esc(q || '')}" autocomplete="off"><button class="btn primary nav">Search</button><button type="button" class="btn nav" id="amIn">Sign in</button></form><div id="aBody"><div class="tip">Loading…</div></div>`;
    $('#aF').onsubmit = (e) => { e.preventDefault(); const v = $('#aQ').value.trim(); location.hash = v ? '#/music/apple/search/' + encodeURIComponent(v) : '#/music/apple'; };
    try {
      const mk = await amReady();
      $('#amIn').textContent = mk.isAuthorized ? 'Sign out' : 'Sign in';
      $('#amIn').onclick = async () => { try { if (mk.isAuthorized) await mk.unauthorize(); else await mk.authorize(); applePage(q); } catch (e) { toast(esc(e.message || 'Sign-in cancelled')); } };
      let html = '';
      if (q) {
        const r = await mk.api.music(`/v1/catalog/${mk.storefrontId || 'us'}/search`, { term: q, types: ['songs', 'albums', 'playlists'], limit: 20 });
        const res = r.data?.results || {};
        const songs = res.songs?.data || [];
        html += songs.length ? `<h3 class="svh">Songs</h3><div class="mgrid">${songs.map((s) => card({ title: s.attributes.name, sub: s.attributes.artistName, art: art(s.attributes.artwork) }, { song: s.id })).join('')}</div>` : '';
        const al = res.albums?.data || [];
        html += al.length ? `<h3 class="svh">Albums</h3><div class="mgrid">${al.map((a) => card({ title: a.attributes.name, sub: a.attributes.artistName, art: art(a.attributes.artwork) }, { album: a.id })).join('')}</div>` : '';
        const pl = res.playlists?.data || [];
        html += pl.length ? `<h3 class="svh">Playlists</h3><div class="mgrid">${pl.map((p) => card({ title: p.attributes.name, sub: p.attributes.curatorName, art: art(p.attributes.artwork) }, { playlist: p.id })).join('')}</div>` : '';
      } else if (mk.isAuthorized) {
        const [pl, rec] = await Promise.all([mk.api.music('/v1/me/library/playlists', { limit: 50 }).catch(() => ({ data: { data: [] } })), mk.api.music('/v1/me/recent/played', { limit: 20 }).catch(() => ({ data: { data: [] } }))]);
        const r = rec.data?.data || [];
        html += r.length ? `<h3 class="svh">Recently played</h3><div class="mgrid">${r.map((x) => card({ title: x.attributes?.name, sub: x.attributes?.artistName || x.attributes?.curatorName, art: art(x.attributes?.artwork) }, { [x.type === 'playlists' ? 'playlist' : x.type === 'albums' ? 'album' : 'song']: x.id })).join('')}</div>` : '';
        const p = pl.data?.data || [];
        html += `<h3 class="svh">Your playlists</h3><div class="mgrid">${p.map((x) => card({ title: x.attributes?.name, sub: 'Playlist', art: art(x.attributes?.artwork) }, { playlist: x.id })).join('') || '<div class="tip">No playlists yet.</div>'}</div>`;
      } else html = '<div class="panel"><h3>Sign in to play full songs</h3><div class="tip">Needs an Apple Music subscription. Without signing in Apple only allows previews. You can search now.</div></div>';
      $('#aBody').innerHTML = html || '<div class="tip">Nothing found.</div>';
      $$('[data-play]').forEach((b) => b.onclick = async () => { if (!mk.isAuthorized) { try { await mk.authorize(); } catch { return; } } amPlay(JSON.parse(b.dataset.play)); });
    } catch (e) { $('#aBody').innerHTML = `<div class="tip">${esc(e.message || String(e))}</div>`; }
  }

  // ================= YouTube Music (YouTube's own player, shown small in the corner) =================
  const yt = (func, args = []) => { const f = ytBox.querySelector('iframe'); f?.contentWindow?.postMessage(JSON.stringify({ event: 'command', func, args }), '*'); };
  async function ytPlay(list, i) {
    await stopAll('youtube');
    const ids = list.slice(i).map((x) => x.id);
    ytBox.hidden = false;
    $('.yt-v', ytBox).innerHTML = `<iframe tabindex="-1" src="https://www.youtube-nocookie.com/embed/${ids[0]}?autoplay=1&enablejsapi=1&playlist=${ids.slice(1).join(',')}&origin=${encodeURIComponent(location.origin)}" allow="autoplay; encrypted-media" title="YouTube player"></iframe>`;
    show({ title: list[i].title, sub: list[i].channel, art: list[i].thumb }, 'youtube'); meta(P.item); setPlaying(true);
  }
  async function youtubePage(q) {
    setCrumbs([['Music', '#/music'], ['YouTube Music', '']]); setGlow('#FF0000'); backdrop('');
    const c = await cfg();
    if (!c.youtube) return (view.innerHTML = `${tabs('youtube')}${setupNote('YouTube Music', 'a free YouTube API key')}`);
    view.innerHTML = `${tabs('youtube')}<form class="wsearch" id="yF"><input class="inp nav" id="yQ" placeholder="Search songs and music videos" value="${esc(q || '')}" autocomplete="off"><button class="btn primary nav">Search</button></form><div class="tip">Plays in YouTube’s own player (in the player on the right, or a small window on other pages). For your YouTube Music library and playlists, open YouTube Music under More services.</div><div class="mgrid" id="yList" style="margin-top:14px"></div>`;
    $('#yF').onsubmit = (e) => { e.preventDefault(); const v = $('#yQ').value.trim(); if (v) location.hash = '#/music/youtube/search/' + encodeURIComponent(v); };
    if (!q) return;
    try {
      const list = await api('/api/music/youtube?q=' + encodeURIComponent(q));
      $('#yList').innerHTML = list.map((x, i) => `<button class="mtile mcard wide nav" data-yi="${i}"><img src="${esc(x.thumb)}" alt="" loading="lazy"><b>${esc(x.title)}</b><span>${esc(x.channel)}</span></button>`).join('') || '<div class="tip">Nothing found.</div>';
      $$('[data-yi]').forEach((b) => b.onclick = () => ytPlay(list, Number(b.dataset.yi)));
    } catch (e) { $('#yList').innerHTML = `<div class="tip">${esc(e.message)}</div>`; }
  }

  // ================= other services: open in their own window / app =================
  async function servicesPage() {
    setCrumbs([['Music', '#/music'], ['More services', '']]); setGlow(null); backdrop('');
    const sv = await api('/api/watch/services');
    const list = sv.all.filter((s) => s.kind === 'music');
    view.innerHTML = `${tabs('services')}<div class="tip">These open in their own window (their app on Fire TV) — close it to come back. Spotify, Apple Music and YouTube Music also play right inside JD on their tabs.</div>
      <div class="svtiles">${list.map((s) => `<button class="svtile nav" data-sv="${s.id}" style="--c:${s.color}"><img class="svlogo" src="/api/watch/logo/${s.id}" alt="" loading="lazy" onerror="this.remove()"><b>${esc(s.name)}</b></button>`).join('')}</div>`;
    $$('[data-sv]').forEach((b) => b.onclick = () => window.JDMedia.openService(b.dataset.sv));
  }
  const setupNote = (name, what) => `<div class="panel"><h3>${name} isn’t set up yet</h3><div class="tip">It needs ${what}. ${isAdmin() ? '' : 'Ask the admin to set it up in Settings → Music.'}</div>${isAdmin() ? '<a class="btn primary nav" href="#/settings/music" style="margin-top:12px">Set it up</a>' : ''}</div>`;

  // ================= Settings → Music =================
  M.settings = async (box) => {
    const c = await cfg(true), a = c.admin || {};
    const cb = `${location.origin}/music-callback`;
    box.innerHTML = `<div class="settings">
      <div class="panel"><h3>Radio</h3><div class="tip">Free, no account — thousands of stations from the open Radio Browser directory. Stations play through JD, so they work on every device.</div>
        <label class="tip" style="display:block;margin-top:10px">Show stations from</label><input class="inp nav" id="mcRc" value="${esc(c.radioCountry)}" maxlength="2" style="max-width:90px" ${isAdmin() ? '' : 'disabled'}><span class="tip"> two-letter country code (US, CA, GB…)</span></div>
      <div class="panel"><h3>Spotify ${c.spotify ? '<span class="state ok">READY</span>' : ''}</h3><ol class="steps">
        <li>Go to <b>developer.spotify.com/dashboard</b>, sign in and <b>Create app</b> (any name, e.g. “JD Media Server”).</li>
        <li>Redirect URI — add exactly: <pre class="code">${esc(cb)}</pre>(it must be your https address).</li>
        <li>Tick <b>Web API</b> and <b>Web Playback SDK</b>, save, then copy the <b>Client ID</b> here.</li>
        <li>New Spotify apps start in development mode: under <b>User Management</b> add the Spotify email of each person who will use it.</li></ol>
        <input class="inp nav" id="mcSp" placeholder="Spotify Client ID" value="${esc(a.spotifyClientId || '')}" ${isAdmin() ? '' : 'disabled'}>
        <div class="tip" style="margin-top:6px">Each person then connects their own Spotify (Premium) on each device.</div></div>
      <div class="panel"><h3>Apple Music ${c.apple ? '<span class="state ok">READY</span>' : ''}</h3><ol class="steps">
        <li>At <b>developer.apple.com/account</b> → Certificates, Identifiers &amp; Profiles → <b>Identifiers</b> → + → <b>Media IDs</b>, create one (e.g. media.jd.music).</li>
        <li><b>Keys</b> → + → name it, tick <b>Media Services (MusicKit…)</b>, pick that Media ID, continue and <b>download the .p8</b> (Apple only lets you download it once).</li>
        <li>Enter the <b>Key ID</b> shown with the key and your <b>Team ID</b> (top right of the developer site), then choose the .p8 file.</li></ol>
        <div class="field"><input class="inp nav" id="mcTeam" placeholder="Team ID" value="${esc(a.appleTeamId || '')}" ${isAdmin() ? '' : 'disabled'}><input class="inp nav" id="mcKid" placeholder="Key ID" value="${esc(a.appleKeyId || '')}" ${isAdmin() ? '' : 'disabled'}></div>
        <div class="field"><button class="btn small nav" id="mcP8" ${isAdmin() ? '' : 'disabled'}>${a.appleKeySet ? 'Replace .p8 key' : 'Choose .p8 key'}</button><span class="tip" id="mcP8n">${a.appleKeySet ? 'Key saved on the server' : ''}</span><input type="file" id="mcP8f" accept=".p8" hidden></div>
        <div class="tip">Each person signs in with their own Apple ID (Apple Music subscription) on each device.</div></div>
      <div class="panel"><h3>YouTube Music ${c.youtube ? '<span class="state ok">READY</span>' : ''}</h3><ol class="steps">
        <li>At <b>console.cloud.google.com</b> create a project, then <b>APIs &amp; Services → Library</b> → enable <b>YouTube Data API v3</b>.</li>
        <li><b>Credentials → Create credentials → API key</b>; restrict it to YouTube Data API v3 and paste it here. Free for normal family use.</li></ol>
        <input class="inp nav" id="mcYt" placeholder="${a.youtubeKeySet ? 'Key saved — paste a new one to replace it' : 'YouTube API key'}" ${isAdmin() ? '' : 'disabled'}></div>
      ${isAdmin() ? '<div class="panel" style="column-span:all"><button class="btn primary nav" id="mcSave">Save music settings</button></div>' : ''}
    </div>`;
    if (!isAdmin()) return;
    let p8 = null;
    $('#mcP8').onclick = () => $('#mcP8f').click();
    $('#mcP8f').onchange = async () => { const f = $('#mcP8f').files[0]; if (f) { p8 = await f.text(); $('#mcP8n').textContent = f.name; } };
    $('#mcSave').onclick = async () => {
      const body = { spotifyClientId: $('#mcSp').value.trim(), appleTeamId: $('#mcTeam').value.trim(), appleKeyId: $('#mcKid').value.trim(), radioCountry: $('#mcRc').value.trim().toUpperCase() };
      if (p8) body.appleKey = p8;
      if ($('#mcYt').value.trim()) body.youtubeKey = $('#mcYt').value.trim();
      try { await api('/api/music/config', { method: 'PUT', body: JSON.stringify(body) }); toast('Saved'); M.settings(box); } catch (e) { toast(esc(e.message), 6000); }
    };
  };

  // ================= routes =================
  M.route = async (h) => {
    let m;
    if ((m = h.match(/^#\/music\/radio\/tag\/(.+)/))) return radioPage({ tag: decodeURIComponent(m[1]) });
    if ((m = h.match(/^#\/music\/spotify\/search\/(.+)/))) return spotifyPage(decodeURIComponent(m[1]));
    if ((m = h.match(/^#\/music\/spotify\/playlist\/(\w+)/))) return spotifyList(m[1]);
    if (h.startsWith('#/music/spotify/liked')) return spotifyList('liked');
    if (h.startsWith('#/music/spotify')) return spotifyPage();
    if ((m = h.match(/^#\/music\/apple\/search\/(.+)/))) return applePage(decodeURIComponent(m[1]));
    if (h.startsWith('#/music/apple')) return applePage();
    if ((m = h.match(/^#\/music\/youtube\/search\/(.+)/))) return youtubePage(decodeURIComponent(m[1]));
    if (h.startsWith('#/music/youtube')) return youtubePage();
    if (h.startsWith('#/music/services')) return servicesPage();
    return radioPage();
  };
  window.JDMusic = M;
})();
