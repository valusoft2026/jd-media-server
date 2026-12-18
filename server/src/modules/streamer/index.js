// Streamed consoles: games too heavy for a browser run in their own emulator container (PS2 first)
// and stream into JD's page. JD is the only way in:
//   - the emulator container has no published ports and a stream password only JD knows
//   - JD launches games through the container's private broker API (shared secret)
//   - JD relays the stream at /stream/<platform>/ only to signed-in users who are in that game session,
//     using a one-time ticket that becomes a short-lived, signed, HttpOnly cookie scoped to that path.
// The container's settings live in DATA/streaming/<platform>.json, written by streaming/setup.sh.
const fs = require('fs');
const path = require('path');
const http = require('http');
const net = require('net');
const crypto = require('crypto');
const express = require('express');
const config = require('../../core/config');
const { db } = require('../../core/db');
const auth = require('../../core/auth');

const DIR = path.join(config.DATA, 'streaming');
const PLATFORMS = { ps2: { system: 'ps2', name: 'PlayStation 2' }, x360: { system: 'x360', name: 'Xbox 360' }, ps3: { system: 'ps3', name: 'PlayStation 3' } };
const BY_SYSTEM = Object.fromEntries(Object.entries(PLATFORMS).map(([id, p]) => [p.system, id]));
const COOKIE_HOURS = 12;

function cfg(id) {
  if (!PLATFORMS[id]) return null;
  try {
    const c = JSON.parse(fs.readFileSync(path.join(DIR, `${id}.json`), 'utf8'));
    return { id, ...PLATFORMS[id], http: 3000, broker: 8000, romRoot: '/games', ...c };
  } catch { return null; }
}
// Which platform streams a given system (null = not set up)
const platformFor = (system) => { const id = BY_SYSTEM[system]; return id && cfg(id) ? id : null; };

// ---- broker (private API inside the emulator container) ----
function broker(c, method, p, body, timeout = 8000) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const q = http.request({ host: c.host, port: c.broker, method, path: p, timeout,
      headers: { 'X-Broker-Secret': c.secret, ...(data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {}) } }, (r) => {
      let b = ''; r.setEncoding('utf8'); r.on('data', (d) => { b += d; });
      r.on('end', () => { let j; try { j = JSON.parse(b); } catch { j = { raw: b }; } resolve({ status: r.statusCode, body: j }); });
    });
    q.on('error', reject);
    q.on('timeout', () => q.destroy(new Error('The game container did not answer')));
    if (data) q.write(data);
    q.end();
  });
}

// ---- sessions: one game per container ----
const sessions = new Map();           // platform -> { sid, platform, owner, ownerName, users:Set, gameId, title, started, sockets:Set }
const tickets = new Map();            // one-time ticket -> { platform, sid, uid, exp }
const KEY = crypto.randomBytes(32);   // stream cookies end with a JD restart; the game page re-opens them
const sign = (v) => crypto.createHmac('sha256', KEY).update(v).digest('hex');
const cookieName = (p) => `jd_stream_${p}`;

function ticketFor(s, uid) {
  for (const [k, t] of tickets) if (t.exp < Date.now()) tickets.delete(k);
  const t = crypto.randomBytes(24).toString('base64url');
  tickets.set(t, { platform: s.platform, sid: s.sid, uid, exp: Date.now() + 60e3 });
  return t;
}
function streamCookie(req, s, uid) {
  const v = `${s.sid}.${uid}.${Date.now() + COOKIE_HOURS * 3600e3}`;
  const secure = req.secure || req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
  return `${cookieName(s.platform)}=${v}.${sign(v)}; Path=/stream/${s.platform}/; HttpOnly; SameSite=Strict; Max-Age=${COOKIE_HOURS * 3600}${secure}`;
}
const cookies = (req) => Object.fromEntries((req.headers.cookie || '').split(/;\s*/).filter(Boolean).map((c) => { const i = c.indexOf('='); return [c.slice(0, i), c.slice(i + 1)]; }));

