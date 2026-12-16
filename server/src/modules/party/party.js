// Online lobbies.
// Each user has permanent lobbies (/lobby/<slug>) they host as Player 1. Friends join with the link
// (+ password if set). Everyone sees the host's screen in the lobby. When a game starts, every player
// runs the same ROM and only button presses travel through the hub (lockstep sync in the player page).
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const express = require('express');
const { WebSocketServer } = require('ws');
const config = require('../../core/config');
const lan = require('./lan');
const discord = require('./discord');
const srv = require('./srv');
const { db } = require('../../core/db');
const auth = require('../../core/auth');
const arcade = require('../arcade/routes');
const { BY_ID, SYSTEMS } = require('../arcade/systems');

const r = express.Router();
const json = express.json();
const SECRET = fs.readFileSync(path.join(config.DATA, 'secret'), 'utf8').trim();

// ---------- lobbies (stored) ----------
(() => { const have = new Set(db.prepare('PRAGMA table_info(lobbies)').all().map((c) => c.name)); if (!have.has('discord')) db.exec('ALTER TABLE lobbies ADD COLUMN discord TEXT'); })();
const okDiscord = (u) => { try { const x = new URL(String(u)); return x.protocol === 'https:' && /(^|\.)(discord\.gg|discord\.com|discordapp\.com)$/i.test(x.hostname) ? x.href : null; } catch { return null; } };
function ensureDefaultLobby(user) {
  const has = db.prepare('SELECT id FROM lobbies WHERE owner_id = ?').get(user.id);
  if (has) return;
  let slug = user.username.toLowerCase(), n = 2;
  while (db.prepare('SELECT 1 FROM lobbies WHERE slug = ?').get(slug)) slug = `${user.username.toLowerCase()}-${n++}`;
  db.prepare('INSERT INTO lobbies(slug, owner_id, name, max_players, created_at) VALUES(?,?,?,?,?)').run(slug, user.id, `${user.name}'s Arcade`, 4, Date.now());
}
const lobbyBySlug = (slug) => db.prepare('SELECT l.*, u.name AS owner_name FROM lobbies l JOIN users u ON u.id = l.owner_id WHERE l.slug = ?').get(String(slug || ''));
const publicLobby = (l) => ({ id: l.id, slug: l.slug, name: l.name, hasPassword: !!l.pass, maxPlayers: l.max_players, discord: l.discord || '', url: `/lobby/${l.slug}`, live: rooms.has(l.id) ? rooms.get(l.id).members.size : 0 });

