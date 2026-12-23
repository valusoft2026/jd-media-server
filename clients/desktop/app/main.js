// JD Media Server app (Mac + Windows): opens your JD server full screen, like a TV app.
// First run finds JD on your home network (or you type its address); the address is remembered.
const { app, BrowserWindow, ipcMain, shell, Menu, dialog, net: enet } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const http = require('http');
const https = require('https');

app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
const CFG = path.join(app.getPath('userData'), 'jd.json');
const readCfg = () => { try { return JSON.parse(fs.readFileSync(CFG, 'utf8')); } catch { return {}; } };
// Games streamed from the server need the browser's video decoder, and voice chat needs the microphone:
// both only work on https. At home the server also answers on https://<server>:8443 (its own certificate),
// and saved plain-http servers are treated as secure as a fallback.
{ const insecure = (readCfg().servers || []).map((s) => s.url).filter((u) => /^http:/.test(u)); if (insecure.length) app.commandLine.appendSwitch('unsafely-treat-insecure-origin-as-secure', insecure.join(',')); }
const saveCfg = (c) => { fs.mkdirSync(path.dirname(CFG), { recursive: true }); fs.writeFileSync(CFG, JSON.stringify({ ...readCfg(), ...c }, null, 2)); };
let win = null;
// one window: opening JD again brings the first one forward
if (!process.env.JD_TEST_SETUP && !app.requestSingleInstanceLock()) app.exit(0);
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); } });
// The TV layout is drawn 1280 wide, like on the Fire TV, and scaled to whatever this screen is
let tvLayout = readCfg().layout !== 'desk';
function fit() {
  if (!win || win.isDestroyed()) return;
  const [w, h] = win.getContentSize(), local = win.webContents.getURL().startsWith('file:');
  win.webContents.setZoomFactor(tvLayout && !local ? Math.max(0.6, Math.min(4, w / 1280, h / 620)) : 1);
}

// ---- is there a JD server at this address? ----
function probe(base, timeout = 1500) {
  return new Promise((resolve) => {
    let u; try { u = new URL('/api/core/profiles', base); } catch { return resolve(null); }
    const lib = u.protocol === 'https:' ? https : http;
    const req = lib.get(u, { timeout, headers: { 'User-Agent': 'JD-App' }, rejectUnauthorized: false }, (res) => {
      let b = ''; res.setEncoding('utf8'); res.on('data', (d) => { b += d; if (b.length > 20000) req.destroy(); });
      res.on('end', () => { try { const j = JSON.parse(b); resolve(Array.isArray(j.users) ? { url: base.replace(/\/+$/, ''), people: j.users.length } : null); } catch { resolve(null); } });
    });
    req.on('timeout', () => req.destroy()); req.on('error', () => resolve(null));
  });
}
// ---- look for JD on the home network: every address on this computer's network, port 8484 ----
async function scan() {
  const nets = Object.values(os.networkInterfaces()).flat().filter((n) => n && n.family === 'IPv4' && !n.internal && /^(10|192\.168|172\.(1[6-9]|2\d|3[01]))\./.test(n.address));
  const found = new Map();
  for (const n of nets) {
    const pre = n.address.split('.').slice(0, 3).join('.');
    const all = [...Array(254).keys()].map((i) => `http://${pre}.${i + 1}:8484`);
    for (let i = 0; i < all.length; i += 64) {
      const res = await Promise.all(all.slice(i, i + 64).map((u) => probe(u, 700)));
      for (const r of res) if (r) found.set(r.url, r);
    }
  }
  return [...found.values()];
}

