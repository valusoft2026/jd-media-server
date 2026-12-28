// TV navigation: arrow keys and game controllers move focus spatially.
// A / Enter = select, B / Escape = back, Y = favorite, LB / RB = previous / next system, Start = play.
(function () {
  const SEL = '.nav, button:not([disabled]), a[href], input, select';
  const visible = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden'; };

  const isTV = () => document.documentElement.classList.contains('tv');
  // ---- TV remote: predictable moves. Left/Right stay on the same line, Up/Down go to the nearest line,
  // Left at the edge opens the side menu, and a menu or pop-up keeps the highlight until it's closed.
  let lastPage = null;                                     // where the highlight was before the menu opened
  // The highlight is always drawn on a TV, whatever moved it there (a controller isn't a "keyboard" to the browser)
  let lost = null;
  document.addEventListener('focusin', (e) => {
    const el = e.target, r = document.documentElement; if (!isTV() || !el.classList) return;
    if (!r.classList.contains('desk') || r.classList.contains('keys')) el.classList.add('tvf');
    const d = Object.entries(el.dataset).filter(([k]) => k !== 'wired')[0], sc = el.closest('#modal') || el.closest('#view');
    lost = sc ? { el, hash: location.hash, id: el.id, d, tag: el.tagName, text: el.textContent.trim().slice(0, 60), n: [...sc.querySelectorAll(SEL)].indexOf(el), modal: sc.id === 'modal', y: scrollY } : null;
  });
  document.addEventListener('focusout', (e) => { if (e.target.classList) e.target.classList.remove('tvf'); });
  document.addEventListener('scroll', () => { if (lost && lost.el.isConnected) lost.y = scrollY; }, { passive: true });
  // A page that redraws itself (while scanning, after a change) takes the highlighted button away: put the highlight back on the same one
  new MutationObserver(() => {
    const L = lost; if (!L || L.el.isConnected || !isTV()) return;
    if (document.activeElement && document.activeElement !== document.body) return;
    if (L.hash !== location.hash) { lost = null; return; }
    const sc = document.getElementById('modal') || document.getElementById('view'); if (!sc || L.modal !== (sc.id === 'modal')) return;
    const all = [...sc.querySelectorAll(SEL)].filter(visible); if (!all.length) return;
    const same = (L.id && all.find((x) => x.id === L.id)) || (L.d && all.find((x) => x.tagName === L.tag && x.dataset[L.d[0]] === L.d[1])) || all.find((x) => x.tagName === L.tag && x.textContent.trim().slice(0, 60) === L.text && L.text);
    const t = same || (L.modal ? all.find((x) => x.closest('.dirs')) || all[0] : sc.querySelector('#stab') ? all[Math.min(L.n, all.length - 1)] : null);
    if (!t) return; const y = L.y; t.focus({ preventScroll: true }); if (!L.modal) window.scrollTo(0, y);
  }).observe(document.documentElement, { childList: true, subtree: true });
  const inMenu = () => { const s = document.getElementById('spine'); return s && s.classList.contains('wide') ? s : null; };
  function openMenu() {
    const s = document.getElementById('spine'); if (!s || !document.body.classList.contains('spine')) return false;
    const a = document.activeElement; lastPage = a && a !== document.body && !s.contains(a) ? a : null;
    s.classList.add('wide');
    const t = s.querySelector('.sp-sec.cur > .sp-i') || s.querySelector('.sp-i'); if (t) t.focus({ preventScroll: true });
    return true;
  }
  function closeMenu() {
    const s = inMenu(); if (!s) return false;
    if (lastPage && lastPage.isConnected) lastPage.focus({ preventScroll: true });
    else { document.activeElement.blur(); const f = document.querySelector('#view .nav'); if (f) focus(f); }
    s.classList.remove('wide'); s.querySelectorAll('.tvopen').forEach((x) => x.classList.remove('tvopen'));
    return true;
  }
  document.addEventListener('nav:back', (e) => { if (isTV() && closeMenu()) e.stopImmediatePropagation(); });   // Back closes the menu first
  function moveTV(dir) {
    const menu = inMenu(), scope = document.getElementById('modal') || menu || document;
    if (menu && scope === menu && dir === 'right') return closeMenu();
    if (menu && scope === menu && dir === 'left') return;
    let cur = document.activeElement; if (!cur || cur === document.body || !scope.contains(cur)) cur = null;
    const H = innerHeight, W = innerWidth, near = [];
    for (const e of scope.querySelectorAll(SEL)) {         // only what's on or near the screen counts (big libraries stay quick)
      if (e === cur || (scope === document && e.closest('#spine')) || e.classList.contains('sp-brand')) continue;
      const b = e.getBoundingClientRect();
      if (b.width < 2 || b.height < 2 || b.bottom < -H * 1.5 || b.top > H * 2.5) continue;
      near.push([e, b]);
    }
    const ok = (e) => { const c = getComputedStyle(e); return c.visibility !== 'hidden' && c.opacity !== '0' && !e.disabled; };
    if (!cur) { const f = document.querySelector('[data-autofocus]') || (near.find(([e]) => e.closest('#view, #modal, #spine') && ok(e)) || near[0] || [])[0]; if (f) focus(f); return; }
    const a = cur.getBoundingClientRect(), gap = (p, q, r, t) => Math.max(0, r - q, p - t);
    let best = null, score = Infinity;
    if (dir === 'left' || dir === 'right') {
      for (const [e, b] of near) {
        const d = dir === 'left' ? a.left - b.right : b.left - a.right;
        if (d < -8 || Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) < Math.min(a.height, b.height) * 0.4) continue;
        const sc = d + Math.abs(b.top - a.top) * 0.5;
        if (sc < score && ok(e)) { score = sc; best = e; }
      }
      if (!best && dir === 'right' && cur.closest('.dirs')) best = scope.querySelector('.actions .btn.primary:not([disabled])');      // straight from the folder list to "Use this folder"
      if (!best && dir === 'left' && cur.closest('.actions')) best = scope.querySelector('.dirs .dir');
      if (!best && dir === 'left' && scope === document) return openMenu();
    } else {
      const c = near.map(([e, b]) => [e, b, dir === 'up' ? a.top - b.bottom : b.top - a.bottom])
        .filter(([e, b, d]) => d > -10 && b.right > 0 && b.left < W && ok(e));
      if (c.length) {
        const first = c.reduce((m, x) => (x[2] < m[2] ? x : m)), line = first[2] + Math.max(24, first[1].height * 0.6);
        for (const [e, b, d] of c) if (d <= line) {
          const sc = gap(a.left, a.right, b.left, b.right) * 4 + Math.abs((b.left + b.right - a.left - a.right) / 2) + d;
          if (sc < score) { score = sc; best = e; }
        }
      }
    }
    // nothing further that way: the YouTube window (right) and the music bar (down) are always one press away
    if (!best && scope === document && (dir === 'right' || dir === 'down') && !cur.closest('#ytBox, #mbar, #mnp')) best = document.querySelector(dir === 'right' ? '#ytBox:not([hidden], .docked) #ytX' : '#mbar:not([hidden]) #mbPP');
    if (best) focus(best); else if (dir === 'up' && scope === document) window.scrollTo(0, 0);
  }

  function move(dir) {
    if (isTV()) return moveTV(dir);
    const cur = document.activeElement && document.activeElement !== document.body ? document.activeElement : null;
    const els = [...document.querySelectorAll(SEL)].filter((e) => e !== cur && visible(e) && !e.closest('[hidden]'));
    if (!cur) { const first = document.querySelector('[data-autofocus]') || els.find((e) => e.closest('#modal')) || els.find((e) => e.closest('#view')) || els[0]; if (first) focus(first); return; }
    const a = cur.getBoundingClientRect();
    const ax = a.left + a.width / 2, ay = a.top + a.height / 2;
    let best = null, bestScore = Infinity;
    for (const e of els) {
      const b = e.getBoundingClientRect();
      const bx = b.left + b.width / 2, by = b.top + b.height / 2;
      const dx = bx - ax, dy = by - ay;
      let main, cross;
      if (dir === 'left') { if (b.right > a.left + 4 || dx >= 0) continue; main = -dx; cross = Math.abs(dy); }
      if (dir === 'right') { if (b.left < a.right - 4 || dx <= 0) continue; main = dx; cross = Math.abs(dy); }
      if (dir === 'up') { if (b.bottom > a.top + 4 || dy >= 0) continue; main = -dy; cross = Math.abs(dx); }
      if (dir === 'down') { if (b.top < a.bottom - 4 || dy <= 0) continue; main = dy; cross = Math.abs(dx); }
      const score = main + cross * 2.2;
      if (score < bestScore) { bestScore = score; best = e; }
    }
    if (best) focus(best);
    else document.dispatchEvent(new CustomEvent('nav:edge', { detail: dir }));
  }
  function focus(el) {
    el.focus({ preventScroll: true });
    if (!isTV()) { el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' }); return; }
    if (el.closest('#spine, .modal, .guide')) { el.scrollIntoView({ block: 'nearest', inline: 'nearest' }); if (!el.closest('.guide')) return; }
    else {
      const rail = el.closest('.mscroll, .shelf-row, .tvbar');     // rows: the picture comes fully into view, never cut off at the edge
      if (rail) { const r = el.getBoundingClientRect(), m = 48; if (r.left < m) rail.scrollLeft += r.left - m; else if (r.right > innerWidth - m) rail.scrollLeft += r.right - innerWidth + m; }
      // the line you're on sits in the middle of the screen; the first lines show the very top of the page
      const r = el.getBoundingClientRect(), y = r.top + scrollY;
      window.scrollTo(0, y + r.height < innerHeight * 0.8 ? 0 : y + r.height / 2 - innerHeight / 2);
    }
  }
  const typing = () => { const t = document.activeElement; return t && (t.tagName === 'INPUT' && t.type !== 'checkbox' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA'); };
  const fire = (name) => document.dispatchEvent(new CustomEvent('nav:' + name));

  // ---- one press = one step ----
  // While a page is busy a TV box keeps every press in a line and then runs them all at once; a held OK repeats and
  // presses whatever comes up next; and one controller press can arrive twice (as a key and as a controller button).
  let ageBase = Infinity, pageAt = -1e9, keyAt = {}, padAt = {};
  window.addEventListener('hashchange', () => { pageAt = performance.now(); });
  function stale(e) {
    const age = performance.now() - e.timeStamp;
    if (!isFinite(age)) return false;
    ageBase = Math.min(ageBase, age);                       // boxes whose two clocks differ: only the extra wait counts
    return age - ageBase > (e.repeat ? 150 : 600);
  }
  const PRESS = { Enter: 'a', ' ': 'a', ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' };
  const textBox = (t) => t && (t.tagName === 'TEXTAREA' || t.isContentEditable || t.tagName === 'INPUT' && !/^(checkbox|radio|button|submit|range|file|color)$/.test(t.type));
  document.addEventListener('keydown', (e) => {
    const n = PRESS[e.key]; if (!n || !e.isTrusted || textBox(e.target) || (window.JDGameOn && window.JDGameOn() && !document.getElementById('modal'))) return;
    const now = performance.now(), drop = () => { e.preventDefault(); e.stopImmediatePropagation(); };
    if (stale(e)) return drop();
    if (now - (padAt[n] || -1e9) < 90 && !e.repeat) return drop();
    if (n === 'a' && isTV() && (e.repeat || now - pageAt < 200)) return drop();
    if (!e.repeat) { keyAt[n] = now; stopRepeat(); }
    if (n === 'a' && isTV() && e.target.tagName === 'SELECT') { drop(); pick(e.target); }
  }, true);

  // A drop-down list as big buttons: a controller can't open the browser's own one, and a remote gets stuck in it
  function pick(sel) {
    if (sel.disabled || document.querySelector('.tvpick')) return;
    const under = document.getElementById('modal'); if (under) under.id = 'modal-under';
    const m = document.createElement('div'); m.id = 'modal'; m.className = 'modal tvpick';
    const card = document.createElement('div'); card.className = 'card'; m.append(card);
    [...sel.options].forEach((o, i) => { if (o.disabled || o.hidden) return; const b = document.createElement('button'); b.className = 'btn nav' + (i === sel.selectedIndex ? ' primary' : ''); b.textContent = o.textContent; b.onclick = () => { close(); if (sel.selectedIndex !== i) { sel.selectedIndex = i; sel.dispatchEvent(new Event('input', { bubbles: true })); sel.dispatchEvent(new Event('change', { bubbles: true })); } }; card.append(b); });
    const back = (e) => { e.stopImmediatePropagation(); e.preventDefault(); close(); };
    const close = () => { document.removeEventListener('nav:back', back, true); m.remove(); if (under) under.id = 'modal'; if (sel.isConnected) sel.focus({ preventScroll: true }); };
    document.addEventListener('nav:back', back, true);
    m.onclick = (e) => { if (e.target === m) close(); };
    document.body.append(m);
    const f = card.querySelector('.primary') || card.querySelector('button'); if (f) { f.focus(); f.scrollIntoView({ block: 'center' }); }
  }

  document.addEventListener('keydown', (e) => {
    const map = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' };
    if (map[e.key]) {
      if (e.defaultPrevented) return;
      if (typing() && !(isTV() && e.target.tagName === 'SELECT') && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) return;
      if (document.dispatchEvent(new CustomEvent('nav:dir', { detail: map[e.key], cancelable: true })) === false) { e.preventDefault(); return; }
      e.preventDefault(); move(map[e.key]);
    } else if (e.key === 'Escape' && !typing()) { fire('back'); }
    else if (e.key === 'Home' && !typing()) { e.preventDefault(); fire('home'); }
    else if (e.key === 'Backspace' && !typing()) { e.preventDefault(); fire('back'); }
    // TV remotes, air mice and Fire TV send these
    else if ((e.key === 'BrowserBack' || e.key === 'GoBack') && !typing()) { e.preventDefault(); fire('back'); }
    else if ((e.key === 'BrowserHome' || e.key === 'AppSwitch') && !typing()) { e.preventDefault(); fire('home'); }
    else if (/^Media(PlayPause|Play|Pause)$/.test(e.key) || e.key === 'MediaStop') {
      if (document.dispatchEvent(new CustomEvent('nav:playpause', { detail: e.key, cancelable: true })) === false) return;
      const m = [...document.querySelectorAll('video, audio')].find((x) => x.currentSrc);
      if (m) { e.preventDefault(); if (e.key === 'MediaStop' || (e.key === 'MediaPause') || (e.key === 'MediaPlayPause' && !m.paused)) m.pause(); else m.play().catch(() => {}); }
    }
    else if (/^(ChannelUp|ChannelDown|MediaTrackNext|MediaTrackPrevious)$/.test(e.key)) fire(/Up|Next/.test(e.key) ? 'next' : 'prev');
  });

  // ---- game controllers ----
  // Each controller's buttons are followed on their own. A button only counts after it has been seen let go: a release
  // can get lost (a game opens over the page, the controller falls asleep) and would otherwise press forever.
  const DIRS = ['up', 'down', 'left', 'right'], REPEAT_DELAY = 380, REPEAT_RATE = 110, REPEAT_MAX = 8000;
  let pads0 = new Map(), lastLoop = 0;
  const stopRepeat = () => { for (const h of pads0.values()) for (const d of DIRS) if (h[d]) h[d].dead = true; };
  const letGo = () => { for (const h of pads0.values()) h.wait = true; };                 // everything must be released first
  for (const [t, ev] of [[window, 'blur'], [window, 'focus'], [window, 'pageshow'], [document, 'visibilitychange']]) t.addEventListener(ev, letGo);
  function press(h, name, on, now) {
    const x = h[name];
    if (!on) { delete h[name]; return false; }
    if (!x) { h[name] = { t: now, last: now }; return true; }
    if (!x.dead && DIRS.includes(name) && now - x.t > REPEAT_DELAY && now - x.last > REPEAT_RATE) {
      if (now - x.t > REPEAT_MAX) { x.dead = true; return false; }
      x.last = now; return true;
    }
    return false;
  }
  function loop(now) {
    const all = navigator.getGamepads ? [...navigator.getGamepads()].filter(Boolean) : [];
    // while a game is on, the controller belongs to the game (not to the buttons behind it)
    const game = window.JDGameOn && window.JDGameOn() && !document.getElementById('modal');
    if (now - lastLoop > 700) letGo();                      // the page was asleep or stuck: what the controller did meanwhile is old news
    lastLoop = now;
    for (const k of pads0.keys()) if (!all.some((p) => p.index + p.id === k)) pads0.delete(k);
    const fired = new Set();
    if (document.visibilityState === 'visible') for (const p of all) {
      const key = p.index + p.id, fresh = !pads0.has(key), h = pads0.get(key) || {};
      pads0.set(key, h);
      const b = (i) => !!(p.buttons[i] && p.buttons[i].pressed);
      const ax = (i, s, n) => (p.axes[i] || 0) * s > (h[n] ? 0.4 : 0.6);     // a worn stick hovering around the edge doesn't flicker
      const st = {
        up: b(12) || ax(1, -1, 'up'), down: b(13) || ax(1, 1, 'down'), left: b(14) || ax(0, -1, 'left'), right: b(15) || ax(0, 1, 'right'),
        a: b(0), b: b(1), y: b(3), lb: b(4), rb: b(5), start: b(9), home: b(16) || (b(8) && b(9))
      };
      const names = Object.keys(st);
      if (fresh && !(performance.now() - p.timestamp < 400)) h.wait = true;       // held since before this page opened
      if (h.wait || game) { for (const n of names) if (st[n]) h[n] = { t: now, last: now, dead: true }; else delete h[n]; h.wait = false; continue; }
      for (const n of names) {
        const isNew = st[n] && !h[n];
        if (isNew) stopRepeat();                             // any new press ends a direction that was still running
        if (press(h, n, st[n], now) && !(isNew && performance.now() - (keyAt[n] || -1e9) < 90)) { fired.add(n); if (isNew) padAt[n] = performance.now(); }
      }
      if (fired.has('home') || b(8)) fired.delete('start');
    }
    for (const d of DIRS) if (fired.has(d)) { if (document.dispatchEvent(new CustomEvent('nav:dir', { detail: d, cancelable: true }))) move(d); break; }
    if (fired.has('a') && now - pageAt > 200) {
      const el = document.activeElement;
      if (!el || el === document.body) move('down');
      else if (el.tagName === 'SELECT') pick(el);
      else { el.click(); if (textBox(el) && window.JDNative && window.JDNative.keyboard) window.JDNative.keyboard(); }
    }
    if (fired.has('b')) fire('back');
    if (fired.has('y')) fire('favorite');
    if (fired.has('lb')) fire('prev');
    if (fired.has('rb')) fire('next');
    if (fired.has('home')) fire('home');
    else if (fired.has('start')) fire('start');
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);
  // TV: every page starts with something highlighted (the first picture if there is one)
  function land() {
    const a = document.activeElement, want = window.JDNav.want; window.JDNav.want = false;
    if ((!isTV() && !want) || inMenu() || document.getElementById('modal') || document.body.classList.contains('playing') || (a && a !== document.body && a.isConnected && a.getClientRects().length)) return;
    const f = document.querySelector('#view [data-autofocus]') || [...document.querySelectorAll('#view :is(.hero .btn, .wcard, .fcard, .pcard, .acard, .box, .ctile, .ph, .gch)')].find((e) => e.getClientRects().length) || document.querySelector('#view .nav');
    if (f) { focus(f); if (!f.closest('.guide')) window.scrollTo(0, 0); }
  }
  window.JDNav = { land, move, focus, openMenu, closeMenu };
})();
// Remote in use: ignore the mouse pointer completely (Fire TV parks an invisible pointer on screen; its "hover" made
// a box under it lift and drop in a loop). A real mouse move brings the pointer back.
(function () {
  const root = document.documentElement;
  let lx = -1, ly = -1;
  document.addEventListener('keydown', (e) => { if (/^Arrow/.test(e.key)) root.classList.add('keys'); }, true);
  const back = () => root.classList.remove('keys');
  document.addEventListener('pointerdown', back, true); document.addEventListener('touchstart', back, true); document.addEventListener('wheel', back, true);
  document.addEventListener('mousemove', (e) => { if (lx >= 0 && (Math.abs(e.clientX - lx) > 3 || Math.abs(e.clientY - ly) > 3)) root.classList.remove('keys'); lx = e.clientX; ly = e.clientY; }, true);
  if (/JDTV|AFT[A-Z]/.test(navigator.userAgent) || (root.classList.contains('tv') && !root.classList.contains('desk'))) root.classList.add('keys');
})();

// The TV layout on a computer (the Mac and PC app, or TV mode in a browser): the same remote and controller handling, and a mouse works too
(function () {
  const root = document.documentElement, N = window.JDNative && window.JDNative.app === 'desktop' ? window.JDNative : null;
  const tvDesk = () => root.classList.contains('tv') && root.classList.contains('desk');
  document.addEventListener('mousemove', (e) => { if (e.clientX > 330 && tvDesk() && !root.classList.contains('keys')) window.JDNav.closeMenu(); });
  document.addEventListener('mousemove', (e) => { if (e.clientX <= 3 && !e.buttons && tvDesk() && !document.fullscreenElement && !document.getElementById('modal') && !document.body.classList.contains('playing') && !document.querySelector('#spine.wide')) window.JDNav.openMenu(); });
  document.addEventListener('click', (e) => {
    if (!tvDesk()) return;
    if (e.target.closest && e.target.closest('#tvMenu')) return void window.JDNav.openMenu();
    if (document.querySelector('#spine.wide') && !e.target.closest('#spine')) { e.preventDefault(); e.stopPropagation(); window.JDNav.closeMenu(); }     // a click beside the menu only closes it
  }, true);
  // Back from a mouse's side button, a media keyboard or a remote (Windows can report one press twice)
  let last = 0;
  const once = () => { const t = Date.now(); if (t - last < 350) return false; last = t; return true; };
  document.addEventListener('nav:back', () => { last = Date.now(); }, true);
  window.JDBack = () => { if (once()) document.dispatchEvent(new CustomEvent('nav:back')); };
  if (!N) return;
  document.addEventListener('mouseup', (e) => { if (e.button === 3) { e.preventDefault(); window.JDBack(); } }, true);
  // full screen started with a controller: browsers only allow that after a click or key, so the app does it
  if (N.full) {
    const raw = Element.prototype.requestFullscreen;
    window.__jdFull = () => window.__jdFullEl && raw.call(window.__jdFullEl);
    Element.prototype.requestFullscreen = function (o) { return raw.call(this, o).catch(() => { window.__jdFullEl = this; return N.full(); }); };
  }
})();