// The server's internet address (learned the first time someone opens JD through it), so invite links
// copied at home (10.0.0.x) still work for friends outside.
const PRIVATE = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[|[^.]+$)/i;
function shareBase(req) {
  const { getSetting, setSetting } = require('../../core/db');
  const here = discord.baseOf(req), host = here.replace(/^https?:\/\//, '');
  if (here && !PRIVATE.test(host) && getSetting('publicUrl', '') !== here) setSetting('publicUrl', here);
  return getSetting('publicUrl', '') || here;
}
r.get('/lobbies', (req, res) => {
  ensureDefaultLobby(req.user);
  const base = shareBase(req);
  res.json(db.prepare('SELECT * FROM lobbies WHERE owner_id = ? ORDER BY id').all(req.user.id).map((l) => ({ ...publicLobby(l), share: base + `/lobby/${l.slug}` })));
});
r.post('/lobbies', json, (req, res) => {
  const b = req.body || {};
  const slug = String(b.slug || '').trim().toLowerCase();
  if (!auth.SLUG.test(slug)) return res.status(400).json({ error: 'Link name: 2–31 letters, numbers or dashes' });
  if (db.prepare('SELECT 1 FROM lobbies WHERE slug = ?').get(slug)) return res.status(400).json({ error: 'That link name is taken' });
  db.prepare('INSERT INTO lobbies(slug, owner_id, name, pass, max_players, created_at) VALUES(?,?,?,?,?,?)')
    .run(slug, req.user.id, String(b.name || slug).slice(0, 50), b.password ? auth.hashPass(b.password) : null, clampMax(b.maxPlayers), Date.now());
  res.json(publicLobby(lobbyBySlug(slug)));
});
r.put('/lobbies/:id', json, (req, res) => {
  const l = db.prepare('SELECT * FROM lobbies WHERE id = ? AND owner_id = ?').get(Number(req.params.id), req.user.id);
  if (!l) return res.status(404).json({ error: 'Not your lobby' });
  const b = req.body || {};
  if (b.name) db.prepare('UPDATE lobbies SET name = ? WHERE id = ?').run(String(b.name).slice(0, 50), l.id);
  if (b.maxPlayers) db.prepare('UPDATE lobbies SET max_players = ? WHERE id = ?').run(clampMax(b.maxPlayers), l.id);
  if (b.password !== undefined) db.prepare('UPDATE lobbies SET pass = ? WHERE id = ?').run(b.password ? auth.hashPass(b.password) : null, l.id);
  if (b.discord !== undefined) {
    if (b.discord && !okDiscord(b.discord)) return res.status(400).json({ error: 'Paste a Discord invite link, like https://discord.gg/abc123' });
    db.prepare('UPDATE lobbies SET discord = ? WHERE id = ?').run(b.discord ? okDiscord(b.discord) : null, l.id);
  }
  if (b.slug && b.slug !== l.slug) {
    const slug = String(b.slug).toLowerCase();
    if (!auth.SLUG.test(slug) || db.prepare('SELECT 1 FROM lobbies WHERE slug = ?').get(slug)) return res.status(400).json({ error: 'That link name is taken or not allowed' });
    db.prepare('UPDATE lobbies SET slug = ? WHERE id = ?').run(slug, l.id);
  }
  res.json(publicLobby(db.prepare('SELECT * FROM lobbies WHERE id = ?').get(l.id)));
});
r.delete('/lobbies/:id', (req, res) => {
  db.prepare('DELETE FROM lobbies WHERE id = ? AND owner_id = ?').run(Number(req.params.id), req.user.id);
  res.json({ ok: true });
});
const clampMax = (n) => Math.max(2, Math.min(4, Number(n) || 4));

// ---------- guest access (no account needed) ----------
const makeToken = (o) => { const v = Buffer.from(JSON.stringify({ ...o, exp: Date.now() + 12 * 3600e3 })).toString('base64url'); return `${v}.${crypto.createHmac('sha256', SECRET).update(v).digest('base64url')}`; };
function readToken(t) {
  const [v, s] = String(t || '').split('.');
  if (!v || !s) return null;
  const want = crypto.createHmac('sha256', SECRET).update(v).digest('base64url');
  if (want.length !== s.length || !crypto.timingSafeEqual(Buffer.from(want), Buffer.from(s))) return null;
  const o = JSON.parse(Buffer.from(v, 'base64url').toString());
  return o.exp > Date.now() ? o : null;
}

r.get('/guest/:slug/info', (req, res) => {
  const l = lobbyBySlug(req.params.slug);
  if (!l) return res.status(404).json({ error: 'No lobby at this link' });
  const me = req.user;
  res.json({ name: l.name, owner: l.owner_name, hasPassword: !!l.pass, maxPlayers: l.max_players, isOwner: !!me && me.id === l.owner_id, lobbyId: me && me.id === l.owner_id ? l.id : undefined, user: me ? { name: me.name, id: me.id } : null, discord: l.discord || '', hostOnline: !!rooms.get(l.id)?.host });
});

const joinFails = new Map();
r.post('/guest/:slug/join', json, (req, res) => {
  const l = lobbyBySlug(req.params.slug);
  if (!l) return res.status(404).json({ error: 'No lobby at this link' });
  const b = req.body || {};
  const me = req.user;
  const isOwner = !!me && me.id === l.owner_id;
  const f = joinFails.get(req.ip) || { n: 0, t: 0 };
  if (f.n >= 10 && Date.now() - f.t < 10 * 60e3) return res.status(429).json({ error: 'Too many tries. Wait 10 minutes.' });
  if (!isOwner && !me && l.pass && !auth.checkPass(b.password || '', l.pass)) {
    joinFails.set(req.ip, { n: f.n + 1, t: Date.now() });
    return setTimeout(() => res.status(401).json({ error: 'Wrong lobby password' }), 400);
  }
  if (!isOwner && !b.agree) return res.status(400).json({ error: 'Please confirm you own the games you play or have permission' });
  const name = String((me && me.name) || b.name || '').trim().slice(0, 24);
  if (!name) return res.status(400).json({ error: 'Enter a name' });
  res.json({ token: makeToken({ l: l.id, n: name, h: isOwner ? 1 : 0, u: me ? me.id : null, g: crypto.randomBytes(6).toString('hex') }) });
});

// Members can browse the host's library inside the lobby, see art and download the selected ROM
function member(req, res) {
  const t = readToken(req.query.t || req.headers['x-jd-lobby']);
  const l = lobbyBySlug(req.params.slug);
  if (!t || !l || t.l !== l.id) { res.status(401).json({ error: 'Join the lobby first' }); return null; }
  return { t, l };
}
r.get('/guest/:slug/systems', (req, res) => {
  if (!member(req, res)) return;
  const counts = Object.fromEntries(db.prepare('SELECT system, COUNT(*) n FROM games WHERE dup_of IS NULL AND COALESCE(offline, 0) = 0 GROUP BY system').all().map((x) => [x.system, x.n]));
  res.json(SYSTEMS.filter((s) => s.mode === 'browser' && counts[s.id]).map((s) => ({ id: s.id, name: s.name, color: s.color, year: s.year, games: counts[s.id] })));
});
r.get('/guest/:slug/games', (req, res) => {
  if (!member(req, res)) return;
  const { system, q, players } = req.query;
  const where = ['dup_of IS NULL', 'COALESCE(offline, 0) = 0'], args = [];
  if (system) { where.push('system = ?'); args.push(system); }
  if (players) { const p = Number(players); where.push(p >= 4 ? 'players >= 4' : 'players = ?'); if (p < 4) args.push(p); }
  if (q) for (const w of String(q).toLowerCase().split(/\s+/).filter(Boolean)) { where.push('lower(title) LIKE ?'); args.push(`%${w}%`); }
  const rows = db.prepare(`SELECT * FROM games WHERE ${where.join(' AND ')} ORDER BY sort_title LIMIT 3000`).all(...args)
    .filter((g) => BY_ID[g.system]?.mode === 'browser');
  res.json(rows.map((g) => arcade.publicGame(g, null)));
});
r.get('/guest/:slug/sysphoto/:id', async (req, res) => {
  if (!member(req, res)) return;
  const f = await require('../arcade/consoleart').get(req.params.id).catch(() => null);
  if (!f) return res.status(404).end();
  res.setHeader('Cache-Control', 'max-age=604800');
  res.sendFile(f);
});
r.get('/guest/:slug/art/:id', (req, res) => {
  if (!member(req, res)) return;
  const g = arcade.getGame(req.params.id);
  if (!g) return res.status(404).end();
  arcade.sendArt(g, ['snap', 'title'].includes(req.query.kind) ? req.query.kind : 'box', res);
});
r.get('/guest/:slug/rom', (req, res, next) => {
  const m = member(req, res);
  if (!m) return;
  const room = rooms.get(m.l.id);
  if (!room || !room.game) return res.status(404).json({ error: 'No game selected' });
  if (!m.t.h && !room.shareRoms) return res.status(403).json({ error: 'The host isn’t sharing games in this lobby' });
  arcade.sendRom(arcade.getGame(room.game.id), res).catch(next);
});

// ---- the server's own game page (only from this machine, with the session's secret) ----
const srvSession = (req, res) => {
  const local = /^(127\.|::1|::ffff:127\.)/.test(String(req.socket.remoteAddress || '')) && !req.headers['x-forwarded-for'];
  const s = local && srv.byToken(req.params.tok);
  if (!s) { res.status(401).end(); return null; }
  return s;
};
const BIOS_SYSTEMS = ['atari5200', 'fds', 'lynx', 'segaCD', '3do', 'pcfx', 'psx', 'segaSaturn'];
r.get('/srv/:tok/cfg', (req, res) => {
  const s = srvSession(req, res); if (!s) return;
  const g = s.game, sys = BY_ID[g.system] || {};
  const hasBios = BIOS_SYSTEMS.includes(g.system) && (sys.bios || []).some((b) => fs.existsSync(path.join(config.dirs.bios, b.file)));
  res.json({ id: g.id, core: g.core, romName: g.romName, romUrl: `/api/party/srv/${req.params.tok}/rom/${encodeURIComponent(g.romName)}`, biosUrl: hasBios ? `/api/party/srv/${req.params.tok}/bios` : '', cheats: s.cheats });
});
r.get(['/srv/:tok/rom', '/srv/:tok/rom/:name'], (req, res, next) => {
  const s = srvSession(req, res); if (!s) return;
  arcade.sendRom(arcade.getGame(s.game.id), res).catch(next);
});
r.get('/srv/:tok/bios', (req, res) => {
  const s = srvSession(req, res); if (!s) return;
  for (const b of (BY_ID[s.game.system] || {}).bios || []) { const f = path.join(config.dirs.bios, b.file); if (fs.existsSync(f)) return res.sendFile(f); }
  res.status(404).end();
});

// ---- Discord channel announcements (admin) ----
r.get('/discord', auth.requireAdmin, (req, res) => { const c = discord.cfg(); res.json({ ...c, webhook: c.webhook ? '…' + c.webhook.slice(-6) : '', has: !!c.webhook }); });
r.put('/discord', auth.requireAdmin, json, async (req, res) => {
  const b = req.body || {}, c = discord.cfg();
  if (b.webhook !== undefined) { if (b.webhook && !discord.okHook(b.webhook)) return res.status(400).json({ error: 'Paste the webhook URL from Discord (Server Settings → Integrations → Webhooks → Copy Webhook URL)' }); c.webhook = b.webhook; }
  for (const k of ['lobbies', 'games', 'lan', 'watch']) if (typeof b[k] === 'boolean') c[k] = b[k];
  require('../../core/db').setSetting('discord', c);
  if (b.test && c.webhook) await discord.announce('test', Date.now(), { title: 'JD Media Server is connected', text: 'Lobbies, games, LAN parties and watch parties will be posted here.', url: discord.baseOf(req) });
  res.json({ ok: true });
});

// ---- LAN party (PS2 / PS3 / Xbox / 360 / GameCube / Wii / Dreamcast, played in the emulator on each PC) ----
r.get('/guest/:slug/lan-systems', (req, res) => {
  if (!member(req, res)) return;
  const counts = Object.fromEntries(db.prepare('SELECT system, COUNT(*) n FROM games WHERE dup_of IS NULL AND COALESCE(offline, 0) = 0 GROUP BY system').all().map((x) => [x.system, x.n]));
  res.json(SYSTEMS.filter((s) => s.mode === 'native' && counts[s.id]).map((s) => ({ id: s.id, name: s.name, color: s.color, emulator: s.native, games: counts[s.id] })));
});
r.get('/guest/:slug/lan-games', (req, res) => {
  if (!member(req, res)) return;
  const sys = SYSTEMS.find((s) => s.id === req.query.system && s.mode === 'native');
  if (!sys) return res.json([]);
  const q = `%${String(req.query.q || '').toLowerCase()}%`;
  res.json(db.prepare('SELECT id, title, system, year, players, size FROM games WHERE system = ? AND dup_of IS NULL AND COALESCE(offline, 0) = 0 AND lower(title) LIKE ? ORDER BY sort_title LIMIT 2000').all(sys.id, q));
});
r.get('/guest/:slug/lan-info', (req, res) => {
  const m = member(req, res);
  if (!m) return;
  const room = rooms.get(m.l.id);
  if (!room?.lan) return res.json({ lan: null });
  lan.allow(m.l.id, req.ip);
  res.json({ lan: lanState(room), you: String(req.ip || '').replace(/^::ffff:/, ''), hostAddr: process.env.JD_PUBLIC_HOST || '', homeAddr: process.env.JD_HOST_IP || '' });
});
r.get('/guest/:slug/lan-rom', (req, res, next) => {
  const m = member(req, res);
  if (!m) return;
  const room = rooms.get(m.l.id);
  if (!room?.lan) return res.status(404).json({ error: 'No LAN party game picked' });
  if (!m.t.h && !room.shareRoms) return res.status(403).json({ error: 'The host isn’t sharing games in this lobby' });
  const g = arcade.getGame(room.lan.id);
  res.setHeader('Content-Disposition', `attachment; filename="${(g.kind === 'file' ? g.file_name : g.title + '.zip').replace(/"/g, '')}"`);
  arcade.sendRom(g, res).catch(next);
});

r.get('/guest/:slug/bios/:system', (req, res) => {
  if (!member(req, res)) return;
  const s = BY_ID[req.params.system];
  for (const b of (s && s.bios) || []) {
    const f = path.join(config.dirs.bios, b.file);
    if (fs.existsSync(f)) return res.sendFile(f);
  }
  res.status(404).end();
});

// ICE servers for voice chat (and streamed play later). At home no server is needed; over the
// internet STUN finds a direct path, and an optional TURN server (TURN_URL + TURN_SECRET) relays when nothing else works.
r.get('/ice', (req, res) => {
  const ice = [];
  const internet = require('../../core/db').getSetting('allowInternet', config.allowInternetDefault);
  if (config.turn.stun) ice.push({ urls: config.turn.stun.split(',') });
  else if (internet) ice.push({ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] });
  if (config.turn.url && config.turn.secret) {
    const username = `${Math.floor(Date.now() / 1000) + 12 * 3600}:jd`;
    ice.push({ urls: config.turn.url.split(','), username, credential: require('crypto').createHmac('sha1', config.turn.secret).update(username).digest('base64') });
  }
  res.json({ iceServers: ice });
});

