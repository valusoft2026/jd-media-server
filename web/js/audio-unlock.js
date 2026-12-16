// Browsers keep sound off until the person clicks or presses a key on the page, and the emulator
// times its frames off the sound output. If the game opened without a click (bookmark, new tab),
// show one "press any key" prompt and switch the sound on.
(function () {
  const ctxs = [];
  for (const name of ['AudioContext', 'webkitAudioContext']) {
    const AC = window[name];
    if (!AC) continue;
    const Wrapped = function (...a) { const c = new AC(...a); ctxs.push(c); return c; };
    Wrapped.prototype = AC.prototype;
    window[name] = Wrapped;
  }
  let box = null;
  const unlock = () => {
    ctxs.forEach((c) => { if (c.state === 'suspended') c.resume(); });
    if (box) { box.remove(); box = null; }
  };
  window.JDAudio = {
    check() {
      setTimeout(() => {
        if (!ctxs.some((c) => c.state === 'suspended') || box) return;
        box = document.createElement('button');
        box.textContent = 'Press any key or click to start';
        box.style.cssText = 'position:fixed;inset:0;z-index:90;border:0;background:rgba(0,0,0,.6);color:#fff;font:700 24px Inter,system-ui,sans-serif;cursor:pointer';
        box.onclick = unlock;
        document.body.appendChild(box);
        box.focus();
      }, 1200);
    }
  };
  for (const ev of ['pointerdown', 'keydown', 'touchstart']) window.addEventListener(ev, unlock, { capture: true });
})();
