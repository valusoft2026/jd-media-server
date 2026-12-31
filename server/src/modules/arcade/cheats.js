// Cheats: every list the libretro cheat database has for a game (downloaded once, saved with the game, then offline) plus your own
// Game Genie / Action Replay / GameShark codes. In online games the host turns cheats on and
// every player's game switches at the same frame, so they stay in sync.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const express = require('express');
const config = require('../../core/config');
const { db, getSetting } = require('../../core/db');
const { BY_ID } = require('./systems');
const consoles = require('./consolecheats');            // PS2, GameCube, Wii, Xbox 360, PS3

db.exec(`
CREATE TABLE IF NOT EXISTS game_cheats (
  id INTEGER PRIMARY KEY, game_id INTEGER NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL, descr TEXT NOT NULL, code TEXT NOT NULL, created_at INTEGER
);
CREATE TABLE IF NOT EXISTS user_cheats (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  game_id INTEGER NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  enabled TEXT, PRIMARY KEY (user_id, game_id)
);`);

const RAW = 'https://raw.githubusercontent.com/libretro/libretro-database/master/cht';
// Some consoles share cheats between two lists
const MORE = { pce: ['NEC - PC Engine CD - TurboGrafx-CD', 'NEC - PC Engine SuperGrafx'], gb: ['Nintendo - Game Boy Color'], ngp: ['SNK - Neo Geo Pocket'], ws: ['Bandai - WonderSwan'] };
const NONE = new Set(['mame', 'arcade']);                 // the arcade lists there aren't codes this emulator can take
const dirFor = (sub) => { const d = path.join(config.master, '_JD', 'cheats', sub || ''); fs.mkdirSync(d, { recursive: true }); return d; };

// ---- which cheat lists exist (the names only; the codes themselves are downloaded when you ask) ----
let index = null;
const norm = (n) => n.toLowerCase().replace(/&/g, ' and ').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’'`]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()
  .split(' ').filter((w) => !['the', 'a', 'an'].includes(w)).join(' ');
const bare = (n) => norm(n.replace(/\.(zip|7z|chd|cue|iso|bin|nes|sfc|smc|md|gen|gba|gbc|gb|n64|z64|v64|pce|sms|gg|a26|a78|lnx|ngc|ngp|wsc|ws|fds|pbp|m3u|img|ccd)$/i, '').replace(/[([][^)\]]*[)\]]/g, ' '));
const REGION = { usa: 'U', u: 'U', us: 'U', world: 'W', w: 'W', europe: 'E', e: 'E', japan: 'J', j: 'J', germany: 'E', france: 'E', spain: 'E', italy: 'E', australia: 'E', uk: 'E', korea: 'J' };
const regions = (n) => { const o = new Set(); for (const m of String(n || '').matchAll(/\(([^)]*)\)/g)) for (const w of m[1].split(/[,\s]+/)) { const x = REGION[w.toLowerCase()]; if (x) o.add(x); } return o; };
function lists() {
  if (index) return index;
  index = new Map();
  try {
    for (const l of zlib.gunzipSync(fs.readFileSync(path.join(__dirname, '../../data/cheat-index.txt.gz'))).toString('utf8').split('\n')) {
      const i = l.indexOf('/'); if (i < 0) continue;
      const k = l.slice(0, i) + '|' + bare(l.slice(i + 1));
      if (!index.has(k)) index.set(k, []);
      index.get(k).push(l);
    }
  } catch (e) { console.warn('cheat index', e.message); }
  return index;
}
/** Every list for this game. Codes only fit the version they were made for, so lists for your game's region win. */
function filesFor(g) {
  const s = BY_ID[g.system]; if (!s || NONE.has(s.id)) return [];
  const keys = [...new Set([g.canon, g.title, g.file_name].filter(Boolean).map(bare).filter(Boolean))];
  let hit = [];
  for (const f of [s.thumbs, ...(MORE[s.id] || [])]) for (const k of keys) hit.push(...(lists().get(`${f}|${k}`) || []));
  hit = [...new Set(hit)];
  let want = regions(g.canon); if (!want.size) want = regions(g.file_name); if (!want.size) want = regions(`(${g.region || ''})`); if (!want.size) want = new Set(['U']);
  const same = hit.filter((f) => { const r = regions(f); return r.has('W') || want.has('W') || [...r].some((x) => want.has(x)); });
  const plain = hit.filter((f) => !regions(f).size);
  const use = same.length ? [...same, ...plain] : plain.length ? plain : hit;
  return use.filter((f) => !/\((Beta|Proto|Sample|diff)[^)]*\)/i.test(f)).sort((a, b) => a.length - b.length).slice(0, 14);
}