// ---------- live rooms (WebSocket) ----------
const rooms = new Map(); // lobbyId -> room

function roomOf(l) {
  if (!rooms.has(l.id)) rooms.set(l.id, { lobbyId: l.id, members: new Map(), host: null, view: null, game: null, shareRoms: true, playing: false, chat: [], max: l.max_players, autoCoin: true, playMode: 'auto', srv: null, srvInfo: null, mode: null });
  return rooms.get(l.id);
}
const send = (ws, o) => { if (ws.readyState === 1) ws.send(typeof o === 'string' ? o : JSON.stringify(o)); };
const membersList = (room) => [...room.members.values()].map((m) => ({ id: m.id, name: m.name, slot: m.slot, host: m.host, romReady: m.romReady, inGame: m.inGame, rtt: m.rtt || 0, voice: m.voice || null, wantsTurn: m.wantsTurn !== false, queue: m.slot < 0 && m.wantsTurn !== false ? queuePos(room, m) : null, device: m.caps ? m.caps.label : '' }));
// Waiting line for a turn: who has waited longest goes first
function queueList(room) { return [...room.members.values()].filter((x) => x.slot < 0 && x.wantsTurn !== false).sort((a, b) => (a.playedAt || 0) - (b.playedAt || 0) || a.joinedAt - b.joinedAt); }
const queuePos = (room, m) => queueList(room).indexOf(m) + 1;
// Next turn: players get up, the next people in line sit down. keep = a seat that stays (winner stays).
function rotate(room, keep = -1) {
  const seated = [...room.members.values()].filter((x) => x.slot >= 0).sort((a, b) => a.slot - b.slot);
  const line = queueList(room);
  if (!line.length) return false;
  const stay = seated.filter((x) => x.slot === keep);
  const leaving = seated.filter((x) => x.slot !== keep);
  const now = Date.now();
  for (const x of leaving) { x.playedAt = now; x.slot = -1; }
  const pool = [...line, ...leaving];
  const free = [...Array(room.max).keys()].filter((n) => !stay.some((x) => x.slot === n));
  const names = [];
  for (const n of free) { const x = pool.shift(); if (!x) break; x.slot = n; names.push(`${x.name} (P${n + 1})`); }
  for (const x of stay) names.unshift(`${x.name} (P${x.slot + 1}, stays)`);
  sysChat(room, `Next turn: ${names.join(' vs ')}`);
  return true;
}
function broadcast(room, o, except) {
  const s = JSON.stringify(o);
  for (const m of room.members.values()) if (m !== except) send(m.ws, s);
}
// ---- game votes: anyone suggests/votes; the host starts the winner ----
function voteList(room) {
  return [...(room.votes || new Map()).values()].map((v) => ({ id: v.game.id, title: v.game.title, system: v.game.system, systemName: BY_ID[v.game.system]?.name || '', art: v.game.art || null, voters: [...v.voters].map((id) => ({ id, name: room.members.get(id)?.name || '' })).filter((x) => x.name) }))
    .filter((v) => v.voters.length).sort((a, b) => b.voters.length - a.voters.length);
}
function snapshot(room) {
  const l = db.prepare('SELECT * FROM lobbies WHERE id = ?').get(room.lobbyId);
  return { name: l?.name, slug: l?.slug, members: membersList(room), view: room.view, game: room.game, shareRoms: room.shareRoms, playing: room.playing, chat: room.chat.slice(-40), max: room.max, autoCoin: room.autoCoin, lan: lanState(room), turns: !!room.turns, playMode: room.playMode, votes: voteList(room), mode: decide(room), streaming: !!room.srv, srvInfo: room.srvInfo, srvAvailable: srv.available() };
}
function freeSlot(room) {
  const used = new Set([...room.members.values()].map((m) => m.slot));
  for (let s = 0; s < room.max; s++) if (!used.has(s)) return s;
  return -1; // watching
}

