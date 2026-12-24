// JD Media Server — hub
const fs = require('fs');
const path = require('path');
const http = require('http');
const express = require('express');
const config = require('./core/config');
const admin = require('./modules/admin'); // first, so it keeps the server's log from the start
const { db, getSetting, setSetting } = require('./core/db');
const auth = require('./core/auth');
const arcade = require('./modules/arcade/routes');
const scanner = require('./modules/arcade/scanner');
const scraper = require('./modules/arcade/scraper');
const party = require('./modules/party/party');
const { BY_ID } = require('./modules/arcade/systems');
require('./modules/media/db'); require('./modules/media/onelib').join();      // before anything reads the libraries
const media = require('./modules/media/routes');
const mediaScanner = require('./modules/media/scanner');
const tv = require('./modules/media/tv');
const streaming = require('./modules/media/streaming');
const immich = require('./modules/media/immich');
const images = require('./modules/arcade/images');
const cheats = require('./modules/arcade/cheats');
const dupes = require('./modules/arcade/dupes');

// One bad request must never take the whole hub down
process.on('unhandledRejection', (e) => console.error('[unhandled]', e && e.stack || e));
process.on('uncaughtException', (e) => console.error('[uncaught]', e && e.stack || e));

const app = express();
app.disable('x-powered-by');
if (config.trustProxy) app.set('trust proxy', 'loopback, linklocal, uniquelocal');

// Cross-origin isolation lets threaded cores (PSP, DOS) use SharedArrayBuffer (needs HTTPS or localhost).
// Only the game pages need it; the rest of the app can show trailers and streaming-service pages.
const ISOLATED = /^\/(play\/|party-play|lobby\/|ejs\/)/;
app.use((req, res, next) => {
  if (ISOLATED.test(req.path)) {
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
  }
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  next();
});

// "Home network only": nothing from outside the house gets in (TVs, phones and the JD apps at home work as usual)
app.use((req, res, next) => {
  if (getSetting('lanOnly', false) && !auth.isLan(req.ip)) return res.status(403).type('text').send('This JD Media Server only answers on its home network.');
  next();
});
app.use(auth.middleware);
const json = express.json();

// ---- core: sign-in, profiles, users, settings ----
app.post('/api/core/login', json, auth.login);
app.post('/api/core/logout', auth.logout);
app.get('/api/core/profiles', auth.profiles);
app.get('/login', (req, res) => res.sendFile(path.join(config.WEB_DIR, 'login.html')));
app.get('/api/core/info', (req, res) => res.json({
  name: config.name, version: config.version, build: config.build,
  user: req.user || null, lan: auth.isLan(req.ip),
  settings: { theme: getSetting('theme', 'system'), allowInternet: getSetting('allowInternet', config.allowInternetDefault), lanProfiles: getSetting('lanProfiles', true), lanOnly: getSetting('lanOnly', false), timezone: getSetting('timezone', ''), oneVersion: getSetting('oneVersion', true) }
}));
app.put('/api/core/settings', auth.requireAdmin, json, (req, res) => {
  const b = req.body || {};
  if (['system', 'dark', 'light', 'y80', 'y90', 'y2000', 'y2010', 'glass', 'cinema', 'neon', 'minimal', 'wall', 'aqua', 'sunset', 'plex', 'flow3d', 'immersive'].includes(b.theme)) setSetting('theme', b.theme);
  if (typeof b.timezone === 'string') { try { if (b.timezone) new Intl.DateTimeFormat('en', { timeZone: b.timezone }); setSetting('timezone', b.timezone); } catch { return res.status(400).json({ error: 'Unknown time zone' }); } }
  if (typeof b.allowInternet === 'boolean') { setSetting('allowInternet', b.allowInternet); if (b.allowInternet) scraper.run(); }
  if (typeof b.lanProfiles === 'boolean') setSetting('lanProfiles', b.lanProfiles);
  if (typeof b.lanOnly === 'boolean') setSetting('lanOnly', b.lanOnly);
  if (typeof b.oneVersion === 'boolean') { setSetting('oneVersion', b.oneVersion); dupes.run(); }
  res.json({ theme: getSetting('theme', 'system'), allowInternet: getSetting('allowInternet', config.allowInternetDefault), lanProfiles: getSetting('lanProfiles', true) });
});
app.get('/api/core/users', auth.requireAdmin, (req, res) => res.json(auth.listUsers()));
app.post('/api/core/users', auth.requireAdmin, json, (req, res) => {
  try { auth.createUser(req.body || {}); party.ensureAllLobbies(); res.json(auth.listUsers()); } catch (e) { res.status(400).json({ error: e.message }); }
});
app.put('/api/core/users/:id', json, (req, res) => {
  try {
    const id = Number(req.params.id), before = db.prepare('SELECT name, username FROM users WHERE id = ?').get(id);
    auth.updateUser(id, req.body || {}, req.user);
    const after = db.prepare('SELECT name, username FROM users WHERE id = ?').get(id);
    if (before && after) party.renameOwner(id, before, after);
    res.json({ ok: true });
  } catch (e) { res.status(400).json({ error: e.message }); }
});
app.delete('/api/core/users/:id', (req, res) => {
  try { auth.deleteUser(Number(req.params.id), req.user); res.json(auth.listUsers()); } catch (e) { res.status(400).json({ error: e.message }); }
});