// Who may see /stream/<platform>/...: a signed-in JD user, in the current session, holding a valid ticket or cookie
function gate(req, platform, rawUrl = req.url) {
  const c = cfg(platform);
  if (!c) return { status: 404 };
  const u = auth.userFromReq(req);
  if (!u) return { status: 401 };
  const s = sessions.get(platform);
  if (!s || !s.users.has(u.id)) return { status: 403 };
  const url = new URL(rawUrl, 'http://x');
  const t = url.searchParams.get('jdt');
  if (t) {
    const k = tickets.get(t); tickets.delete(t);
    if (!k || k.exp < Date.now() || k.sid !== s.sid || k.uid !== u.id || k.platform !== platform) return { status: 403 };
    url.searchParams.delete('jdt');
    return { c, s, u, redirect: url.pathname + url.search, setCookie: streamCookie(req, s, u.id) };
  }
  const v = cookies(req)[cookieName(platform)] || '';
  const [sid, uid, exp, sig] = v.split('.');
  const body = `${sid}.${uid}.${exp}`;
  if (!sig || sig.length !== 64 || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(sign(body)))) return { status: 403 };
  if (sid !== s.sid || Number(uid) !== u.id || Number(exp) < Date.now()) return { status: 403 };
  return { c, s, u };
}
const ENDED = '<!doctype html><meta charset="utf-8"><body style="background:#000;color:#ccc;font:16px system-ui;display:grid;place-items:center;height:100vh;margin:0">This game session has ended or isn\'t yours. Start it again from JD.</body>';

// Headers for the container: no JD cookies, no outside credentials, our own login
function upstreamHeaders(rawHeaders, c) {
  const out = [];
  for (let i = 0; i < rawHeaders.length; i += 2) {
    const k = rawHeaders[i], lk = k.toLowerCase();
    let v = rawHeaders[i + 1];
    if (lk === 'authorization' || lk === 'host' || lk === 'proxy-authorization') continue;
    if (lk === 'cookie') {
      v = v.split(/;\s*/).filter((x) => x && !/^(jd_session|jd_stream_[a-z0-9]+)=/.test(x)).join('; ');
      if (!v) continue;
    }
    out.push([k, v]);
  }
  out.push(['Host', `${c.host}:${c.http}`], ['Authorization', 'Basic ' + Buffer.from(`jd:${c.password}`).toString('base64')]);
  return out;
}

// ---- HTTP relay: /stream/<platform>/... ----
function proxy(req, res) {
  const m = /^\/stream\/([a-z0-9]+)\//.exec(req.originalUrl);
  if (!m) return res.status(404).end();
  const g = gate(req, m[1], req.originalUrl);
  if (g.status) return res.status(g.status).type('html').send(ENDED);
  if (g.redirect) { res.setHeader('Set-Cookie', g.setCookie); res.setHeader('Cache-Control', 'no-store'); return res.redirect(302, g.redirect); }
  const headers = {};
  for (const [k, v] of upstreamHeaders(req.rawHeaders, g.c)) headers[k] = headers[k] ? `${headers[k]}, ${v}` : v;
  const up = http.request({ host: g.c.host, port: g.c.http, method: req.method, path: req.originalUrl, headers }, (r) => {
    const h = { ...r.headers };
    delete h['www-authenticate']; delete h['x-frame-options']; delete h['content-security-policy'];
    h['cache-control'] = h['cache-control'] || 'no-store';
    res.writeHead(r.statusCode, h);
    r.pipe(res);
  });
  up.on('error', () => { if (!res.headersSent) res.status(502).type('text').send('The game stream is not answering.'); else res.end(); });
  req.pipe(up);
}

// ---- WebSocket relay (the video/audio/input channel) ----
function upgrade(req, sock, head) {
  const m = /^\/stream\/([a-z0-9]+)\//.exec(req.url);
  const g = m ? gate(req, m[1]) : { status: 404 };
  if (g.status || g.redirect) { sock.write(`HTTP/1.1 ${g.status || 403} Forbidden\r\nConnection: close\r\n\r\n`); return sock.destroy(); }
  const up = net.connect(g.c.http, g.c.host, () => {
    const lines = [`${req.method} ${req.url} HTTP/1.1`, ...upstreamHeaders(req.rawHeaders, g.c).map(([k, v]) => `${k}: ${v}`)];
    up.write(lines.join('\r\n') + '\r\n\r\n');
    if (head && head.length) up.write(head);
    sock.pipe(up).pipe(sock);
  });
  const pair = { sock, up, uid: g.u.id };
  g.s.sockets.add(pair);
  const done = () => { g.s.sockets.delete(pair); sock.destroy(); up.destroy(); };
  up.on('error', done); sock.on('error', done); up.on('close', done); sock.on('close', done);
  up.setNoDelay(true); sock.setNoDelay(true);
}

function endSession(platform) {
  const s = sessions.get(platform);
  if (!s) return;
  for (const p of s.sockets) { p.sock.destroy(); p.up.destroy(); }
  sessions.delete(platform);
}