function attach(server) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 * 1024 });
  server.on('upgrade', (req, sock, head) => {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/ws/watch') return require('../media/together').upgrade(req, sock, head);
    if (url.pathname === '/ws/srvhost') return srv.upgrade(req, sock, head);
    if (url.pathname.startsWith('/stream/')) return require('../streamer').upgrade(req, sock, head);
    if (url.pathname !== '/ws/party') return sock.destroy();
    const t = readToken(url.searchParams.get('t'));
    const l = t && db.prepare('SELECT * FROM lobbies WHERE id = ?').get(t.l);
    if (!l) { sock.write('HTTP/1.1 401 Unauthorized\r\n\r\n'); return sock.destroy(); }
    wss.handleUpgrade(req, sock, head, (ws) => onConnect(ws, t, l, req));
  });
  // keep connections alive through proxies
  setInterval(() => { for (const room of rooms.values()) for (const m of room.members.values()) { if (m.ws.readyState === 1) m.ws.ping(); } }, 20000);
}

// the player's real address (behind Apache the proxy passes it on)
function clientIp(req) {
  const direct = String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');
  const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return fwd && config.trustProxy && /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|::1)/.test(direct) ? fwd : direct;
}
const lanState = (room) => (room.lan ? { ...room.lan, relay: lan.info(room.lobbyId) } : null);
function onConnect(ws, t, l, req) {
  const room = roomOf(l);
  const hadHost = !!room.host;
  room.base = room.base || discord.baseOf(req);
  room.max = l.max_players;
  const id = t.g;
  const old = room.members.get(id);
  if (old) { try { old.ws.close(4000, 'Opened in another window'); } catch {} }
  const m = { id, ip: clientIp(req), voice: null, joinedAt: old ? old.joinedAt : Date.now(), playedAt: old ? old.playedAt : 0, wantsTurn: old ? old.wantsTurn : true, name: t.n, host: !!t.h, ws, slot: old ? old.slot : freeSlot(room), romReady: old ? old.romReady : false, inGame: false };
  room.members.set(id, m);
  if (m.host) room.host = m;
  if (room.lan) lan.allow(room.lobbyId, m.ip);
  if (m.host && !hadHost && !old) discord.announce('lobbies', l.id, { title: `${m.name} is in the lobby`, text: `${l.name} — come play!`, url: room.base && `${room.base}/lobby/${l.slug}` });
  send(ws, { type: 'welcome', you: { id, name: m.name, host: m.host, slot: m.slot }, room: snapshot(room) });
  broadcast(room, { type: 'members', members: membersList(room) }, m);
  sysChat(room, `${m.name} joined${m.slot >= 0 ? ` as Player ${m.slot + 1}` : ' to watch'}`);

  ws.on('message', (data, isBinary) => {
    if (isBinary) return;
    let msg;
    try { msg = JSON.parse(data.toString()); } catch { return; }
    handle(room, m, msg);
  });
  ws.on('close', () => {
    if (room.members.get(id) !== m) return;
    room.members.delete(id);
    if (room.host === m) {
      room.host = null;
      if (room.playing) { room.playing = false; stopSrv(room); broadcast(room, { type: 'end', reason: 'The host left' }); }
    }
    broadcast(room, { type: 'members', members: membersList(room) });
    sysChat(room, `${m.name} left`);
    if (!room.members.size) { lan.close(room.lobbyId); stopSrv(room); rooms.delete(room.lobbyId); }
    else sendMode(room);
  });
}

