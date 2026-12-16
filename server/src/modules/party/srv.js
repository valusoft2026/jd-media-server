// "Run on server": lserver plays the game itself and streams it to everyone in the lobby.
//
// A headless Chromium on the server opens /srvplay (the same EmulatorJS cores the browsers use),
// encodes the picture with WebCodecs and sends it, plus the sound, over a WebSocket back to this
// process. We pass each frame on to the players over their lobby connection, and their button
// presses go the other way. Everyone sees the same picture, so weak devices (Fire TV, old Pis,
// browsers without WebGL) play as well as a fast Mac.
const fs = require('fs');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');
const config = require('../../core/config');
const U = require('../media/util');

const CANDIDATES = [process.env.CHROMIUM_PATH, '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome'].filter(Boolean);
const chromePath = () => CANDIDATES.find((p) => fs.existsSync(p));
const available = () => !!chromePath() && (() => { try { require.resolve('puppeteer-core'); return true; } catch { return false; } })();

let browserP = null, idleT = null, browserGpu = null;
const sessions = new Map();   // token -> session
// The graphics card draws the games and encodes the video when there is one (JD_SERVER_GL=cpu turns it off).
// If the card can't run a game, JD remembers that and uses the processor from then on (until a restart).
let gpuBroken = false;
const wantGpu = () => !gpuBroken && process.env.JD_SERVER_GL !== 'cpu' && !!U.VAAPI_DEV;

async function browser() {
  clearTimeout(idleT);
  const gpu = wantGpu();
  if (browserP) {
    const b = await browserP.catch(() => null);
    if (b && b.connected && browserGpu === gpu) return b;
    if (b && b.connected && !sessions.size) b.close().catch(() => {});
    else if (b && b.connected) return b;
  }
  const puppeteer = require('puppeteer-core');
  const gl = gpu
    ? ['--use-gl=angle', '--use-angle=gl-egl', `--render-node-override=${U.VAAPI_DEV}`, '--ignore-gpu-blocklist', '--enable-gpu-rasterization', '--enable-zero-copy',
       '--enable-features=VaapiVideoEncoder,VaapiVideoDecoder,AcceleratedVideoEncoder,VaapiIgnoreDriverChecks,CanvasOopRasterization']
    : ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
  browserGpu = gpu;
  browserP = puppeteer.launch({
    executablePath: chromePath(), headless: true,
    env: { ...process.env, LIBVA_DRIVER_NAME: process.env.LIBVA_DRIVER_NAME || 'radeonsi' },
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-background-networking', '--disable-sync', '--no-first-run', '--autoplay-policy=no-user-gesture-required',
      '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', ...gl]
  });
  const b = await browserP.catch((e) => { browserP = null; throw e; });
  console.log(`[server game] browser ready — ${gpu ? 'graphics card ' + U.VAAPI_DEV : 'processor (no graphics card)'}`);
  b.on('disconnected', () => { browserP = null; for (const s of sessions.values()) s.onExit && s.onExit('The server game stopped'); });
  return b;
}
function maybeIdle() { clearTimeout(idleT); if (!sessions.size) idleT = setTimeout(async () => { if (sessions.size || !browserP) return; const b = await browserP.catch(() => null); browserP = null; b && b.close().catch(() => {}); }, 5 * 60e3); }