// ---- PS2 BIOS: read version/region from the BIOS's own ROMVER entry ----
const REGION = { J: 'Japan', A: 'USA', E: 'Europe', H: 'Asia', C: 'China', T: 'Taiwan', U: 'USA' };
function ps2BiosInfo(buf) {
  const i = buf.indexOf('RESET\0');
  if (i < 0) return null;
  let off = 0;
  for (let p = i; p + 16 <= buf.length; p += 16) {
    const name = buf.toString('latin1', p, p + 10).replace(/\0[\s\S]*$/, '');
    if (!name) break;
    const size = buf.readUInt32LE(p + 12);
    if (name === 'ROMVER') {
      const m = /^(\d\d)(\d\d)([A-Z])([A-Z])(\d{8})/.exec(buf.toString('latin1', off, off + 14));
      return m ? { version: `${Number(m[1])}.${m[2]}`, region: REGION[m[3]] || m[3], console: m[4] === 'D' ? 'devkit' : 'retail', date: `${m[5].slice(0, 4)}-${m[5].slice(4, 6)}-${m[5].slice(6)}` } : null;
    }
    off += (size + 15) & ~15;
  }
  return null;
}
function ps2BiosList() {
  const dir = config.dirs.bios;
  const out = [];
  let names = [];
  try { names = fs.readdirSync(dir); } catch {}
  for (const n of names) {
    const f = path.join(dir, n);
    try {
      const st = fs.statSync(f);
      if (!st.isFile() || st.size !== 4194304) continue;
      const info = ps2BiosInfo(fs.readFileSync(f));
      if (info) out.push({ file: n, ...info });
    } catch {}
  }
  return out;
}

// PCSX2's settings file (shared with the container through DATA/streaming/ps2-inis)
const INI = () => path.join(DIR, 'ps2-inis', 'PCSX2.ini');
function readIni(f) {
  const secs = new Map(); let cur = null;
  try {
    for (const line of fs.readFileSync(f, 'utf8').split(/\r?\n/)) {
      const s = /^\[(.+)\]\s*$/.exec(line);
      if (s) { cur = s[1]; if (!secs.has(cur)) secs.set(cur, new Map()); continue; }
      const kv = /^([^=]+?)\s*=\s*(.*)$/.exec(line);
      if (kv && cur) secs.get(cur).set(kv[1].trim(), kv[2]);
    }
  } catch {}
  return secs;
}
function writeIni(f, secs) {
  const txt = [...secs].map(([s, kv]) => `[${s}]\n${[...kv].map(([k, v]) => `${k} = ${v}`).join('\n')}\n`).join('\n');
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, txt);
  try { fs.chownSync(f, 1000, 1000); fs.chownSync(path.dirname(f), 1000, 1000); } catch {}
}
function setIni(changes) {
  const f = INI(), secs = readIni(f);
  for (const [sec, kv] of Object.entries(changes)) {
    if (!secs.has(sec)) secs.set(sec, new Map());
    for (const [k, v] of Object.entries(kv)) secs.get(sec).set(k, v);
  }
  writeIni(f, secs);
}
const chosenBios = () => readIni(INI()).get('Filenames')?.get('BIOS') || '';

// ---- API ----
const r = express.Router();
const json = express.json();
const fail = (res, code, error) => res.status(code).json({ error });

r.get('/', async (req, res) => {
  const out = [];
  for (const id of Object.keys(PLATFORMS)) {
    const c = cfg(id);
    if (!c) { out.push({ id, name: PLATFORMS[id].name, ready: false }); continue; }
    const h = await broker(c, 'GET', '/health', null, 2500).catch(() => null);
    const s = sessions.get(id);
    out.push({ id, name: c.name, ready: h?.status === 200, bios: id === 'ps2' ? chosenBios() : undefined, firmware: id === 'ps3' ? h?.body?.firmware || fs.existsSync(path.join(config.dirs.bios, 'PS3UPDAT.PUP')) : undefined,
      playing: s ? { title: s.title, gameId: s.gameId, by: s.ownerName, mine: s.owner === req.user.id, inIt: s.users.has(req.user.id) } : null });
  }
  res.json(out);
});