function sysChat(room, text) {
  const c = { from: null, text, at: Date.now() };
  room.chat.push(c); if (room.chat.length > 80) room.chat.shift();
  broadcast(room, { type: 'chat', chat: c });
}

function handle(room, m, msg) {
  const hostOnly = () => m.host;
  switch (msg.type) {
    case 'chat': {
      const text = String(msg.text || '').trim().slice(0, 300);
      if (!text) return;
      const c = { from: m.name, slot: m.slot, text, at: Date.now() };
      room.chat.push(c); if (room.chat.length > 80) room.chat.shift();
      return broadcast(room, { type: 'chat', chat: c });
    }
    case 'view': // host's browsing, mirrored to everyone
      if (!hostOnly()) return;
      room.view = msg.view;
      return broadcast(room, { type: 'view', view: msg.view }, m);
    case 'select': {
      if (!hostOnly() || room.playing) return;
      const g = msg.gameId ? arcade.getGame(msg.gameId) : null;
      if (g && BY_ID[g.system]?.mode !== 'browser') return send(m.ws, { type: 'error', error: 'That system can’t play online in the browser yet' });
      if (g && g.kind === 'file' && !require('fs').existsSync(g.path)) return send(m.ws, { type: 'error', error: `Can’t reach this game’s file — the drive or share it’s on isn’t connected (${require('path').dirname(g.path)})` });
      room.game = g ? arcade.publicGame(g, null) : null;
      if (room.game) room.game.core = BY_ID[g.system].core, room.game.color = BY_ID[g.system].color, room.game.systemName = BY_ID[g.system].name, room.game.romName = g.kind === 'file' ? g.file_name : `${g.title}.zip`, room.game.threads = !!BY_ID[g.system].threads;
      for (const x of room.members.values()) x.romReady = false;
      broadcast(room, { type: 'game', game: room.game, members: membersList(room) });
      sendMode(room);
      return;
    }
    case 'share':
      if (!hostOnly()) return;
      room.shareRoms = !!msg.on;
      return broadcast(room, { type: 'share', on: room.shareRoms });
    case 'autocoin':
      if (!hostOnly()) return;
      room.autoCoin = !!msg.on;
      return broadcast(room, { type: 'autocoin', on: room.autoCoin });
    case 'rom-ready':
      m.romReady = room.game && msg.gameId === room.game.id;
      return broadcast(room, { type: 'members', members: membersList(room) });
    // Seats: anyone picks a free player number (P1 included); taking someone's seat asks them first.
    // The host can move anyone. Seats are locked while a game is running.
    case 'slot': {
      const target = room.members.get(msg.id || m.id);
      const slot = Number(msg.slot);
      if (!target || room.playing || !Number.isInteger(slot) || slot < -1 || slot >= room.max) return;
      if (target !== m && !hostOnly()) return;
      const holder = slot >= 0 ? [...room.members.values()].find((x) => x !== target && x.slot === slot) : null;
      if (holder && !hostOnly()) return send(holder.ws, { type: 'swapask', from: m.id, name: m.name, slot, yours: m.slot });
      if (holder) holder.slot = target.slot;
      target.slot = slot;
      return broadcast(room, { type: 'members', members: membersList(room) });
    }
    case 'swapok': {
      const asker = room.members.get(msg.id);
      if (!asker || room.playing) return;
      const mine = m.slot;
      m.slot = asker.slot; asker.slot = mine;
      sysChat(room, `${asker.name} and ${m.name} swapped seats`);
      return broadcast(room, { type: 'members', members: membersList(room) });
    }
    case 'swapno': { const asker = room.members.get(msg.id); if (asker) send(asker.ws, { type: 'error', error: `${m.name} wants to keep their seat` }); return; }
    case 'kick': {
      if (!hostOnly()) return;
      const target = room.members.get(msg.id);
      if (target && !target.host) { send(target.ws, { type: 'kicked' }); target.ws.close(); }
      return;
    }
    case 'caps':
      m.caps = devCaps(msg.caps || {});
      m.tier = m.caps.strong && isLanIp(m.ip) ? 0 : 1;
      broadcast(room, { type: 'members', members: membersList(room) });
      return sendMode(room);
    case 'playmode':
      if (!hostOnly()) return;
      room.playMode = ['auto', 'local', 'server'].includes(msg.mode) ? msg.mode : 'auto';
      return sendMode(room);
    case 'si': // a button press for the server game
      if (room.srv && m.slot >= 0 && Number.isInteger(msg.i) && msg.i >= 0 && msg.i < 30) srv.input(room.srv, m.slot, msg.i, Math.max(-32767, Math.min(32767, Number(msg.v) || 0)));
      return;
    case 'srv-watch':
      m.watching = !!msg.on; m.needKey = true;
      if (msg.on && room.srv) srv.keyframe(room.srv, m.tier || 0);
      return srvTiers(room);
    case 'srv-stat': // a viewer's own numbers: frames shown, frames dropped, picture size
      // a player hearing sound but seeing nothing: say why in the server log, and try the other video format once
      if (room.srv && !(msg.shownAll > 0)) {
        m.blind = (m.blind || 0) + 1;
        if (m.blind === 3 || m.blind === 15) console.log(`[server game] ${m.name} sees no picture: ${msg.got || 0} video packets in, ${msg.shownAll || 0} shown, decoder ${msg.dec}${msg.info ? '' : ' (no stream info yet)'} ${msg.codec || ''}${msg.err ? ' — ' + msg.err : ''} · ${msg.ua || ''}`);
        if (m.blind === 4 && !room.srvTriedVp8 && String(msg.codec).startsWith('avc')) { room.srvTriedVp8 = true; console.log('[server game] switching the stream to VP8 video'); srv.codec(room.srv, 'vp8'); }
      } else m.blind = 0;
      m.vstat = { fps: Math.max(0, Math.min(240, Number(msg.fps) || 0)), drop: Math.max(0, Number(msg.drop) || 0), tier: msg.tier === 1 ? 1 : 0, q: Math.max(0, Number(msg.q) || 0), rtt: m.rtt || null };
      return;
    case 'srv-key': // a viewer needs a full picture (just joined, or fell behind)
      if (room.srv) { m.needKey = true; if (msg.tier === 0 || msg.tier === 1) m.tier = msg.tier; srv.keyframe(room.srv, m.tier); }
      return srvTiers(room);
    case 'srv-cheats':
      if (hostOnly() && room.srv) srv.setCheats(room.srv, Array.isArray(msg.list) ? msg.list.map(String).slice(0, 200) : []);
      return;
    case 'vote': {
      room.votes = room.votes || new Map();
      const id = Number(msg.gameId);
      if (msg.clear && hostOnly()) { room.votes.clear(); return broadcast(room, { type: 'votes', votes: [] }); }
      let v = room.votes.get(id);
      if (!v) {
        const g = arcade.getGame(id);
        if (!g || g.dup_of || g.offline || BY_ID[g.system]?.mode !== 'browser') return send(m.ws, { type: 'error', error: 'That game can’t be voted for' });
        v = { game: arcade.publicGame(g, null), voters: new Set() }; room.votes.set(id, v);
      }
      if (msg.on === false || (msg.on === undefined && v.voters.has(m.id))) v.voters.delete(m.id); else {
        for (const o of room.votes.values()) o.voters.delete(m.id);   // one vote each: moving your vote
        v.voters.add(m.id);
        sysChat(room, `${m.name} voted for ${v.game.title}`);
      }
      if (!v.voters.size) room.votes.delete(id);
      return broadcast(room, { type: 'votes', votes: voteList(room) });
    }
    case 'start': {
      if (!hostOnly() || !room.game) return;
      if (room.playing) return;
      const gf = arcade.getGame(room.game.id);
      if (gf && gf.kind === 'file' && !require('fs').existsSync(gf.path)) return send(m.ws, { type: 'error', error: `Can’t start: this game’s file isn’t reachable — the drive or share it’s on isn’t connected (${require('path').dirname(gf.path)})` });
    }
      if (room.votes?.size) { room.votes.clear(); broadcast(room, { type: 'votes', votes: [] }); }
      room.mode = decide(room);
      if (msg.force === 'server' && srv.available()) room.mode = { now: 'server', setting: room.playMode, why: 'Couldn’t sync everyone’s devices — the server runs the game instead, so everyone sees the same screen' };
      if (room.mode.now === 'server') return startSrv(room, m, msg);
      room.playing = true;
      for (const x of room.members.values()) x.inGame = false;
      { const l = db.prepare('SELECT * FROM lobbies WHERE id = ?').get(room.lobbyId); discord.announce('games', `${room.lobbyId}:${room.game.id}`, { title: `${m.name} started ${room.game.title}`, text: `${room.game.systemName || ''} · online in ${l?.name || 'the lobby'}`, url: room.base && l && `${room.base}/lobby/${l.slug}`, color: parseInt(String(room.game.color || '#5865F2').slice(1), 16) }); }
      return broadcast(room, { type: 'start', mode: 'local', why: room.mode.why, game: room.game, members: membersList(room), autoCoin: room.autoCoin, delay: Number(msg.delay) || 0 });
    case 'turn-pref':
      m.wantsTurn = msg.play !== false;
      return broadcast(room, { type: 'members', members: membersList(room) });
    case 'rotate':
      if (!hostOnly() || room.playing) return;
      if (!rotate(room, Number.isInteger(msg.keep) ? msg.keep : -1)) return send(m.ws, { type: 'error', error: 'Nobody is waiting for a turn' });
      return broadcast(room, { type: 'members', members: membersList(room) });
    case 'turns':
      if (!hostOnly()) return;
      room.turns = !!msg.on;
      return broadcast(room, { type: 'turns', on: room.turns });
    case 'voice':
      m.voice = ['jd', 'discord'].includes(msg.mode) ? msg.mode : null;
      return broadcast(room, { type: 'members', members: membersList(room) });
    case 'lan-select': {
      if (!hostOnly()) return;
      if (!msg.gameId) { room.lan = null; lan.close(room.lobbyId); return broadcast(room, { type: 'lan', lan: null }); }
      const g = arcade.getGame(msg.gameId);
      const s = g && BY_ID[g.system];
      if (!s || s.mode !== 'native') return send(m.ws, { type: 'error', error: 'Pick a PS2, PS3, Xbox, Xbox 360, GameCube, Wii or Dreamcast game for a LAN party' });
      try { lan.open(room.lobbyId); } catch (e) { return send(m.ws, { type: 'error', error: e.message }); }
      for (const x of room.members.values()) lan.allow(room.lobbyId, x.ip);
      room.lan = { id: g.id, title: g.title, system: s.id, systemName: s.name, emulator: s.native, color: s.color, size: g.size, code: '' };
      const l = db.prepare('SELECT * FROM lobbies WHERE id = ?').get(room.lobbyId);
      discord.announce('lan', `${room.lobbyId}:${g.id}`, { title: `LAN party: ${g.title}`, text: `${s.name} · hosted by ${m.name}. Open the lobby for the connection details.`, url: room.base && l && `${room.base}/lobby/${l.slug}`, color: parseInt(s.color.slice(1), 16) });
      return broadcast(room, { type: 'lan', lan: lanState(room) });
    }
    case 'lan-code':
      if (!hostOnly() || !room.lan) return;
      room.lan.code = String(msg.code || '').trim().slice(0, 80);
      return broadcast(room, { type: 'lan', lan: lanState(room) });
    case 'end':
      if (!hostOnly()) return;
      room.playing = false;
      stopSrv(room);
      broadcast(room, { type: 'end', reason: 'The host ended the game' });
      if (room.turns && rotate(room, Number.isInteger(msg.keep) ? msg.keep : -1)) broadcast(room, { type: 'members', members: membersList(room) });
      return;
    case 'g': // in-game sync traffic: relayed as-is, tagged with the sender's slot
      msg.from = m.slot; msg.fid = m.id;
      if (msg.k === 'ingame') { m.inGame = true; broadcast(room, { type: 'members', members: membersList(room) }); }
      if (msg.to) { const tgt = msg.to === 'host' ? room.host : room.members.get(msg.to); if (tgt) send(tgt.ws, msg); return; }
      return broadcast(room, msg, m);
    case 'ping':
      return send(m.ws, { type: 'pong', t: msg.t });
    case 'rtt':
      m.rtt = Math.max(0, Math.min(2000, Number(msg.ms) || 0));
      return;
  }
}