app.use('/api/arcade', arcade.router);
app.use('/api/party', party.router);
app.use('/api/arcade/images', images.router);
app.use('/api/arcade/cheats', cheats.router);
app.use('/api/media/together', require('./modules/media/together').router);
app.use('/api/media', media.router);
app.use('/api/photos', media.photos);
app.use('/api/cloud', media.cloud);
app.use('/api/tv', tv.router);
app.use('/api/watch', streaming.router);
app.use('/api/immich', immich.router);
const streamer = require('./modules/streamer');
app.use('/api/stream', streamer.router);
app.use('/api/music', require('./modules/music').router);
app.use('/api/admin', admin.router);
app.use('/api/dvr', require('./modules/media/dvr').router);
app.use('/stream', streamer.proxy); // streamed consoles, relayed only to signed-in players in that session

// ---- player page: EmulatorJS configured for one game ----
const CSP = "default-src 'self' blob: data:; script-src 'self' 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' blob:; style-src 'self' 'unsafe-inline'; connect-src 'self' blob: data: ws: wss:; img-src 'self' blob: data:; media-src 'self' blob:; worker-src 'self' blob:; frame-src 'self' blob: https://www.youtube-nocookie.com https://www.youtube.com";
const PLAY_TEMPLATE = () => fs.readFileSync(path.join(config.WEB_DIR, 'play.html'), 'utf8');
const biosUrl = (s) => {
  for (const b of s.bios || []) if (fs.existsSync(path.join(config.dirs.bios, b.file))) return `/bios/${encodeURIComponent(b.file)}`;
  return '';
};
app.get('/play/:id', (req, res) => {
  const g = arcade.getGame(req.params.id);
  if (!g) return res.redirect('/');
  const s = BY_ID[g.system];
  if (!s || s.mode !== 'browser') return res.redirect(`/#/game/${g.id}`);
  const pg = arcade.publicGame(g, req.user.id);
  const cfg = {
    id: g.id, uid: req.user.id, title: g.title, system: s.id, systemName: s.name, ejs: s.ejs, core: s.core, threads: !!s.threads,
    rom: `/api/arcade/games/${g.id}/rom/${encodeURIComponent(g.kind === 'file' ? g.file_name : `${g.title}.zip`)}`, romName: g.kind === 'file' ? g.file_name : `${g.title}.zip`,
    bios: biosUrl(s), resume: req.query.resume === '1' && pg.hasSave, color: s.color,
    art: pg.art.box, snap: pg.art.snap, year: g.year, genre: g.genre, players: g.players, arcade: pg.arcade
  };
  res.setHeader('Content-Security-Policy', CSP);
  res.type('html').send(PLAY_TEMPLATE().replace('/*JD_CONFIG*/null', JSON.stringify(cfg).replace(/</g, '\\u003c')));
});
// Online game page (loaded inside the lobby; the ROM comes from the lobby)
app.get('/srvplay', (req, res) => { if (req.headers['x-forwarded-for'] || !/^(127\.|::1|::ffff:127\.)/.test(String(req.socket.remoteAddress || ''))) return res.status(404).end(); res.sendFile(path.join(config.WEB_DIR, 'srvplay.html')); });
app.get('/music-callback', (req, res) => { res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src https://accounts.spotify.com"); res.sendFile(path.join(config.WEB_DIR, 'music-callback.html')); });
app.get('/streamplay', (req, res) => { res.setHeader('Content-Security-Policy', CSP); res.sendFile(path.join(config.WEB_DIR, 'streamplay.html')); });
app.get('/party-play', (req, res) => { res.setHeader('Content-Security-Policy', CSP); res.sendFile(path.join(config.WEB_DIR, 'party-play.html')); });
app.get('/bios/:file', (req, res) => {
  const f = path.join(config.dirs.bios, path.basename(req.params.file));
  if (!fs.existsSync(f)) return res.status(404).end();
  res.sendFile(f);
});
// Permanent lobby links: /lobby/<slug>
app.get('/lobby/:slug', (req, res) => { res.setHeader('Content-Security-Policy', CSP); res.sendFile(path.join(config.WEB_DIR, 'lobby.html')); });

app.use('/ejs', express.static(config.EJS_DIR, { maxAge: '7d', setHeaders: (res) => res.setHeader('Cross-Origin-Resource-Policy', 'same-origin') }));
app.use(express.static(config.WEB_DIR, { maxAge: 0, index: 'index.html' }));

app.use((err, req, res, next) => {
  console.error('[error]', req.method, req.path, err.message);
  if (!res.headersSent) res.status(500).json({ error: err.message });
  else res.end();
});

const server = http.createServer(app);
// The JD apps (Pi, Fire TV, Mac, Windows) find the hub on the home network by asking "JD?" on UDP 8484
(() => {
  const dg = require('dgram').createSocket({ type: 'udp4', reuseAddr: true });
  dg.on('message', (m, r) => { if (String(m).trim() === 'JD?') dg.send(JSON.stringify({ jd: config.name, version: config.version, port: Number(process.env.JD_PORT || config.port), ip: process.env.JD_HOST_IP || '' }), r.port, r.address); });
  dg.on('error', (e) => console.warn('[discovery]', e.message));
  dg.bind(config.port);
})();
party.attach(server);
// Home-network HTTPS (self-signed) for the JD apps: browsers and app web views only allow the video decoder,
// microphone (voice chat) and some game features on https, so the apps use https://<server>:8443 at home.
(() => {
  const port = Number(process.env.JD_TLS_PORT || 8443);
  if (!port) return;
  try {
    const dir = path.join(config.DATA, 'tls'), key = path.join(dir, 'key.pem'), crt = path.join(dir, 'cert.pem');
    if (!fs.existsSync(crt)) {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      const ips = new Set(['127.0.0.1', process.env.JD_HOST_IP].filter(Boolean));
      for (const a of Object.values(require('os').networkInterfaces()).flat()) if (a && a.family === 'IPv4') ips.add(a.address);
      const san = ['DNS:localhost', ...[...ips].map((i) => 'IP:' + i)].join(',');
      require('child_process').execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '3650', '-subj', '/CN=JD Media Server', '-addext', 'subjectAltName=' + san, '-keyout', key, '-out', crt], { stdio: 'ignore' });
      fs.chmodSync(key, 0o600);
    }
    const tls = require('https').createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(crt) }, app);
    party.attach(tls);
    tls.on('error', (e) => console.warn('[https]', e.message));
    tls.listen(port, () => console.log(`Home-network HTTPS for the apps on :${port}`));
  } catch (e) { console.warn('[https] off:', e.message); }
})();
server.listen(config.port, () => {
  console.log(`${config.name} ${config.version} (build ${config.build}) on :${config.port}`);
  console.log(`Master games folder: ${config.master}`);
  if (!fs.existsSync(path.join(config.EJS_DIR, 'loader.js'))) console.warn(`EmulatorJS not found at ${config.EJS_DIR}`);
  const afterScan = () => dupes.run().then(() => scraper.run()).then(() => dupes.run());
  scanner.scan().then(afterScan);
  scanner.watch();
  scanner.onScanned = afterScan;
  setInterval(() => scanner.scan().then(afterScan), 15 * 60 * 1000); // linked drives / NAS
  images.restore();
  mediaScanner.scan().then(() => mediaScanner.watch());
  require('./modules/media/optimize').start();
  setInterval(() => mediaScanner.scan(), 30 * 60 * 1000);
  tv.start();
});
