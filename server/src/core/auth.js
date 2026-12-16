// Users and sign-in.
// At home (LAN) people just pick their profile; from the internet they sign in with a password.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const config = require('./config');
const { db, getSetting } = require('./db');

const secretFile = path.join(config.DATA, 'secret');
if (!fs.existsSync(secretFile)) fs.writeFileSync(secretFile, crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
const SECRET = fs.readFileSync(secretFile, 'utf8').trim();
const COOKIE = 'jd_session';
const DAYS = 90;
const COLORS = ['#4FD1C5', '#FFB547', '#A78BFA', '#F472B6', '#60A5FA', '#34D399', '#F87171', '#FACC15'];

// ---- passwords ----
function hashPass(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  return `s1$${salt}$${crypto.scryptSync(String(pw), salt, 32).toString('hex')}`;
}
function checkPass(pw, stored) {
  if (!stored) return false;
  const [, salt, h] = stored.split('$');
  const a = Buffer.from(h, 'hex'), b = crypto.scryptSync(String(pw), salt, 32);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// First start: one admin account (admin / admin) that must change its password.
if (!db.prepare('SELECT COUNT(*) n FROM users').get().n) {
  db.prepare('INSERT INTO users(username, name, pass, role, color, must_change, created_at) VALUES(?,?,?,?,?,?,?)')
    .run('admin', 'Admin', hashPass(config.password || 'admin'), 'admin', COLORS[0], config.password ? 0 : 1, Date.now());
}

// ---- sessions (signed cookie) ----
const sign = (v) => crypto.createHmac('sha256', SECRET).update(v).digest('hex');
const makeToken = (uid) => { const v = `${uid}.${Date.now() + DAYS * 864e5}`; return `${v}.${sign(v)}`; };
function readToken(t) {
  if (!t) return null;
  const parts = String(t).split('.');
  if (parts.length !== 3) return null;
  const v = `${parts[0]}.${parts[1]}`;
  const a = Buffer.from(parts[2]), b = Buffer.from(sign(v));
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b) || Number(parts[1]) < Date.now()) return null;
  return Number(parts[0]);
}
const cookieOf = (req) => (req.headers.cookie || '').split(/;\s*/).map((c) => c.split('=')).find(([k]) => k === COOKIE)?.[1];
const userById = (id) => db.prepare('SELECT id, username, name, role, color, must_change, pass IS NOT NULL AS has_pass FROM users WHERE id = ?').get(id);

function isLan(ip) {
  ip = String(ip || '').replace(/^::ffff:/, '');
  return /^(10\.|127\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.)/.test(ip) || ip === '::1' || /^f[cd]/i.test(ip) || /^fe80/i.test(ip);
}
const lanQuick = (req) => config.trustLan && isLan(req.ip) && getSetting('lanProfiles', true);