// ---------- where the game runs: each device (lockstep) or the server (streamed) ----------
const HEAVY = new Set(['psx', 'n64', 'nds', 'psp', 'segaSaturn', '3do', 'dos', 'pcfx', 'segaCD']);
const isLanIp = (ip) => /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|::1|fe80:|fd)/i.test(String(ip || ''));
function devCaps(c) {
  const ua = String(c.ua || '').slice(0, 300);
  const cores = Math.max(0, Math.min(128, Number(c.cores) || 0));
  const mem = c.mem == null ? null : Math.max(0, Math.min(1024, Number(c.mem) || 0));
  const tv = !!c.tv || /AFT[A-Z0-9]|Silk\/|Android TV|GoogleTV|BRAVIA|Tizen|Web0S|webOS|SMART-TV|CrKey|Roku|Raspbian|armv7l|aarch64/i.test(ua) || !!c.jdApp && c.jdApp !== 'desktop';
  const mobile = !!c.mobile || /iPhone|iPad|Android.+Mobile/i.test(ua);
  const gl2 = !!c.gl2, gl = !!c.gl;
  const strong = gl2 && cores >= 4 && !tv && !mobile && (mem == null || mem >= 4);
  const fast = strong && cores >= 8;
  const label = tv ? 'a TV box' : mobile ? 'a phone or tablet' : !gl ? 'a browser with 3D graphics off' : !strong ? 'a slower device' : /Mac OS X/.test(ua) ? 'a Mac' : /Windows/.test(ua) ? 'a PC' : 'a computer';
  return { strong, fast, label, gl, gl2, cores, mem, tv, mobile };
}
function decide(room) {
  const set = room.playMode || 'auto';
  const ok = srv.available();
  if (set === 'local') return { now: 'local', setting: set, why: 'Each device runs the game (host’s choice)' };
  if (set === 'server') return ok ? { now: 'server', setting: set, why: 'The server runs the game and streams it (host’s choice)' } : { now: 'local', setting: set, why: 'Server play isn’t set up on this server yet — each device runs the game' };
  if (!ok) return { now: 'local', setting: set, why: 'Each device runs the game (server play isn’t set up)' };
  return { now: 'server', setting: set, why: 'The server runs the game and streams it — everyone sees exactly the same screen' };
  const players = [...room.members.values()].filter((p) => p.slot >= 0);
  const heavy = room.game && HEAVY.has(room.game.system);
  const slow = players.filter((p) => !p.caps || !(heavy ? p.caps.fast : p.caps.strong));
  if (slow.length) {
    const p = slow[0];
    const who = slow.length > 1 ? `${slow.length} players’ devices` : `${p.name} is on ${p.caps ? p.caps.label : 'a device that hasn’t checked in'}`;
    return { now: 'server', setting: set, why: `The server runs the game and streams it — ${who}${heavy && p.caps && p.caps.strong ? ' (this system needs a fast computer)' : ''}, so everyone plays the same` };
  }
  return { now: 'local', setting: set, why: 'Each device runs the game — everyone’s device is fast enough, so there’s no streaming delay' };
}
function sendMode(room) { if (!room.playing) broadcast(room, { type: 'mode', playMode: room.playMode, mode: decide(room), srvAvailable: srv.available() }); }

