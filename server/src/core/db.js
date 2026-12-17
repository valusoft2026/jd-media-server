const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const config = require('./config');

const db = new DatabaseSync(path.join(config.DATA, 'jd.db'));
db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  username TEXT UNIQUE NOT NULL COLLATE NOCASE,
  name TEXT NOT NULL,
  pass TEXT,                       -- scrypt hash; NULL = no password yet
  role TEXT NOT NULL DEFAULT 'member',   -- admin | member
  color TEXT,
  must_change INTEGER DEFAULT 0,
  created_at INTEGER
);

CREATE TABLE IF NOT EXISTS games (
  id INTEGER PRIMARY KEY,
  system TEXT NOT NULL,
  title TEXT NOT NULL,
  sort_title TEXT NOT NULL,
  file_name TEXT NOT NULL,
  path TEXT UNIQUE NOT NULL,
  root TEXT NOT NULL,
  size INTEGER, mtime INTEGER,
  kind TEXT DEFAULT 'file',
  parts TEXT,
  region TEXT, tags TEXT,
  art TEXT,
  crc TEXT,
  added_at INTEGER,
  seen_scan INTEGER
);
CREATE INDEX IF NOT EXISTS games_system ON games(system, sort_title);

-- per-user: favorites, play history
CREATE TABLE IF NOT EXISTS user_games (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  game_id INTEGER NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  favorite INTEGER DEFAULT 0, play_count INTEGER DEFAULT 0, last_played INTEGER,
  PRIMARY KEY (user_id, game_id)
);

-- permanent lobbies: bookmarkable /lobby/<slug>
CREATE TABLE IF NOT EXISTS lobbies (
  id INTEGER PRIMARY KEY,
  slug TEXT UNIQUE NOT NULL COLLATE NOCASE,
  owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  pass TEXT,                        -- scrypt hash, NULL = open to anyone with the link
  max_players INTEGER DEFAULT 4,
  created_at INTEGER
);
`);

// ---- add columns to older databases ----
function addColumns(table, cols) {
  const have = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name));
  for (const [name, type] of Object.entries(cols)) if (!have.has(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`);
}
addColumns('games', { offline: 'INTEGER DEFAULT 0' }); // 1 = its drive/image/share isn't reachable right now: hidden until it is
addColumns('games', {
  canon: 'TEXT',          // database name, e.g. "Super Mario Bros. 3 (USA)"
  year: 'INTEGER', developer: 'TEXT', publisher: 'TEXT', genre: 'TEXT', players: 'INTEGER',
  vertical: 'INTEGER DEFAULT 0', description: 'TEXT',
  art_box: 'TEXT', art_snap: 'TEXT', art_title: 'TEXT',
  rom_crc: 'TEXT', scraped_at: 'INTEGER', edited: 'TEXT',
  fp: 'TEXT', dup_of: 'INTEGER'          // duplicate detection
});
addColumns('games', {
  art_back: 'TEXT', art_disc: 'TEXT', art_logo: 'TEXT', art_fanart: 'TEXT',
  art_user: 'TEXT',                    // JSON {kind: file} — artwork the user chose; the scraper never touches these
  art_src: 'TEXT',                     // JSON {kind: {source, url, page, license, author}} — where each picture came from
  art_tries: 'INTEGER DEFAULT 0', art_checked: 'INTEGER'   // automatic retries for games still missing a cover
});
db.exec('CREATE INDEX IF NOT EXISTS games_genre ON games(genre)');
db.exec('CREATE INDEX IF NOT EXISTS games_players ON games(players)');

const getSetting = (key, def) => {
  const r = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return r ? JSON.parse(r.value) : def;
};
const setSetting = (key, value) =>
  db.prepare('INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, JSON.stringify(value));

function tx(fn) {
  db.exec('BEGIN');
  try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
}

module.exports = { db, getSetting, setSetting, tx };