r.post('/:p/launch', json, async (req, res) => {
  const c = cfg(req.params.p);
  if (!c) return fail(res, 404, 'This console isn\'t set up for streaming');
  const g = db.prepare('SELECT id, system, title, path FROM games WHERE id = ?').get(Number(req.body?.gameId));
  if (!g || g.system !== c.system) return fail(res, 400, `Pick a ${c.name} game`);
  if (c.id === 'ps2' && !chosenBios()) return fail(res, 400, 'Choose a PS2 BIOS first (Settings → Games → PlayStation 2 streaming)');
  if (c.id === 'ps3' && !fs.existsSync(path.join(config.dirs.bios, 'PS3UPDAT.PUP'))) {
    const h = await broker(c, 'GET', '/health', null, 2500).catch(() => null);
    if (!h?.body?.firmware) return fail(res, 400, 'Add the PS3 system software first: download PS3UPDAT.PUP from playstation.com and put it in the BIOS folder (_JD/bios)');
  }
  let real;
  try { real = fs.realpathSync(g.path); } catch { return fail(res, 404, 'The game file is missing'); }
  // the console containers see JD's games folder at the same path, and (setup.sh "ext") the drives JD links
  // games from (/media, /mnt) read-only under games/_JD/ext
  let target = real;
  const viaHost = real.replace(/^\/host(?=\/(media|mnt)\/)/, '');
  if (!real.startsWith(c.romRoot + '/')) {
    if (c.ext && /^\/(media|mnt)\//.test(viaHost)) target = c.romRoot + '/_JD/ext' + viaHost;
    else return fail(res, 400, `${c.name} can only stream games from JD's games folder or drives under /media and /mnt (this one is in ${path.dirname(real)}) — run streaming/setup.sh again so the consoles can see linked drives`);
  }
  const cur = sessions.get(c.id);
  if (cur && cur.owner !== req.user.id && req.user.role !== 'admin') return fail(res, 409, `${cur.ownerName} is playing ${cur.title} on the ${c.name} right now`);
  if (c.id === 'ps2') { try { syncPs2Bios(chosenBios()); } catch (e) { console.warn('[stream] ps2 BIOS copy:', e.message); } }
  const b = await broker(c, 'POST', '/launch', { rom_path: target }).catch((e) => ({ status: 502, body: { error: e.message } }));
  if (b.status !== 200) return fail(res, 502, `The ${c.name} container refused: ${b.body?.error || b.status}`);
  endSession(c.id);
  const s = { sid: crypto.randomBytes(16).toString('hex'), platform: c.id, owner: req.user.id, ownerName: req.user.name, users: new Set([req.user.id]), slots: new Map([[req.user.id, 1]]), names: new Map([[req.user.id, req.user.name]]),
    gameId: g.id, title: g.title, started: Date.now(), sockets: new Set() };
  sessions.set(c.id, s);
  db.prepare(`INSERT INTO user_games(user_id, game_id, play_count, last_played) VALUES(?,?,1,?)
    ON CONFLICT(user_id, game_id) DO UPDATE SET play_count = play_count + 1, last_played = excluded.last_played`).run(req.user.id, g.id, Date.now());
  console.log(`[stream] ${c.id}: ${req.user.name} started ${g.title}`);
  res.json({ ok: true, platform: c.id });
});

// A fresh one-time link into the stream (each page load asks for one)
r.post('/:p/open', (req, res) => {
  const s = sessions.get(req.params.p);
  if (!s || !s.users.has(req.user.id)) return fail(res, 404, 'No game running for you');
  const slot = s.slots.get(req.user.id) || 0;
  // Selkies' own sharing modes: player 2-4 get their own controller; 0 = watch only
  const hash = slot >= 2 ? `#player${slot}` : slot === 0 ? '#shared' : '';
  res.json({ url: `/stream/${s.platform}/?jdt=${ticketFor(s, req.user.id)}${hash}`, title: s.title, gameId: s.gameId, mine: s.owner === req.user.id, started: s.started, slot,
    players: [...s.users].map((u) => ({ id: u, name: s.names.get(u), slot: s.slots.get(u) || 0 })) });
});

// Invite someone into the game: a JD user gets the next free controller (Player 2-4), or watch-only
r.post('/:p/invite', json, (req, res) => {
  const s = sessions.get(req.params.p);
  if (!s) return fail(res, 404, 'No game running');
  if (s.owner !== req.user.id && req.user.role !== 'admin') return fail(res, 403, 'Only the player who started it can invite');
  const u = db.prepare('SELECT id, name FROM users WHERE id = ?').get(Number(req.body?.userId));
  if (!u) return fail(res, 400, 'Pick someone');
  if (req.body?.remove) { s.users.delete(u.id); s.slots.delete(u.id); for (const p of s.sockets) if (p.uid === u.id) { p.sock.destroy(); p.up.destroy(); } return res.json({ ok: true }); }
  let slot = req.body?.watch ? 0 : null;
  if (slot === null) { const used = new Set(s.slots.values()); slot = [2, 3, 4].find((n) => !used.has(n)); if (!slot) return fail(res, 400, 'All 4 controllers are taken — invite them to watch'); }
  s.users.add(u.id); s.slots.set(u.id, slot); s.names.set(u.id, u.name);
  console.log(`[stream] ${s.platform}: ${req.user.name} invited ${u.name} as ${slot ? 'player ' + slot : 'viewer'}`);
  res.json({ ok: true, slot });
});
// What the signed-in person has been invited to (the app shows a "Join" prompt)
r.get('/invites/mine', (req, res) => {
  res.json([...sessions.values()].filter((s) => s.users.has(req.user.id) && s.owner !== req.user.id).map((s) => ({ platform: s.platform, title: s.title, by: s.ownerName, slot: s.slots.get(req.user.id) || 0 })));
});

r.post('/:p/stop', async (req, res) => {
  const c = cfg(req.params.p), s = sessions.get(req.params.p);
  if (!c || !s) return res.json({ ok: true });
  if (s.owner !== req.user.id && req.user.role !== 'admin') return fail(res, 403, 'Only the player who started it can stop it');
  endSession(c.id);
  await broker(c, 'DELETE', '/launch').catch(() => {});
  console.log(`[stream] ${c.id}: stopped by ${req.user.name}`);
  res.json({ ok: true });
});

r.get('/:p/status', async (req, res) => {
  const c = cfg(req.params.p), s = sessions.get(req.params.p);
  if (!c) return fail(res, 404, 'Not set up');
  if (!(s && s.users.has(req.user.id)) && req.user.role !== 'admin') return fail(res, 403, 'Not in this game');
  const b = await broker(c, 'GET', '/status').catch(() => null);
  res.json({ session: s ? { title: s.title, by: s.ownerName, started: s.started, viewers: s.sockets.size } : null,
    container: b?.body ? { running: b.body.active, game: b.body.rom_name, gaveUp: b.body.relaunch_abandoned } : null });
});

// PCSX2 writes its clock/settings file (.MEC/.NVM) next to the BIOS, and the games folder is read-only in the
// container: so the chosen BIOS is copied into PCSX2's own settings folder (writable, shared through ps2-inis/bios)
function syncPs2Bios(file) {
  const own = path.join(DIR, 'ps2-inis', 'bios');
  fs.mkdirSync(own, { recursive: true });
  for (const f of fs.readdirSync(own)) if (/\.bin$/i.test(f) && f !== file) fs.rmSync(path.join(own, f), { force: true });
  if (!fs.existsSync(path.join(own, file))) fs.copyFileSync(path.join(config.dirs.bios, file), path.join(own, file));
  try { fs.chownSync(own, 1000, 1000); for (const f of fs.readdirSync(own)) fs.chownSync(path.join(own, f), 1000, 1000); } catch {}
  setIni({ UI: { SettingsVersion: '1', SetupWizardIncomplete: 'false', StartFullscreen: 'true', HideMouseCursor: 'true', ConfirmShutdown: 'false' },
    Folders: { Bios: '/config/.config/PCSX2/inis/bios' }, Filenames: { BIOS: file },
    // the stream's 4 virtual controllers (SDL-0..3) are players 1-4; map them like a DualShock 2
    InputSources: { SDL: 'true', SDLControllerEnhancedMode: 'false', Keyboard: 'true' },
    Pad: { MultitapPort1: 'false', MultitapPort2: 'false' }, ...padMap() });
}
// PCSX2 ports: controller port 1 = player 1, port 2 = player 2 (no multitap: some games don't start with one plugged in)
function padMap() {
  const keys = { Up: 'DPadUp', Right: 'DPadRight', Down: 'DPadDown', Left: 'DPadLeft', Triangle: 'FaceNorth', Circle: 'FaceEast', Cross: 'FaceSouth', Square: 'FaceWest',
    Select: 'Back', Start: 'Start', L1: 'LeftShoulder', R1: 'RightShoulder', L2: '+LeftTrigger', R2: '+RightTrigger', L3: 'LeftStick', R3: 'RightStick',
    LUp: '-LeftY', LRight: '+LeftX', LDown: '+LeftY', LLeft: '-LeftX', RUp: '-RightY', RRight: '+RightX', RDown: '+RightY', RLeft: '-RightX', Analog: 'Guide',
    LargeMotor: 'LargeMotor', SmallMotor: 'SmallMotor' };
  const out = {};
  [['Pad1', 0], ['Pad2', 1]].forEach(([pad, n]) => {
    out[pad] = { Type: 'DualShock2', ...Object.fromEntries(Object.entries(keys).map(([k, v]) => [k, `SDL-${n}/${v}`])) };
  });
  return out;
}
// ---- PS2 BIOS picker (admin) ----
r.get('/ps2/bios', auth.requireAdmin, (req, res) => res.json({ chosen: chosenBios(), files: ps2BiosList() }));
r.put('/ps2/bios', auth.requireAdmin, json, async (req, res) => {
  const c = cfg('ps2');
  if (!c) return fail(res, 404, 'PS2 streaming isn\'t set up');
  const pick = ps2BiosList().find((b) => b.file === req.body?.file);
  if (!pick) return fail(res, 400, 'Not a PS2 BIOS in the BIOS folder');
  syncPs2Bios(pick.file);
  if (!sessions.get('ps2')) await broker(c, 'DELETE', '/launch').catch(() => {}); // restart PCSX2's idle screen so it reads the new setting
  console.log(`[stream] ps2: BIOS set to ${pick.file} (${pick.version} ${pick.region})`);
  res.json({ ok: true, ...pick });
});
// Add a PS2 BIOS file you dumped (4 MB, must read as a PS2 BIOS)
r.put('/ps2/bios/upload', auth.requireAdmin, express.raw({ type: () => true, limit: '5mb' }), (req, res) => {
  const name = path.basename(String(req.query.name || '')).replace(/[^\w.\- ()]/g, '_');
  if (!req.body || req.body.length !== 4194304 || !ps2BiosInfo(req.body)) return fail(res, 400, 'That isn\'t a PS2 BIOS (it should be a 4 MB dump from a PS2)');
  if (!/\.bin$/i.test(name)) return fail(res, 400, 'Use the .bin file');
  fs.writeFileSync(path.join(config.dirs.bios, name), req.body);
  res.json({ ok: true, file: name, ...ps2BiosInfo(req.body) });
});

// ---- idle stop: a console nobody is connected to stops after STREAM_IDLE_MIN minutes (default 30),
// so a forgotten game (e.g. PS3, ~7 CPU cores) doesn't keep loading the server. Also catches a game left
// running in a container after JD itself restarted (JD has no session for it then).
const IDLE_MS = Math.max(5, Number(process.env.STREAM_IDLE_MIN) || 30) * 60000;
const orphanSince = {};
setInterval(async () => {
  const now = Date.now();
  for (const s of [...sessions.values()]) {
    if (s.sockets.size) { s.emptySince = 0; continue; }
    if (!s.emptySince) { s.emptySince = now; continue; }
    if (now - s.emptySince < IDLE_MS) continue;
    const c = cfg(s.platform);
    endSession(s.platform);
    if (c) await broker(c, 'DELETE', '/launch').catch(() => {});
    console.log(`[stream] ${s.platform}: stopped ${s.title} (nobody connected for ${Math.round(IDLE_MS / 60000)} min)`);
  }
  for (const id of ['x360', 'ps3']) {
    const c = cfg(id);
    if (!c || sessions.get(id)) { delete orphanSince[id]; continue; }
    const st = await broker(c, 'GET', '/status', null, 3000).then((r) => r.body).catch(() => null);
    if (!st || !st.active) { delete orphanSince[id]; continue; }
    if (!orphanSince[id]) { orphanSince[id] = now; continue; }
    if (now - orphanSince[id] < IDLE_MS) continue;
    await broker(c, 'DELETE', '/launch').catch(() => {});
    delete orphanSince[id];
    console.log(`[stream] ${id}: stopped a game left running with no JD session (${st.rom_name || 'unknown'})`);
  }
}, 60000).unref();

const sessionsInfo = () => [...sessions.values()].map((s) => ({ platform: s.platform, title: s.title, by: s.ownerName, players: [...s.users].map((u) => `${s.names.get(u)}${s.slots.get(u) ? ' (P' + s.slots.get(u) + ')' : ' (watching)'}`), mins: Math.round((Date.now() - s.started) / 60000), connections: s.sockets.size }));
module.exports = { router: r, proxy, upgrade, platformFor, ps2BiosInfo, ps2BiosList, syncPs2Bios, sessionsInfo };
