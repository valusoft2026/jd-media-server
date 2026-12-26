// Browsers keep sound off until the person clicks, taps or presses a key on the page, and the emulator
// times its frames off the sound output: no sound means a black, frozen game. So if the sound is off once the
// game is running, show one "tap to start" prompt, and keep it up until the sound really is on.
// iPhones and iPads only accept a FINISHED tap (finger up), and switch the sound off again after a call,
// the lock screen or another app: the prompt comes back then.
(function () {
  const ctxs = [], touch = navigator.maxTouchPoints > 0 && matchMedia('(pointer: coarse)').matches;
  for (const name of ['AudioContext', 'webkitAudioContext']) {
    const AC = window[name];
    if (!AC) continue;
    const Wrapped = function (...a) { const c = new AC(...a); ctxs.push(c); c.addEventListener('statechange', look); return c; };
    Wrapped.prototype = AC.prototype;
    window[name] = Wrapped;
  }
  let box = null, watching = false, tries = 0;
  const off = () => ctxs.some((c) => c.state !== 'running' && c.state !== 'closed');       // (suspended, or "interrupted" on Apple)
  const hide = () => { if (box) { box.remove(); box = null; } };
  function look() { if (!off()) { tries = 0; hide(); } }
  function show() {
    if (box || !off() || tries > 4 || document.visibilityState !== 'visible') return;
    box = document.createElement('button');
    box.textContent = touch ? 'Tap to start' : 'Press any key or click to start';
    box.style.cssText = 'position:fixed;inset:0;z-index:90;border:0;background:rgba(0,0,0,.6);color:#fff;font:700 24px Inter,system-ui,sans-serif;cursor:pointer';
    document.body.appendChild(box);
    box.focus();
  }
  const unlock = (e) => {
    if (off()) ctxs.forEach((c) => { if (c.state !== 'running' && c.state !== 'closed') c.resume().then(look, () => {}); });
    // a device that can't make sound at all must not be stuck behind the prompt
    if (box && /^(click|keydown)$/.test(e.type) && ++tries > 4) hide();
  };
  window.JDAudio = {
    check() {
      if (watching) return; watching = true;
      setTimeout(() => { show(); setInterval(show, 1000); }, 1200);
    }
  };
  for (const ev of ['pointerdown', 'pointerup', 'touchstart', 'touchend', 'mousedown', 'click', 'keydown']) window.addEventListener(ev, unlock, { capture: true, passive: true });
})();
