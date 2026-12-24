// The Back button while a game is on screen in the Android / Fire TV app.
// App 1.4.0 and older treated a controller's B as "Back", thought every game page was the Home screen, and closed JD
// after two presses. Newer versions hand B to the game. For the old ones: say this isn't Home, and pass B on as a tap.
(function () {
  const N = window.JDNative, v = (navigator.userAgent.match(/JDApp\/(\d+)\.(\d+)\.(\d+)/) || []).slice(1).map(Number);
  const old = !!N && N.app !== 'desktop' && v.length === 3 && v[0] * 1e6 + v[1] * 1e3 + v[2] < 1004001;
  if (old && !location.hash) history.replaceState(history.state, '', location.pathname + location.search + '#game');
  const pads = () => (navigator.getGamepads ? [...navigator.getGamepads()].filter(Boolean) : []);
  window.JDGameBack = {
    /** playing(): is a game running now · tap(i): press a game button briefly · back(): what Back does then */
    wire({ playing, tap, back }) {
      document.addEventListener('nav:back', (e) => {
        if (!playing()) return;
        e.preventDefault(); e.stopImmediatePropagation();
        if (old && !document.getElementById('modal') && pads().length) tap(0); else back();
      }, true);
    }
  };
})();
