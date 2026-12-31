// On-screen game controls for phones and tablets. The page says which console it is and what a press does:
//   JDTouch.mount({ system, core, color, press(i, v), menu(), into })   (i = RetroArch button number, 16-23 = sticks)
// They step aside while a real controller is used, and come back when the screen is touched.
(function () {
  const ua = navigator.userAgent, D = document.documentElement;
  const tv = /JDTV|AFT[A-Z]|Android TV|GoogleTV|BRAVIA|SMART-TV|SmartTV|Tizen|Web0S|CrKey/.test(ua) || (window.JDNative && window.JDNative.app === 'desktop');
  const touch = !tv && (navigator.maxTouchPoints > 0 || 'ontouchstart' in window) && matchMedia('(pointer: coarse)').matches;
  // where buttons sit in their square: x, y, size (0-1)
  const two = (b, a, bi = 0, ai = 8) => [[bi, b, .03, .5, .45], [ai, a, .52, .14, .45]];
  const dia = (x, y, a, b, c = []) => [[0, b, .32, .64, .35, c[0]], [8, a, .64, .32, .35, c[1]], [9, x, .32, 0, .35, c[2]], [1, y, 0, .32, .35, c[3]]];
  const PS = dia('△', '□', '○', '✕', ['#3b6fb5', '#b8413f', '#2f8f63', '#a8588f']);
  const three = (l) => [[l[0][0], l[0][1], 0, .56, .34], [l[1][0], l[1][1], .33, .42, .34], [l[2][0], l[2][1], .66, .28, .34]];
  const six = (t, b) => [...t.map(([i, n], k) => [i, n, k * .335, .3 - k * .12, .31]), ...b.map(([i, n], k) => [i, n, k * .335, .67 - k * .12, .31])];
  const SS = [[2, 'SELECT'], [3, 'START']];
  const T = {
    nes: { f: two('B', 'A'), m: SS }, gb: { f: two('B', 'A'), m: SS, r: 10 / 9 }, gba: { f: two('B', 'A'), m: SS, sh: [[10, 'L']], sr: [[11, 'R']], r: 3 / 2 },
    snes: { f: dia('X', 'Y', 'A', 'B', ['#c9a227', '#b8413f', '#3b6fb5', '#2f8f63']), m: SS, sh: [[10, 'L']], sr: [[11, 'R']] },
    n64: { f: [[0, 'A', .16, .6, .37, '#2f62c9'], [1, 'B', 0, .24, .33, '#2f8f4e'], [23, '▲', .62, .02, .22, '#c9a227'], [22, '▼', .62, .42, .22, '#c9a227'], [21, '◀', .42, .22, .22, '#c9a227'], [20, '▶', .8, .22, .2, '#c9a227'], [12, 'Z', .64, .7, .33, '#4b5563']], m: [[3, 'START']], sh: [[10, 'L']], sr: [[11, 'R']], stick: 2 },
    nds: { f: dia('X', 'Y', 'A', 'B'), m: SS, sh: [[10, 'L']], sr: [[11, 'R']], r: 2 / 3 }, vb: { f: two('B', 'A'), m: SS, sh: [[10, 'L']], sr: [[11, 'R']] },
    psx: { f: PS, m: SS, sh: [[12, 'L2'], [10, 'L1']], sr: [[11, 'R1'], [13, 'R2']], stick: 1, rs: 1 }, psp: { f: PS, m: SS, sh: [[10, 'L']], sr: [[11, 'R']], stick: 1, r: 16 / 9 },
    ps2: { f: PS, m: SS, sh: [[12, 'L2'], [10, 'L1']], sr: [[11, 'R1'], [13, 'R2']], stick: 1, rs: 1 },
    gc: { f: dia('Y', 'B', 'X', 'A', ['#2f8f4e', '#8a8f98', '#8a8f98', '#b8413f']), m: [[3, 'START']], sh: [[12, 'L']], sr: [[11, 'Z'], [13, 'R']], stick: 1, rs: 1 },
    ps3: { f: PS, m: SS, sh: [[12, 'L2'], [10, 'L1']], sr: [[11, 'R1'], [13, 'R2']], stick: 2, rs: 1, r: 16 / 9 },
    xbox360: { f: dia('Y', 'X', 'B', 'A', ['#2f8f4e', '#b8413f', '#c9a227', '#3b6fb5']), m: [[2, 'BACK'], [3, 'START']], sh: [[12, 'LT'], [10, 'LB']], sr: [[11, 'RB'], [13, 'RT']], stick: 2, rs: 1, r: 16 / 9 },
    segaMS: { f: two('1', '2'), m: [[3, 'START']] }, segaGG: { f: two('1', '2'), m: [[3, 'START']], r: 10 / 9 },
    segaMD: { f: six([[10, 'X'], [9, 'Y'], [11, 'Z']], [[1, 'A'], [0, 'B'], [8, 'C']]), m: [[2, 'MODE'], [3, 'START']] },
    segaSaturn: { f: six([[9, 'X'], [10, 'Y'], [11, 'Z']], [[1, 'A'], [0, 'B'], [8, 'C']]), m: [[3, 'START']], sh: [[12, 'L']], sr: [[13, 'R']] },
    arcade: { f: six([[1, '3'], [9, '4'], [10, '5']], [[0, '1'], [8, '2'], [11, '6']]), m: [[2, 'COIN'], [3, 'START']] },
    pce: { f: two('II', 'I'), m: [[2, 'SELECT'], [3, 'RUN']] }, ngp: { f: two('A', 'B'), m: [[3, 'OPTION']] }, ws: { f: two('B', 'A'), m: [[3, 'START']], r: 3 / 2 },
    lynx: { f: two('B', 'A'), m: [[10, 'OPT 1'], [11, 'OPT 2'], [3, 'START']], r: 8 / 5 }, jaguar: { f: three([[1, 'C'], [0, 'B'], [8, 'A']]), m: [[3, 'OPTION'], [2, 'PAUSE']] },
    '3do': { f: three([[1, 'A'], [0, 'B'], [8, 'C']]), m: [[2, 'X'], [3, 'PLAY']], sh: [[10, 'L']], sr: [[11, 'R']] },
    atari2600: { f: [[0, 'FIRE', .2, .2, .6]], m: [[2, 'SELECT'], [3, 'RESET']] }, atari5200: { f: two('2', '1', 8, 0), m: [[2, 'PAUSE'], [3, 'START']] }, atari7800: { f: two('1', '2'), m: [[2, 'SELECT'], [3, 'PAUSE'], [9, 'RESET']] },
    coleco: { f: two('R', 'L'), m: [[9, '1'], [1, '2'], [11, '3'], [10, '4']] }
  };
  Object.assign(T, { sega32x: T.segaMD, segaCD: T.segaMD, mame: T.arcade });
  // online games name the emulator, not the console
  const CORE = { fceumm: 'nes', nestopia: 'nes', gambatte: 'gb', mgba: 'gba', snes9x: 'snes', mupen64plus_next: 'n64', parallel_n64: 'n64', melonds: 'nds', beetle_vb: 'vb', pcsx_rearmed: 'psx', mednafen_psx_hw: 'psx', ppsspp: 'psp', smsplus: 'segaMS', genesis_plus_gx: 'segaMD', picodrive: 'segaMD', yabause: 'segaSaturn', fbneo: 'arcade', mame2003_plus: 'arcade', mame2003: 'arcade', mednafen_pce: 'pce', mednafen_ngp: 'ngp', mednafen_wswan: 'ws', handy: 'lynx', virtualjaguar: 'jaguar', opera: '3do', stella2014: 'atari2600', a5200: 'atari5200', prosystem: 'atari7800', gearcoleco: 'coleco' };
  const ANY = { f: dia('X', 'Y', 'A', 'B'), m: SS, sh: [[10, 'L']], sr: [[11, 'R']] };
  if (touch) D.classList.add('jdt-want');

  let cur = null;
  function mount(o) {
    unmount(); if (!touch) return null;
    const L = T[o.system] || T[CORE[o.core]] || ANY, box = document.createElement('div'); box.className = 'jdt';
    if (o.color) box.style.setProperty('--sys', o.color);
    let left = L.stick === 2 ? 'st' : 'dp', right = 'fb', down = new Map(), geo = [], real = false;
    const key = (i, n, c = '', st = '') => `<b class="k ${c}" data-i="${i}"${st ? ` style="${st}"` : ''}>${n}</b>`;
    const dirs = () => `<div class="dp" data-dp><i class="v"></i><i class="h"></i><u data-d="4">▲</u><u data-d="5">▼</u><u data-d="6">◀</u><u data-d="7">▶</u></div>`;
    const stick = (b) => `<div class="st" data-st="${b}"><i></i></div>`;
    const face = () => `<div class="fb">${L.f.map(([i, n, x, y, s, c]) => key(i, n, 'round', `left:${x * 100}%;top:${y * 100}%;width:${s * 100}%;height:${s * 100}%;font-size:calc(var(--s) * ${n.length > 2 ? .1 : (s * .42).toFixed(3)});${c ? `--k:${c}` : ''}`)).join('')}</div>`;
    function draw() {
      release();
      const up = innerHeight > innerWidth; box.classList.toggle('p', up); box.classList.toggle('l', !up); D.classList.toggle('jdt-p', up && !box.hidden);
      const vw = innerWidth, vh = innerHeight, g = Math.round(Math.min(vw / (L.r || 4 / 3), vh * (L.r < 1 ? .56 : .5)));
      D.style.setProperty('--jdt-game', `${g}px`);
      if (up) box.style.setProperty('--s', `${Math.round(Math.min(vw * .44, 230, Math.max(120, vh - g - 158)))}px`); else box.style.removeProperty('--s');
      box.innerHTML = `<div class="shell">
        ${L.sh ? `<div class="z sh shl">${L.sh.map(([i, n]) => key(i, n)).join('')}</div>` : ''}${L.sr ? `<div class="z sh shr">${L.sr.map(([i, n]) => key(i, n)).join('')}</div>` : ''}
        <div class="z L">${L.stick ? `<b class="k tg" data-tg="l">${left === 'st' ? '✛' : '◉'}</b>` : ''}${left === 'st' ? stick(16) : dirs()}</div>
        <div class="z R">${L.rs ? `<b class="k tg" data-tg="r">${right === 'st' ? 'ABC' : '◉'}</b>` : ''}${right === 'st' ? stick(20) : face()}</div>
        <div class="z jrow mid">${L.m.map(([i, n]) => key(i, n, 'pill sm')).join('')}</div>
        <div class="z jtop"><b class="k" data-act="menu" role="button" aria-label="Menu">☰</b>${window.JDPageFull ? '<b class="k" data-act="full" role="button" aria-label="Full screen">⛶</b>' : ''}</div></div>`;
      const tg = box.querySelector('[data-tg="r"]'); if (tg && right === 'st') tg.textContent = '✕○';
      geo = [];
      requestAnimationFrame(measure);
      window.dispatchEvent(new CustomEvent('jdt:layout'));
    }
    function measure() {
      geo = [...box.querySelectorAll('[data-i]')].map((e) => { const r = e.getBoundingClientRect(); return { e, i: Number(e.dataset.i), x: r.x + r.width / 2, y: r.y + r.height / 2, rx: r.width / 2, ry: r.height / 2 }; });
    }
    // ---- fingers → buttons. A finger may slide from one button to the next, or cover two at once.
    const on = new Map();                       // button -> value now
    const send = (i, v) => { if ((on.get(i) || 0) === v) return; on.set(i, v); o.press(i, v); };
    const fingers = new Map();                  // touch id -> { kind, el, set }
    function hits(x, y) {
      const s = new Set();
      for (const k of geo) { const dx = Math.abs(x - k.x), dy = Math.abs(y - k.y); if (dx <= k.rx + 9 && dy <= k.ry + 9) s.add(k.i); }
      if (s.size > 2) { const n = geo.filter((k) => s.has(k.i)).sort((a, b) => Math.hypot(x - a.x, y - a.y) - Math.hypot(x - b.x, y - b.y)); return new Set(n.slice(0, 2).map((k) => k.i)); }
      return s;
    }
    function dpad(el, x, y) {
      const r = el.getBoundingClientRect(), dx = x - r.x - r.width / 2, dy = y - r.y - r.height / 2, s = new Set();
      if (Math.hypot(dx, dy) < r.width * .11) return s;
      const a = Math.atan2(dy, dx) * 180 / Math.PI, near = (c) => Math.abs(((a - c + 540) % 360) - 180) < 67;       // corners press two directions
      if (near(-90)) s.add(4); if (near(90)) s.add(5); if (near(180)) s.add(6); if (near(0)) s.add(7); return s;
    }
    function analog(f, x, y) {
      const r = f.el.getBoundingClientRect(), R = r.width * .4; let dx = (x - r.x - r.width / 2) / R, dy = (y - r.y - r.height / 2) / R; const m = Math.hypot(dx, dy); if (m > 1) { dx /= m; dy /= m; }
      f.el.firstElementChild.style.transform = `translate(${dx * R * .6}px, ${dy * R * .6}px)`;
      const b = Number(f.el.dataset.st), q = (v) => (Math.abs(v) < .12 ? 0 : Math.round(v * 16) / 16);
      const X = q(dx), Y = q(dy), V = (v) => Math.round(Math.max(0, v) * 0x7fff);
      send(b, V(X)); send(b + 1, V(-X)); send(b + 2, V(Y)); send(b + 3, V(-Y));
    }
    function sync() {
      const want = new Set(); for (const f of fingers.values()) for (const i of f.set || []) want.add(i);
      for (const [i, v] of on) if (v && !want.has(i) && !fromStick(i)) send(i, 0);
      let fresh = false; for (const i of want) if (!on.get(i)) { send(i, i >= 16 ? 0x7fff : 1); fresh = true; }
      if (fresh && navigator.vibrate) try { navigator.vibrate(8); } catch {}
      box.querySelectorAll('[data-i]').forEach((e) => e.classList.toggle('on', want.has(Number(e.dataset.i)))); box.querySelectorAll('[data-d]').forEach((e) => e.classList.toggle('on', want.has(Number(e.dataset.d))));
    }
    const fromStick = (i) => i >= 16 && [...fingers.values()].some((f) => f.kind === 'st' && i >= Number(f.el.dataset.st) && i < Number(f.el.dataset.st) + 4);
    function start(e) {
      if (!e.target.closest('.z, .shell')) return; e.preventDefault();
      if (!fingers.size) measure();             // where the buttons are right now
      for (const t of e.changedTouches) {
        const tgt = document.elementFromPoint(t.clientX, t.clientY) || e.target, act = tgt.closest?.('[data-act], [data-tg]');
        if (act && box.contains(act)) {
          if (act.dataset.tg === 'l') { left = left === 'st' ? 'dp' : 'st'; return draw(); } if (act.dataset.tg === 'r') { right = right === 'st' ? 'fb' : 'st'; return draw(); }
          fingers.set(t.identifier, { kind: 'act', act: act.dataset.act }); continue;
        }
        const d = tgt.closest?.('[data-dp]'), s = tgt.closest?.('[data-st]');
        fingers.set(t.identifier, d ? { kind: 'dp', el: d } : s ? { kind: 'st', el: s } : { kind: 'b' });
      }
      move(e);
    }
    function move(e) {
      if (e.cancelable) e.preventDefault();
      for (const t of e.changedTouches) { const f = fingers.get(t.identifier); if (!f || f.kind === 'act') continue; if (f.kind === 'st') analog(f, t.clientX, t.clientY); else f.set = f.kind === 'dp' ? dpad(f.el, t.clientX, t.clientY) : hits(t.clientX, t.clientY); }
      sync();
    }
    function end(e) {
      if (e.cancelable) e.preventDefault();
      for (const t of e.changedTouches) {
        const f = fingers.get(t.identifier); if (!f) continue; fingers.delete(t.identifier);
        if (f.kind === 'st') { f.el.firstElementChild.style.transform = ''; const b = Number(f.el.dataset.st); for (let i = 0; i < 4; i++) send(b + i, 0); }
        if (f.kind === 'act' && e.type === 'touchend') { if (f.act === 'menu') { release(); o.menu && o.menu(); } else (document.fullscreenElement ? document.exitFullscreen() : (o.full || D).requestFullscreen()).catch(() => {}); }
      }
      sync();
    }
    function release() { fingers.clear(); for (const [i, v] of on) if (v) send(i, 0); }
    box.addEventListener('touchstart', start, { passive: false }); box.addEventListener('touchmove', move, { passive: false }); box.addEventListener('touchend', end, { passive: false }); box.addEventListener('touchcancel', end, { passive: false });
    box.addEventListener('contextmenu', (e) => e.preventDefault());
    const show = (v) => { box.hidden = !v; D.classList.toggle('jdt-on', v); draw(); setTimeout(() => window.dispatchEvent(new Event('resize')), 60); };
    let size = '';
    const onSize = () => { const s = `${innerWidth}x${innerHeight}`; if (s !== size) { size = s; draw(); } };
    addEventListener('resize', onSize); addEventListener('orientationchange', () => setTimeout(onSize, 250)); addEventListener('blur', release);
    const vis = () => document.hidden && release(); document.addEventListener('visibilitychange', vis);
    // a real controller takes over; touching the screen brings these back
    const T0 = setInterval(() => { if (real || !navigator.getGamepads) return; if ([...navigator.getGamepads()].some((p) => p && !p.jd && p.buttons.some((b) => b.pressed))) { real = true; show(false); } }, 250);
    const back = () => { if (real) { real = false; show(true); } }; document.addEventListener('touchstart', back, { capture: true, passive: true });
    (o.into || document.body).appendChild(box);
    cur = { stop() { release(); clearInterval(T0); removeEventListener('resize', onSize); removeEventListener('blur', release); document.removeEventListener('visibilitychange', vis); document.removeEventListener('touchstart', back, true); box.remove(); D.classList.remove('jdt-on', 'jdt-p'); } };
    size = `${innerWidth}x${innerHeight}`; show(true);
    return cur;
  }
  function unmount() { if (cur) cur.stop(); cur = null; }
  window.JDTouch = { touch, mount, unmount };
})();