function showSetup(msg) {
  win.loadFile(path.join(__dirname, 'setup.html'), { query: { msg: msg || '', last: readCfg().server || '', v: app.getVersion() } });
}
// http://10.0.0.105:8484 → https://10.0.0.105:8443 when the server offers it
async function secureUrl(url) {
  try {
    const u = new URL(url); if (u.protocol !== 'http:') return url;
    const s = `https://${u.hostname}:8443`; return (await probe(s, 2500)) ? s : url;
  } catch { return url; }
}
const ownOrigin = (url) => { try { const o = new URL(url).origin; return servers().some((s) => { try { return new URL(s.url).origin === o; } catch { return false; } }); } catch { return false; } };
app.on('certificate-error', (e, wc, url, err, cert, cb) => { if (ownOrigin(url)) { e.preventDefault(); cb(true); } else cb(false); });
// Live connections (lobbies, voice, streamed games) check certificates separately: trust the home server's own
// certificate for your saved servers' addresses; everything else gets the normal check.
const ownHost = (h) => servers().some((s) => { try { return new URL(s.url).hostname === h; } catch { return false; } });
const back = () => win.webContents.executeJavaScript('window.JDBack ? (JDBack(), true) : false').then((ok) => { if (!ok && win.webContents.navigationHistory.canGoBack()) win.webContents.navigationHistory.goBack(); }).catch(() => {});
function openServer(url) {
  win.loadURL(url).catch(() => {});
}
function createWindow() {
  win = new BrowserWindow({
    width: Number(process.env.JD_TEST_W) || 1400, height: Number(process.env.JD_TEST_H) || 860, backgroundColor: '#07090F', title: 'JD Media Server', show: false,
    autoHideMenuBar: true, minWidth: 900, minHeight: 560,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), partition: 'persist:jd', contextIsolation: true, sandbox: true }
  });
  win.once('ready-to-show', () => { win.show(); if (readCfg().fullscreen) win.setFullScreen(true); });
  // links to other sites (streaming services, help pages) open in the normal browser
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\/([\w-]+\.)*(apple\.com|spotify\.com)\//.test(url)) return { action: 'allow' };   // Apple Music / Spotify sign-in pop-ups stay in the app
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    const s = readCfg().server;
    // your servers, plus a friend's lobby link on their own server, stay inside the app
    const known = servers().some((x) => url.startsWith(x.url)) || /^https?:\/\/[^/]+\/(lobby|play|party-play|ejs|api\/party|streamplay|stream)\//.test(url);
    if (!known && !url.startsWith('file:') && /^https?:/.test(url) && !/\/music-callback|accounts\.spotify\.com/.test(url)) { e.preventDefault(); shell.openExternal(url); }
  });
  win.webContents.on('did-fail-load', (e, code, desc, url, isMain) => { if (isMain && !String(url).startsWith('file:')) showSetup(`Couldn’t reach ${readCfg().server || 'the server'} (${desc}). Is it on, and is this computer on the same network?`); });
  win.webContents.on('before-input-event', (e, i) => {
    if (i.type !== 'keyDown') return;
    if (i.key === 'F11' || (i.key === 'f' && i.meta && i.control)) { win.setFullScreen(!win.isFullScreen()); e.preventDefault(); }
    if (i.key.toLowerCase() === 's' && i.shift && (i.control || i.meta)) { showSetup(); e.preventDefault(); }
  });
  for (const ev of ['resize', 'enter-full-screen', 'leave-full-screen', 'maximize', 'unmaximize']) win.on(ev, () => { fit(); setTimeout(fit, 250); });
  win.webContents.on('did-navigate', fit); win.webContents.on('dom-ready', fit);
  // Back on a Windows remote, media keyboard or mouse
  win.on('app-command', (e, cmd) => { if (cmd === 'browser-backward') { e.preventDefault(); back(); } });
  win.on('swipe', (e, dir) => { if (dir === 'left') back(); });
  win.webContents.on('render-process-gone', () => { const u = readCfg().server; if (u) openServer(u); else showSetup(); });
  const s = readCfg().server;
  if (process.env.JD_TEST_SETUP) showSetup();
  else if (s) secureUrl(s).then((u) => { if (u !== s) remember(u); openServer(u); });
  else showSetup();
  // developer check: JD_TEST_SHOT=/path.png saves a picture of the window after it loads
  if (process.env.JD_TEST_SHOT) win.webContents.on('did-finish-load', () => setTimeout(async () => { fs.writeFileSync(process.env.JD_TEST_SHOT, (await win.capturePage()).toPNG()); }, Number(process.env.JD_TEST_WAIT || 4000)));
}