async function startSrv(room, host, msg) {
  room.playing = true;
  for (const x of room.members.values()) { x.inGame = false; x.needKey = true; }
  broadcast(room, { type: 'start', mode: 'server', why: room.mode.why, game: room.game, members: membersList(room), autoCoin: room.autoCoin });
  sysChat(room, 'Starting the game on the server…');
  try {
    const cheats = Array.isArray(msg.cheats) ? msg.cheats.map(String).slice(0, 200) : [];
    room.srvTriedVp8 = false;
    room.srv = await srv.start({
      game: room.game, roomId: room.lobbyId, cheats,
      onFrame: (buf) => relayFrame(room, buf),
      onStat: (st) => { room.srvStat = st; broadcast(room, { type: 'srv-stat', server: st, players: [...room.members.values()].filter((x) => x.watching).map((x) => ({ id: x.id, name: x.name, slot: x.slot, ...(x.vstat || {}) })) }); },
      onInfo: (info) => { room.srvInfo = info; srvTiers(room); broadcast(room, { type: 'srv-info', info }); },
      onExit: (reason) => { room.srv = null; room.srvInfo = null; if (room.playing) { room.playing = false; broadcast(room, { type: 'end', reason }); } }
    });
    if (!room.playing) stopSrv(room);
  } catch (e) {
    console.error('[server game]', e.message);
    room.srv = null;
    if (room.playing) { room.playing = false; broadcast(room, { type: 'end', reason: `The server couldn’t start the game (${e.message.slice(0, 120)}). Try “Each device” in host tools.` }); }
  }
}
// only encode the picture sizes someone is watching
function srvTiers(room) { if (!room.srv) return; const on = [false, false]; for (const m of room.members.values()) if (m.watching) on[m.tier || 0] = true; srv.tiers(room.srv, on); }
function stopSrv(room) { if (room.srv) { const t = room.srv.token; room.srv = null; room.srvInfo = null; srv.stop(t); } }

