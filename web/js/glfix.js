// Some browsers say they support WebGL 2 but can't actually make a WebGL 2 screen (graphics
// drivers on Linux especially). If a game fails to start, this device switches to the
// emulator's WebGL 1 cores and reloads — once, remembered for next time.
(function () {
  const legacy = localStorage.getItem('jd.legacyGL') === '1';
  if (legacy) window.EJS_forceLegacyCores = true;
  const c = document.createElement('canvas');
  window.JDNoGL = !c.getContext('webgl2') && !c.getContext('webgl') && !c.getContext('experimental-webgl');
  let done = false;
  const check = (a) => {
    if (done || legacy) return;
    const t = a.map((x) => (x && x.stack) || String(x)).join(' ');
    if (/Failed to start game|GLctx|Aborted\(/.test(t)) {
      done = true;
      localStorage.setItem('jd.legacyGL', '1');
      setTimeout(() => location.reload(), 400);
    }
  };
  for (const m of ['log', 'warn', 'error', 'info']) {
    const orig = console[m].bind(console);
    console[m] = (...a) => { check(a); orig(...a); };
  }
  window.addEventListener('error', (e) => check([e.message || '', e.error || '']));
  window.addEventListener('unhandledrejection', (e) => check([e.reason || '']));
})();