// Start a server game. send(member, data) passes frames on; onExit(reason) when it ends by itself.
async function start(opts) {
  const usedGpu = wantGpu();
  try { return await open(opts, usedGpu); }
  catch (e) {
    if (!usedGpu) throw e;
    console.warn('[server game] graphics card could not run the game — switching to the processor:', e.message);
    gpuBroken = true;
    return open(opts, false);
  }
}
async function open({ game, roomId, cheats, onFrame, onInfo, onExit, onStat }, gpu) {
  const token = crypto.randomBytes(24).toString('base64url');
  const s = { token, game, roomId, cheats: cheats || [], onFrame, onInfo, onExit, onStat, ws: null, page: null, info: null, closed: false, gpu };
  sessions.set(token, s);
  let started;
  s.ready = new Promise((res, rej) => { started = { res, rej }; });
  s.started = started;
  try {
    const b = await browser();
    s.page = await b.newPage();
    await s.page.setViewport({ width: 640, height: 480 });
    s.page.on('console', (m) => { if (m.type() === 'error' || /error|fail/i.test(m.text())) console.log('[server game]', m.text().slice(0, 300)); });
    s.page.on('response', (r) => { if (r.status() >= 400) console.log('[server game] missing', r.status(), r.url().replace(/^https?:\/\/[^/]+/, '').replace(/\/srv\/[^/]+/, '/srv/…').slice(0, 200)); });
    s.page.on('pageerror', (e) => console.log('[server game] page error', String(e).slice(0, 300)));
    s.page.on('close', () => { if (!s.closed) stop(token, 'The server game stopped'); });
    await s.page.goto(`http://127.0.0.1:${config.port}/srvplay?t=${token}`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    // the game has to actually start (and the picture be encodable) within 40 s
    await Promise.race([s.ready, new Promise((_, rej) => setTimeout(() => rej(new Error('the game did not start in time')), 40000))]);
  } catch (e) { const quiet = s.onExit; s.onExit = null; stop(token); s.onExit = quiet; throw e; }
  return s;
}
function stop(token, reason) {
  const s = sessions.get(token);
  if (!s || s.closed) return;
  s.closed = true;
  sessions.delete(token);
  try { s.ws && s.ws.close(); } catch {}
  if (s.page) s.page.close().catch(() => {});
  if (reason && s.onExit) s.onExit(reason);
  maybeIdle();
}
const toPage = (s, o) => { if (s && s.ws && s.ws.readyState === 1) s.ws.send(JSON.stringify(o)); };
const input = (s, slot, i, v) => toPage(s, { k: 'in', p: slot, i, v });
const keyframe = (s, tier) => toPage(s, { k: 'key', tier });
const tiers = (s, on) => toPage(s, { k: 'tiers', on });
const codec = (s, c) => toPage(s, { k: 'codec', c });
const setCheats = (s, list) => { s.cheats = list || []; toPage(s, { k: 'cheats', list: s.cheats }); };

// the server page's own connection
const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 * 1024 });
function upgrade(req, sock, head) {
  const url = new URL(req.url, 'http://x');
  const s = sessions.get(url.searchParams.get('t') || '');
  const local = /^(127\.|::1|::ffff:127\.)/.test(String(req.socket.remoteAddress || '')) && !req.headers['x-forwarded-for'];
  if (!s || !local) { sock.write('HTTP/1.1 401 Unauthorized\r\n\r\n'); return sock.destroy(); }
  wss.handleUpgrade(req, sock, head, (ws) => {
    s.ws = ws;
    ws.on('message', (data, isBinary) => {
      if (isBinary) return s.onFrame(data);
      let m; try { m = JSON.parse(data.toString()); } catch { return; }
      if (m.k === 'info') { s.info = { ...m, gpu: s.gpu }; s.onInfo && s.onInfo(s.info); }
      else if (m.k === 'started') { s.started && s.started.res(); }
      else if (m.k === 'stat') { s.stat = m; s.onStat && s.onStat(m); }
      else if (m.k === 'fail') { if (s.started) s.started.rej(new Error(m.error || 'unknown error')); stop(s.token, `The server couldn’t start the game: ${m.error || 'unknown error'}`); }
    });
    ws.on('close', () => { if (!s.closed) stop(s.token, 'The server game stopped'); });
  });
}
const byToken = (t) => sessions.get(t);

const status = () => ({ gpu: wantGpu(), device: U.VAAPI_DEV, gpuBroken });
module.exports = { status, available, start, stop, input, keyframe, tiers, codec, setCheats, upgrade, byToken };