// frame header: [kind 1=video 2=audio][tier][key][..]
function relayFrame(room, buf) {
  const kind = buf[0], tier = buf[1], key = buf[2] === 1;
  for (const m of room.members.values()) {
    if (!m.watching || m.ws.readyState !== 1) continue;
    if (kind === 2) { if (m.ws.bufferedAmount < 4e6) m.ws.send(buf, { binary: true }); continue; }
    if ((m.tier || 0) !== tier) continue;
    if (m.ws.bufferedAmount > 300e3) {        // this viewer is falling behind: skip to the newest picture so they stay in step, use the lighter stream
      m.needKey = true;
      if (m.tier === 0) { m.tier = 1; send(m.ws, { type: 'srv-tier', tier: 1 }); srvTiers(room); }
      srv.keyframe(room.srv, m.tier);
      continue;
    }
    if (m.needKey && !key) continue;
    m.needKey = false;
    m.ws.send(buf, { binary: true });
  }
}

// every person gets a permanent lobby at /lobby/<username>
function ensureAllLobbies() { for (const u of db.prepare('SELECT id, username, name FROM users').all()) ensureDefaultLobby(u); }
ensureAllLobbies();

// a renamed person keeps their lobby: its name and address follow (unless someone already uses that address)
function renameOwner(id, before, after) {
  const l = db.prepare('SELECT * FROM lobbies WHERE owner_id = ? ORDER BY id LIMIT 1').get(id);
  if (!l) return ensureAllLobbies();
  if (before.name !== after.name && l.name === `${before.name}'s Arcade`) db.prepare('UPDATE lobbies SET name = ? WHERE id = ?').run(`${after.name}'s Arcade`, l.id);
  const want = String(after.username).toLowerCase();
  if (before.username !== after.username && l.slug === String(before.username).toLowerCase() && !db.prepare('SELECT 1 FROM lobbies WHERE slug = ?').get(want)) db.prepare('UPDATE lobbies SET slug = ? WHERE id = ?').run(want, l.id);
}
module.exports = { router: r, attach, rooms, ensureAllLobbies, renameOwner };