ipcMain.handle('jd:scan', () => scan());
ipcMain.handle('jd:probe', (e, url) => probe(/^https?:\/\//.test(url) ? url : `http://${url}${/:\d+$/.test(url) ? '' : ':8484'}`, 4000));
// Several servers: your own, plus anyone else's you've been invited to (a lobby link opens their game)
const servers = () => readCfg().servers || (readCfg().server ? [{ url: readCfg().server }] : []);
function remember(url) { const list = servers().filter((s) => s.url !== url); list.unshift({ url }); saveCfg({ server: url, servers: list.slice(0, 12) }); }
ipcMain.handle('jd:use', async (e, url, open) => {
  const path0 = open && open.startsWith(url) ? open.slice(url.length) : '';
  url = await secureUrl(url); remember(url);
  openServer(url + path0); return true;
});
ipcMain.handle('jd:saved', () => servers());
// TV-box mode: always full screen, and open when the computer starts (for a Mac mini / mini PC at a TV)
const tvState = () => ({ fullscreen: !!readCfg().fullscreen, startup: app.getLoginItemSettings().openAtLogin });
function setTv(o) {
  if (o.fullscreen !== undefined) { saveCfg({ fullscreen: !!o.fullscreen }); win && win.setFullScreen(!!o.fullscreen); }
  if (o.startup !== undefined) app.setLoginItemSettings({ openAtLogin: !!o.startup, openAsHidden: false });
  buildMenu();
  return tvState();
}
ipcMain.handle('jd:tv', (e, o) => (o ? setTv(o) : tvState()));
ipcMain.handle('jd:forget', (e, url) => { saveCfg({ servers: servers().filter((s) => s.url !== url) }); return servers(); });
ipcMain.on('jd:layout', (e, on) => { if (tvLayout !== !!on) { tvLayout = !!on; saveCfg({ layout: on ? 'tv' : 'desk' }); buildMenu(); } fit(); });
ipcMain.handle('jd:full', () => win.webContents.executeJavaScript('window.__jdFull && __jdFull()', true));      // counts as a click, so a controller can start full screen
function setLayout(on) { win.webContents.executeJavaScript(`localStorage.setItem('jd.tv', '${on ? 1 : 0}'); location.reload()`).catch(() => {}); }
ipcMain.handle('jd:setup', () => showSetup());
ipcMain.handle('jd:openWeb', (e, url) => { if (/^https?:\/\//.test(url)) shell.openExternal(url); });

// ---- updates: the newest app on GitHub Releases ----
async function checkUpdate() {
  try {
    const r = await enet.fetch('https://api.github.com/repos/valusoft2026/jd-media-server/releases?per_page=10', { headers: { 'User-Agent': 'JD-App' } });
    if (!r.ok) return;
    const want = process.platform === 'darwin' ? /JD-Media-Server-App-([\d.]+)-arm64\.dmg$/ : /JD-Media-Server-App-([\d.]+)-x64\.exe$/;
    const cmp = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 4; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0); return 0; };
    let best = null;
    for (const rel of await r.json()) for (const a of rel.assets || []) { const m = want.exec(a.name); if (m && (!best || cmp(m[1], best.v) > 0)) best = { v: m[1], url: a.browser_download_url }; }
    if (best && cmp(best.v, app.getVersion()) > 0) {
      const { response } = await dialog.showMessageBox(win, { type: 'info', buttons: ['Download', 'Later'], defaultId: 0, message: `JD Media Server app ${best.v} is available`, detail: `You have ${app.getVersion()}.` });
      if (response === 0) shell.openExternal(best.url);
    }
  } catch {}
}

function buildMenu() {
  const isMac = process.platform === 'darwin', tv = tvState();
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(isMac ? [{ role: 'appMenu' }] : []),
    { label: 'JD', submenu: [
      { label: 'Servers & invites…', accelerator: 'CmdOrCtrl+Shift+S', click: () => showSetup() },
      { label: 'Home', accelerator: 'CmdOrCtrl+Shift+H', click: () => { const s = readCfg().server; if (s) openServer(s); } },
      { type: 'separator' },
      { label: 'TV layout (off = computer layout)', type: 'checkbox', checked: tvLayout, accelerator: 'CmdOrCtrl+Shift+T', click: (m) => setLayout(m.checked) },
      { label: 'Always full screen (TV box)', type: 'checkbox', checked: tv.fullscreen, click: (m) => setTv({ fullscreen: m.checked }) },
      { label: 'Open when this computer starts', type: 'checkbox', checked: tv.startup, click: (m) => setTv({ startup: m.checked }) },
      { role: 'togglefullscreen' }, { role: 'reload' }, ...(isMac ? [] : [{ role: 'quit' }])
    ] },
    { role: 'editMenu' }
  ]));
}
app.whenReady().then(() => {
  require('electron').session.fromPartition('persist:jd').setCertificateVerifyProc((req, cb) => cb(req.verificationResult === 'OK' ? 0 : ownHost(req.hostname) ? 0 : -3));
  buildMenu();
  createWindow();
  setTimeout(checkUpdate, 8000);
  app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
});
app.on('window-all-closed', () => app.quit());
