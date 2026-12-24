// Full screen everywhere, one way of calling it (element.requestFullscreen / document.exitFullscreen).
// iPhones only let a VIDEO go full screen, not a page: there we hand the video to the phone's own player.
// Android phones also turn sideways for a video. Must load before the other scripts.
(function () {
  const phone = /iPhone|iPod/.test(navigator.userAgent), P = Element.prototype, raw = P.requestFullscreen || P.webkitRequestFullscreen, live = 'fullscreenElement' in document && !phone;
  let now = null;
  const changed = () => document.dispatchEvent(new Event('fullscreenchange'));
  const fill = (el) => {                  // last resort: cover the page ourselves
    now = el; el.classList.add('jdfill');
    const x = document.createElement('button'); x.className = 'jdfill-x'; x.textContent = '✕'; x.setAttribute('aria-label', 'Leave full screen'); x.onclick = (e) => { e.stopPropagation(); document.exitFullscreen(); };
    el.appendChild(x); changed();
  };
  const viaVideo = (el) => {
    const v = el.tagName === 'VIDEO' ? el : el.querySelector('video');
    if (!v) return false;
    if (!v.webkitEnterFullscreen) { fill(el); return true; }
    if (!v._jdfs) {
      v._jdfs = true;
      v.addEventListener('webkitbeginfullscreen', () => { now = v._jdel; changed(); });
      v.addEventListener('webkitendfullscreen', () => { const tv = now && now.id === 'tvPlayer'; now = null; changed(); if (tv) setTimeout(() => v.play().catch(() => {}), 350); });      // the phone pauses on the way out: live TV carries on
    }
    v._jdel = el;
    try { v.webkitEnterFullscreen(); } catch { fill(el); }       // no picture yet: the phone refuses
    return true;
  };
  if (!live) {
    P.requestFullscreen = function (o) {
      if (phone || !raw) { viaVideo(this); return Promise.resolve(); }
      try { return Promise.resolve(raw.call(this, o)); } catch (e) { return Promise.reject(e); }
    };
    const out = document.exitFullscreen || document.webkitExitFullscreen;
    document.exitFullscreen = () => {
      if (now) {
        const el = now, v = el.tagName === 'VIDEO' ? el : el.querySelector('video');
        if (el.classList.contains('jdfill')) { el.classList.remove('jdfill'); el.querySelector('.jdfill-x')?.remove(); now = null; changed(); }
        else if (v && v.webkitExitFullscreen) v.webkitExitFullscreen();
        return Promise.resolve();
      }
      return Promise.resolve(out && !phone ? out.call(document) : undefined);
    };
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => now || (phone ? null : document.webkitFullscreenElement || null) });
    if (!phone) document.addEventListener('webkitfullscreenchange', changed);
  }
  // can a page (not just a video) go full screen here?
  window.JDPageFull = !phone && !!raw;
  document.addEventListener('fullscreenchange', () => {
    const el = document.fullscreenElement, so = screen.orientation;
    if (!so || !so.lock || !matchMedia('(pointer: coarse)').matches) return;
    if (el && el.querySelector('video, canvas')) so.lock('landscape').catch(() => {}); else if (!el) try { so.unlock(); } catch {}
  });
})();
