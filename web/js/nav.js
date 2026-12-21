// TV navigation: arrow keys and game controllers move focus spatially.
// A / Enter = select, B / Escape = back, Y = favorite, LB / RB = previous / next system, Start = play.
(function () {
  const SEL = '.nav, button:not([disabled]), a[href], input, select';
  const visible = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden'; };

  function move(dir) {
    const cur = document.activeElement && document.activeElement !== document.body ? document.activeElement : null;
    const els = [...document.querySelectorAll(SEL)].filter((e) => e !== cur && visible(e) && !e.closest('[hidden]'));
    if (!cur) { const first = document.querySelector('[data-autofocus]') || els[0]; if (first) focus(first); return; }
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
    // near the top of the page: show the very top (title bar, view switches) rather than leaving it scrolled off
    const tv = document.documentElement.classList.contains('tv');
    // TV: keep the row you're on in the middle of the screen, so its title and the rows around it stay visible
    el.scrollIntoView({ block: tv && !el.closest('#spine, .modal, .guide') ? 'center' : 'nearest', inline: 'nearest', behavior: tv ? 'auto' : 'smooth' });
    if (!el.closest('#spine, .modal') && el.getBoundingClientRect().top + window.scrollY < window.innerHeight * 0.5) window.scrollTo({ top: 0, behavior: tv ? 'auto' : 'smooth' });
  }
  const typing = () => { const t = document.activeElement; return t && (t.tagName === 'INPUT' && t.type !== 'checkbox' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA'); };
  const fire = (name) => document.dispatchEvent(new CustomEvent('nav:' + name));

  document.addEventListener('keydown', (e) => {
    const map = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' };
    if (map[e.key]) {
      if (e.defaultPrevented) return;
      if (typing() && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) return;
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
  const held = {};
  const REPEAT_DELAY = 380, REPEAT_RATE = 110;
  function press(name, on, now) {
    const h = held[name];
    if (!on) { delete held[name]; return false; }
    if (!h) { held[name] = { t: now, last: now }; return true; }
    if (['up', 'down', 'left', 'right'].includes(name) && now - h.t > REPEAT_DELAY && now - h.last > REPEAT_RATE) { h.last = now; return true; }
    return false;
  }
  function loop(now) {
    const pads = navigator.getGamepads ? [...navigator.getGamepads()].filter(Boolean) : [];
    if (pads.length && document.visibilityState === 'visible') {
      const b = (i) => pads.some((p) => p.buttons[i] && p.buttons[i].pressed);
      const ax = (i, s) => pads.some((p) => (p.axes[i] || 0) * s > 0.6);
      const st = {
        up: b(12) || ax(1, -1), down: b(13) || ax(1, 1), left: b(14) || ax(0, -1), right: b(15) || ax(0, 1),
        a: b(0), b: b(1), y: b(3), lb: b(4), rb: b(5), start: b(9), home: b(16) || (b(8) && b(9))
      };
      for (const d of ['up', 'down', 'left', 'right']) if (press(d, st[d], now)) {
        if (document.dispatchEvent(new CustomEvent('nav:dir', { detail: d, cancelable: true }))) move(d);
      }
      if (press('a', st.a, now)) { const el = document.activeElement; if (el && el !== document.body) el.click(); else move('down'); }
      if (press('b', st.b, now)) fire('back');
      if (press('y', st.y, now)) fire('favorite');
      if (press('lb', st.lb, now)) fire('prev');
      if (press('rb', st.rb, now)) fire('next');
      if (press('home', st.home, now)) fire('home');
      else if (press('start', st.start && !b(8), now)) fire('start');
    }
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);
  window.JDNav = { move, focus };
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
  if (/JDTV|AFT[A-Z]/.test(navigator.userAgent) || root.classList.contains('tv')) root.classList.add('keys');
})();