// Pages and API anyone may open (friends joining a lobby have no account)
const PUBLIC = [/^\/login$/, /^\/lobby\//, /^\/api\/core\/(login|profiles|logout|info)$/, /^\/api\/party\/guest\//, /^\/api\/party\/ice$/,
  /^\/(css|js|fonts|img|ejs)\//, /^\/favicon/, /^\/party-play$/, /^\/srvplay$/, /^\/api\/party\/srv\//];

function middleware(req, res, next) {
  const uid = readToken(cookieOf(req));
  req.user = uid ? userById(uid) : null;
  if (req.user || PUBLIC.some((r) => r.test(req.path))) return next();
  if (req.path.startsWith('/api/') || req.path.startsWith('/ejs/')) return res.status(401).json({ error: 'Sign in required' });
  res.redirect('/login?next=' + encodeURIComponent(req.originalUrl));
}
const requireAdmin = (req, res, next) => (req.user && req.user.role === 'admin' ? next() : res.status(403).json({ error: 'Admins only' }));

function setCookie(req, res, uid) {
  const secure = req.secure ? '; Secure' : '';
  res.setHeader('Set-Cookie', `${COOKIE}=${makeToken(uid)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${DAYS * 86400}${secure}`);
}

// POST {userId} on the home network (profile pick), or {username, password} anywhere
const fails = new Map();
function login(req, res) {
  const b = req.body || {};
  const key = req.ip;
  const f = fails.get(key) || { n: 0, t: 0 };
  if (f.n >= 8 && Date.now() - f.t < 10 * 60e3) return res.status(429).json({ error: 'Too many tries. Wait 10 minutes.' });
  let u = null;
  if (b.userId && !b.password && lanQuick(req)) {
    u = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(b.userId));
  } else if (b.username || b.userId) {
    const row = b.userId ? db.prepare('SELECT * FROM users WHERE id = ?').get(Number(b.userId)) : (db.prepare('SELECT * FROM users WHERE username = ?').get(String(b.username).trim()) || db.prepare('SELECT * FROM users WHERE name = ? COLLATE NOCASE').get(String(b.username).trim()));
    if (row && checkPass(b.password || '', row.pass)) u = row;
  }
  if (!u) {
    fails.set(key, { n: f.n + 1, t: Date.now() });
    return setTimeout(() => res.status(401).json({ error: 'Wrong name or password' }), 500);
  }
  fails.delete(key);
  setCookie(req, res, u.id);
  res.json({ ok: true, mustChange: !!u.must_change });
}
function logout(req, res) {
  res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; Max-Age=0`);
  res.json({ ok: true });
}
// Profiles shown on the sign-in screen (names only)
function profiles(req, res) {
  res.json({ lanQuick: lanQuick(req), users: db.prepare('SELECT id, name, color FROM users ORDER BY id').all() });
}

// ---- user management ----
const SLUG = /^[a-z0-9][a-z0-9-]{1,30}$/i;
function listUsers() { return db.prepare('SELECT id, username, name, role, color, must_change, created_at FROM users ORDER BY id').all(); }
function createUser({ username, name, password, role }) {
  username = String(username || '').trim().toLowerCase();
  if (!SLUG.test(username)) throw new Error('Username: 2–31 letters, numbers or dashes');
  if (!password || String(password).length < 4) throw new Error('Password: at least 4 characters');
  const n = db.prepare('SELECT COUNT(*) n FROM users').get().n;
  const r = db.prepare('INSERT INTO users(username, name, pass, role, color, created_at) VALUES(?,?,?,?,?,?)')
    .run(username, String(name || username).slice(0, 40), hashPass(password), role === 'admin' ? 'admin' : 'member', COLORS[n % COLORS.length], Date.now());
  return Number(r.lastInsertRowid);
}
function updateUser(id, { name, password, role, username }, actor) {
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  if (!u) throw new Error('No such user');
  const self = actor.id === id;
  if (!self && actor.role !== 'admin') throw new Error('Admins only');
  if (name) db.prepare('UPDATE users SET name = ? WHERE id = ?').run(String(name).slice(0, 40), id);
  if (username && actor.role === 'admin') {
    if (!SLUG.test(username)) throw new Error('Username: 2–31 letters, numbers or dashes');
    db.prepare('UPDATE users SET username = ? WHERE id = ?').run(username.toLowerCase(), id);
  }
  if (password) {
    if (String(password).length < 4) throw new Error('Password: at least 4 characters');
    db.prepare('UPDATE users SET pass = ?, must_change = 0 WHERE id = ?').run(hashPass(password), id);
  }
  if (role && actor.role === 'admin' && !self) db.prepare('UPDATE users SET role = ? WHERE id = ?').run(role === 'admin' ? 'admin' : 'member', id);
}
function deleteUser(id, actor) {
  if (actor.role !== 'admin' || actor.id === id) throw new Error('Not allowed');
  db.prepare('DELETE FROM users WHERE id = ?').run(id);
}

const userFromReq = (req) => { const uid = readToken(cookieOf(req)); return uid ? userById(uid) : null; };
module.exports = { userFromReq, middleware, requireAdmin, login, logout, profiles, isLan, hashPass, checkPass, listUsers, createUser, updateUser, deleteUser, SLUG };
