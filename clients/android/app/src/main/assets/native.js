// Added by the Android / Fire TV app to every JD page: videos and Live TV play in the app's own
// player instead of inside the web page. Works with any JD server version.
(function () {
  var N = window.JDNative, M = window.JDMedia;
  if (!N || !N.playVideo || !M || !M.play || M.nativeDone) return;
  document.documentElement.classList.add('native');
  var get = function (u) { return fetch(u).then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); }); };
  var webPlay = M.play, now = null;
  M.play = function (id, opts) {
    opts = opts || {};
    if (opts.party) return webPlay.call(M, id, opts);          // watching together stays in the page (it keeps everyone in step)
    return Promise.all([get('/api/media/items/' + id + '/playinfo'), get('/api/media/items/' + id)]).then(function (a) {
      var info = a[0], item = a[1];
      now = { item: item, el: document.activeElement };
      N.playVideo(JSON.stringify({
        kind: 'video', id: id, title: item.showInfo ? item.showInfo.title : item.title,
        sub: item.showInfo ? 'S' + item.season + ' · E' + item.episode + ' · ' + item.title : '',
        position: opts.from !== undefined ? opts.from : info.position > 30 ? info.position : 0,
        duration: info.duration || item.duration || 0, hasVideo: !!item.vcodec, subs: info.subs || [], next: !!item.next
      }));
    }).catch(function () { return webPlay.call(M, id, opts); });
  };
  // a console this device can't run itself: on a TV the server runs the game and streams it; elsewhere it plays in the web player
  var elsewhere = function (id, resume) {
    var web = function () { location.href = '/play/' + id + '?web=1' + (resume ? '&resume=1' : ''); };
    if (N.platform() !== 'firetv') return web();
    get('/api/party/lobbies').then(function (l) { if (!l[0]) throw 0; location.href = '/lobby/' + encodeURIComponent(l[0].slug) + '?game=' + id + '&solo=1'; }).catch(web);
  };
  // games: the app downloads the game and runs it with its own emulator. Systems it doesn't have go to the web player.
  M.nativeGame = function (id, resume) {
    var web = function () { elsewhere(id, resume); };
    var el = document.activeElement;
    fetch('/play/' + id + '?web=1' + (resume ? '&resume=1' : '')).then(function (r) { return r.text(); }).then(function (t) {
      var m = t.match(/window\.JD = (\{.*?\});<\/script>/), c = m && JSON.parse(m[1]);
      if (!c || !N.playGame || N.gameSystems().split(',').indexOf(c.system) < 0) return web();
      c.user = c.uid || (document.querySelector('#meName') || {}).textContent || '';
      now = { item: {}, el: el };
      N.playGame(JSON.stringify(c));
      setTimeout(function () { var l = document.querySelector('.launch'); if (l) l.remove(); }, 600);
    }).catch(web);
  };
  // the player closed: play the next episode, or go back to exactly where you were
  M.nativeDone = function (r) {
    var was = now; now = null;
    if (r.kind === 'game' && r.failed) { elsewhere(r.id, r.resume); return; }
    if (r.ended && was && was.item.next) return M.play(was.item.next.id, { from: 0 });
    if (r.kind === 'video' && /^#\/(movie|show)/.test(location.hash)) {
      return Promise.resolve(M.route(location.hash)).then(function () { var b = document.querySelector('#dPlay, #sPlay'); if (b) b.focus(); });
    }
    if (r.channel) { var c = document.querySelector('#guide .gch[data-ch="' + r.channel + '"], #favs [data-ch="' + r.channel + '"]'); if (c) { if (window.JDNav) JDNav.focus(c); else c.focus(); return; } }
    if (was && was.el && was.el.isConnected) was.el.focus({ preventScroll: true });
  };
  // Live TV: OK on a channel (in the guide, favorites or on Home) opens it full screen; Up/Down there changes channel
  M.nativeLive = function (id, name) {
    if (M.tv && M.tv.leave) M.tv.leave();
    var list = [].map.call(document.querySelectorAll('#guide .gch, #favs .favb'), function (x) {
      var n = x.querySelector('#favs .favname') || x.querySelector('span'), small = n && n.querySelector('small'), num = small ? small.textContent : '';
      return { id: Number(x.dataset.ch), number: num.trim(), name: n ? n.textContent.slice(num.length).trim() : '' };
    });
    var i = list.findIndex(function (c) { return c.id === id; });
    if (i < 0) { list = [{ id: id, number: '', name: name || 'Live TV' }]; i = 0; }
    N.playLive(JSON.stringify({ kind: 'live', channels: list, index: i }));
  };
  // DVR recordings play in the app's own player too
  document.addEventListener('click', function (e) {
    var b = /^#\/tv\/recordings/.test(location.hash) && e.target.closest && e.target.closest('[data-play]');
    if (!b) return;
    e.preventDefault(); e.stopImmediatePropagation();
    now = { item: {}, el: b };
    var t = b.closest('.li'), h = t && t.querySelector('b'), s = t && t.querySelector('.tip');
    N.playVideo(JSON.stringify({ kind: 'video', url: '/api/dvr/' + b.dataset.play + '/file', title: h ? h.textContent : 'Recording', sub: s ? s.textContent : '', hasVideo: true, position: 0 }));
  }, true);
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('#guide [data-ch], #favs [data-ch], a[href^="#/tv/ch/"]');
    if (!b || b.dataset.later) return;
    e.preventDefault(); e.stopImmediatePropagation();
    now = { item: {}, el: b };
    M.nativeLive(Number(b.dataset.ch || b.getAttribute('href').split('/').pop()), b.title || (b.querySelector('.pcap b') || b).textContent.trim());
  }, true);
  if (M.tv && document.querySelector('#tvV')) M.tv.leave();
})();