const text = (t) => t.replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').trim();
function parseCht(src) {
  const kv = {};
  for (const l of src.split(/\r?\n/)) { const m = l.match(/^\s*(\w+)\s*=\s*"?(.*?)"?\s*$/); if (m) kv[m[1]] = m[2]; }
  const n = Math.min(Number(kv.cheats) || 0, 5000), out = [];
  for (let i = 0; i < n; i++) if (kv[`cheat${i}_code`]) out.push({ i, desc: text(kv[`cheat${i}_desc`] || `Cheat ${i + 1}`), code: kv[`cheat${i}_code`].trim() });
  return out;
}
const keyOf = (code) => 'd:' + crypto.createHash('sha1').update(code.replace(/\s+/g, '').toUpperCase()).digest('hex').slice(0, 12);
const TOP = [/infinite (lives|life)|unlimited (lives|life)|\b(30|99) lives/i, /invincib|invulnerab|god mode|never die|immortal/i, /infinite (health|energy|hp|time|ammo|money|coins|gold|bombs|weapon|magic|continues)|unlimited/i, /all (weapons|items|levels|characters)|unlock|max(imum)? /i];
const rank = (d) => { const i = TOP.findIndex((r) => r.test(d)); return i < 0 ? TOP.length : i; };
/** The same code from several lists shows once; codes with a blank to fill in (?? or XX) can't be switched on, so they're left out. */
function tidy(all) {
  const seen = new Map();
  for (const c of all) {
    if (/\?|XX|xx/.test(c.code) || !/[0-9A-Z]{4}/i.test(c.code)) continue;
    const key = keyOf(c.code); if (!seen.has(key)) seen.set(key, { key, desc: c.desc, code: c.code });
  }
  return [...seen.values()].map((c, i) => [c, rank(c.desc), i]).sort((a, b) => a[1] - b[1] || a[2] - b[2]).map((x) => x[0]);
}
const q = (t) => String(t).replace(/"/g, "'").replace(/[\r\n]+/g, ' ');
const write = (file, l) => { fs.writeFileSync(file + '.tmp', `cheats = ${l.length}\n\n` + l.map((c, i) => `cheat${i}_desc = "${q(c.desc)}"\ncheat${i}_code = "${q(c.code)}"\ncheat${i}_enable = false\n`).join('\n')); fs.renameSync(file + '.tmp', file); };
/** Saved under the game file's own name, so the list stays with the ROM and never has to be downloaded again. */
const savedAs = (g) => path.join(dirFor(g.system), `${path.basename(g.file_name || String(g.id)).replace(/[/\\]/g, '_')}.cht`);

const busy = new Map();
async function dbCheats(g, how) {
  if (consoles.has(g.system)) return streamed(g, how);
  const s = BY_ID[g.system]; if (!s || NONE.has(s.id)) return { list: [], source: 'none' };
  const file = savedAs(g), old = path.join(dirFor(), `${g.id}.cht`);
  if (how !== 'fresh') {
    if (fs.existsSync(file)) return { list: tidy(parseCht(fs.readFileSync(file, 'utf8'))), source: 'libretro', saved: true };
    if (how === 'saved') return fs.existsSync(old) ? { list: tidy(parseCht(fs.readFileSync(old, 'utf8'))), source: 'libretro', saved: true } : { list: [], source: 'unsaved' };
  }
  if (busy.has(file)) return busy.get(file);
  const p = find(g, file, old).finally(() => busy.delete(file));
  busy.set(file, p);
  return p;
}
/** Streamed consoles: found by the id on the disc, saved next to the others as <game file>.json */
async function streamed(g, how) {
  const file = savedAs(g).replace(/\.cht$/, '.json');
  let kept = null; try { kept = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
  const out = (d, more) => ({ list: sorted(d.list), id: d.id, raw: d.raw, source: 'found', saved: true, ...more });
  if (kept && how !== 'fresh') return out(kept);
  if (how === 'saved') return { list: [], source: 'unsaved' };
  if (!getSetting('allowInternet', config.allowInternetDefault)) return kept ? out(kept, { offline: true }) : { list: [], source: 'offline' };
  if (busy.has(file)) return busy.get(file);
  const p = (async () => {
    const d = await consoles.find(g, dirFor(g.system), (x) => require('../streamer').ranAs(x));
    if (!d.list.length) return kept ? out(kept, { offline: d.source === 'offline' }) : { list: [], source: d.source, id: d.id };
    if (!d.part) { fs.writeFileSync(file + '.tmp', JSON.stringify({ id: d.id, list: d.list, raw: d.raw })); fs.renameSync(file + '.tmp', file); }
    return out(d, { saved: !d.part });
  })().finally(() => busy.delete(file));
  busy.set(file, p);
  return p;
}
const sorted = (l) => l.map((c, i) => [c, rank(c.desc), i]).sort((a, b) => a[1] - b[1] || a[2] - b[2]).map((x) => x[0]);
/** The cheats this person has on for a streamed game, written the way its emulator reads them (null = nothing to write) */
async function forStream(g, uid) {
  if (!consoles.has(g.system)) return null;
  const l = await list(g.id, uid, 'saved'), d = await streamed(g, 'saved'), on = new Set(l.enabled);
  const cs = l.cheats.filter((c) => on.has(c.key));
  return { on: cs.length, data: consoles.build(g.system, d.id || consoles.idOf(g, (x) => require('../streamer').ranAs(x)), cs, d.raw) };
}
async function find(g, file, old) {
  const had = fs.existsSync(file) ? file : fs.existsSync(old) ? old : null, keep = had ? parseCht(fs.readFileSync(had, 'utf8')) : [];
  const kept = (source) => ({ list: tidy(keep), source: keep.length ? 'libretro' : source, saved: !!keep.length, offline: source === 'offline' });
  const files = filesFor(g);
  if (!files.length) return kept('none');
  if (!getSetting('allowInternet', config.allowInternetDefault)) return kept('offline');
  const got = await Promise.all(files.map(async (f) => {
    try {
      const r = await fetch(`${RAW}/${f.split('/').map(encodeURIComponent).join('/')}.cht`, { signal: AbortSignal.timeout(12000) });
      return r.ok ? parseCht((await r.text()).slice(0, 4e6)) : r.status === 404 ? [] : null;
    } catch { return null; }
  }));
  if (got.every((x) => x === null)) return kept('offline');
  const all = tidy([...got.flatMap((x) => x || []), ...keep]);
  if (all.length && !got.includes(null)) write(file, all);        // part of it missing: show what came, and try again next time
  return { list: all, source: all.length ? 'libretro' : 'none', saved: all.length > 0, lists: files.length };
}
/** Cheats switched on before 0.26 were remembered by their place in the old file. */
function upgrade(g, en) {
  if (!en.some((k) => k.startsWith('db:'))) return en;
  const old = path.join(dirFor(), `${g.id}.cht`), l = fs.existsSync(old) ? parseCht(fs.readFileSync(old, 'utf8')) : [];
  return en.map((k) => { if (!k.startsWith('db:')) return k; const c = l.find((x) => x.i === Number(k.slice(3))); return c && keyOf(c.code); }).filter(Boolean);
}
async function list(gameId, uid, how) {
  const g = db.prepare('SELECT * FROM games WHERE id = ?').get(Number(gameId));
  if (!g) return null;
  const d = await dbCheats(g, how);
  const mine = db.prepare('SELECT id, descr, code, user_id FROM game_cheats WHERE game_id = ? ORDER BY id').all(g.id).map((c) => ({ key: `c:${c.id}`, desc: c.descr, code: c.code, custom: true, mine: c.user_id === uid }));
  const cheats = [...mine, ...d.list], have = new Set(cheats.map((c) => c.key));
  const en = uid ? upgrade(g, JSON.parse(db.prepare('SELECT enabled FROM user_cheats WHERE user_id = ? AND game_id = ?').get(uid, g.id)?.enabled || '[]')).filter((k) => have.has(k)) : [];
  return { game: g.id, source: d.source, saved: !!d.saved, offline: !!d.offline, cheats, enabled: en };
}

const r = express.Router();
const json = express.json();
// ?saved=1: only what's already here (quick, for starting a game) · ?fresh=1: look online again
r.get('/:id', async (req, res) => { const l = await list(req.params.id, req.user.id, req.query.fresh ? 'fresh' : req.query.saved ? 'saved' : ''); if (!l) return res.status(404).end(); res.json(l); });
r.put('/:id/enabled', json, (req, res) => {
  const keys = (req.body?.enabled || []).map(String).slice(0, 200);
  db.prepare('INSERT INTO user_cheats(user_id, game_id, enabled) VALUES(?,?,?) ON CONFLICT DO UPDATE SET enabled = excluded.enabled').run(req.user.id, Number(req.params.id), JSON.stringify(keys));
  res.json({ ok: true });
});
r.post('/:id', json, (req, res) => {
  const desc = String(req.body?.desc || '').trim().slice(0, 120), code = String(req.body?.code || '').trim().replace(/\s+/g, '+').slice(0, 2000);
  if (!desc || !code) return res.status(400).json({ error: 'Give the cheat a name and a code' });
  const sys = db.prepare('SELECT system FROM games WHERE id = ?').get(Number(req.params.id))?.system;
  if (sys && consoles.has(sys) && !consoles.custom(sys, code)) return res.status(400).json({ error: ['x360', 'ps3'].includes(sys) ? 'This console only takes cheats from the list' : 'Codes for this console are pairs of 8 characters, like 2034A1B0 0000270F' });
  db.prepare('INSERT INTO game_cheats(game_id, user_id, descr, code, created_at) VALUES(?,?,?,?,?)').run(Number(req.params.id), req.user.id, desc, code, Date.now());
  res.json({ ok: true });
});
r.delete('/:id/:cid', (req, res) => {
  const c = db.prepare('SELECT * FROM game_cheats WHERE id = ? AND game_id = ?').get(Number(req.params.cid), Number(req.params.id));
  if (!c || (c.user_id !== req.user.id && req.user.role !== 'admin')) return res.status(404).end();
  db.prepare('DELETE FROM game_cheats WHERE id = ?').run(c.id);
  res.json({ ok: true });
});
module.exports = { router: r, list, parseCht, filesFor, forStream };
