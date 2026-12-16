// Cheats: the libretro cheat database (downloaded once per game, then offline) plus your own
// Game Genie / Action Replay / GameShark codes. In online games the host turns cheats on and
// every player's game switches at the same frame, so they stay in sync.
const fs = require('fs');
const path = require('path');
const express = require('express');
const config = require('../../core/config');
const { db, getSetting } = require('../../core/db');
const { BY_ID } = require('./systems');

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
const CHT_FOLDER = { mame: null, arcade: null };
const dirFor = () => { const d = path.join(config.master, '_JD', 'cheats'); fs.mkdirSync(d, { recursive: true }); return d; };
const safe = (n) => n.replace(/[&*/:`<>?\\|"]/g, '_');

function parseCht(text) {
  const kv = {};
  for (const l of text.split(/\r?\n/)) { const m = l.match(/^\s*(\w+)\s*=\s*"?(.*?)"?\s*$/); if (m) kv[m[1]] = m[2]; }
  const n = Number(kv.cheats) || 0, out = [];
  for (let i = 0; i < n; i++) if (kv[`cheat${i}_code`]) out.push({ key: `db:${i}`, desc: kv[`cheat${i}_desc`] || `Cheat ${i + 1}`, code: kv[`cheat${i}_code`] });
  return out;
}
async function dbCheats(g) {
  const s = BY_ID[g.system];
  const folder = s && (CHT_FOLDER[s.id] === undefined ? s.thumbs : CHT_FOLDER[s.id]);
  if (!folder) return { list: [], source: 'none' };
  const cache = path.join(dirFor(), `${g.id}.cht`);
  const miss = path.join(dirFor(), `${g.id}.none`);
  if (fs.existsSync(cache)) return { list: parseCht(fs.readFileSync(cache, 'utf8')), source: 'libretro' };
  if (fs.existsSync(miss) && Date.now() - fs.statSync(miss).mtimeMs < 30 * 864e5) return { list: [], source: 'none' };
  if (!getSetting('allowInternet', config.allowInternetDefault)) return { list: [], source: 'offline' };
  const names = [...new Set([g.canon, `${g.title} (USA)`, `${g.title} (USA, Europe)`, `${g.title} (World)`, `${g.title} (Europe)`, `${g.title} (Japan, USA)`, g.title].filter(Boolean))];
  for (const n of names) {
    try {
      const r = await fetch(`${RAW}/${encodeURIComponent(folder)}/${encodeURIComponent(safe(n))}.cht`, { signal: AbortSignal.timeout(12000) });
      if (r.ok) { const t = await r.text(); fs.writeFileSync(cache, t); return { list: parseCht(t), source: 'libretro' }; }
    } catch { return { list: [], source: 'offline' }; }
  }
  fs.writeFileSync(miss, '');
  return { list: [], source: 'none' };
}
async function list(gameId, uid) {
  const g = db.prepare('SELECT * FROM games WHERE id = ?').get(Number(gameId));
  if (!g) return null;
  const d = await dbCheats(g);
  const mine = db.prepare('SELECT id, descr, code, user_id FROM game_cheats WHERE game_id = ? ORDER BY id').all(g.id).map((c) => ({ key: `c:${c.id}`, desc: c.descr, code: c.code, custom: true, mine: c.user_id === uid }));
  const en = uid ? JSON.parse(db.prepare('SELECT enabled FROM user_cheats WHERE user_id = ? AND game_id = ?').get(uid, g.id)?.enabled || '[]') : [];
  return { game: g.id, source: d.source, cheats: [...mine, ...d.list], enabled: en };
}

const r = express.Router();
const json = express.json();
r.get('/:id', async (req, res) => { const l = await list(req.params.id, req.user.id); if (!l) return res.status(404).end(); res.json(l); });
r.put('/:id/enabled', json, (req, res) => {
  const keys = (req.body?.enabled || []).map(String).slice(0, 200);
  db.prepare('INSERT INTO user_cheats(user_id, game_id, enabled) VALUES(?,?,?) ON CONFLICT DO UPDATE SET enabled = excluded.enabled').run(req.user.id, Number(req.params.id), JSON.stringify(keys));
  res.json({ ok: true });
});
r.post('/:id', json, (req, res) => {
  const desc = String(req.body?.desc || '').trim().slice(0, 120), code = String(req.body?.code || '').trim().replace(/\s+/g, '+').slice(0, 2000);
  if (!desc || !code) return res.status(400).json({ error: 'Give the cheat a name and a code' });
  db.prepare('INSERT INTO game_cheats(game_id, user_id, descr, code, created_at) VALUES(?,?,?,?,?)').run(Number(req.params.id), req.user.id, desc, code, Date.now());
  res.json({ ok: true });
});
r.delete('/:id/:cid', (req, res) => {
  const c = db.prepare('SELECT * FROM game_cheats WHERE id = ? AND game_id = ?').get(Number(req.params.cid), Number(req.params.id));
  if (!c || (c.user_id !== req.user.id && req.user.role !== 'admin')) return res.status(404).end();
  db.prepare('DELETE FROM game_cheats WHERE id = ?').run(c.id);
  res.json({ ok: true });
});
module.exports = { router: r, list, parseCht };
