// Videos, Photos, Live TV, Streaming — tables
const { db } = require('../../core/db');

db.exec(`
CREATE TABLE IF NOT EXISTS media_libraries (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,            -- movies | tv | home | other | photos
  sort INTEGER DEFAULT 0,
  created_at INTEGER
);
CREATE TABLE IF NOT EXISTS media_sources (
  id INTEGER PRIMARY KEY,
  library_id INTEGER NOT NULL REFERENCES media_libraries(id) ON DELETE CASCADE,
  path TEXT NOT NULL,            -- folder path, or remote:path for cloud
  mode TEXT NOT NULL,            -- link (index in place) | copy | cloud
  remote TEXT,                   -- rclone remote name for cloud
  tags TEXT,                     -- JSON array: tags given to everything in this folder
  status TEXT, added_at INTEGER,
  UNIQUE(library_id, path)
);
CREATE TABLE IF NOT EXISTS media_shows (
  id INTEGER PRIMARY KEY,
  library_id INTEGER NOT NULL REFERENCES media_libraries(id) ON DELETE CASCADE,
  title TEXT NOT NULL, sort_title TEXT, year INTEGER, folder TEXT,
  tmdb_id INTEGER, overview TEXT, genres TEXT, rating REAL,
  poster TEXT, backdrop TEXT, logo TEXT, extra TEXT, scraped_at INTEGER, edited TEXT,
  UNIQUE(library_id, folder)
);
CREATE TABLE IF NOT EXISTS media_items (
  id INTEGER PRIMARY KEY,
  library_id INTEGER NOT NULL REFERENCES media_libraries(id) ON DELETE CASCADE,
  source_id INTEGER REFERENCES media_sources(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,            -- movie | episode | video | photo
  path TEXT UNIQUE NOT NULL,
  folder TEXT, file_name TEXT,
  size INTEGER, mtime INTEGER,
  title TEXT, sort_title TEXT, year INTEGER,
  show_id INTEGER REFERENCES media_shows(id) ON DELETE SET NULL, season INTEGER, episode INTEGER, episode_end INTEGER,
  duration REAL, width INTEGER, height INTEGER, vcodec TEXT, acodec TEXT, container TEXT, probe TEXT,
  taken_at INTEGER, camera TEXT, lat REAL, lon REAL, orientation INTEGER,
  tmdb_id INTEGER, overview TEXT, genres TEXT, rating REAL, runtime INTEGER,
  poster TEXT, backdrop TEXT, thumb TEXT, extra TEXT,
  fp TEXT, dup_of INTEGER,
  scraped_at INTEGER, probed_at INTEGER, edited TEXT,
  added_at INTEGER, seen_scan INTEGER
);
CREATE INDEX IF NOT EXISTS mi_lib ON media_items(library_id, kind, sort_title);
CREATE INDEX IF NOT EXISTS mi_show ON media_items(show_id, season, episode);
CREATE INDEX IF NOT EXISTS mi_taken ON media_items(kind, taken_at);
CREATE INDEX IF NOT EXISTS mi_fp ON media_items(fp);
CREATE TABLE IF NOT EXISTS media_tags (
  item_id INTEGER REFERENCES media_items(id) ON DELETE CASCADE,
  show_id INTEGER REFERENCES media_shows(id) ON DELETE CASCADE,
  tag TEXT NOT NULL COLLATE NOCASE
);
CREATE INDEX IF NOT EXISTS mt_tag ON media_tags(tag);
CREATE INDEX IF NOT EXISTS mt_item ON media_tags(item_id);
CREATE TABLE IF NOT EXISTS user_media (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_id INTEGER NOT NULL REFERENCES media_items(id) ON DELETE CASCADE,
  position REAL DEFAULT 0, watched INTEGER DEFAULT 0, favorite INTEGER DEFAULT 0, updated_at INTEGER,
  PRIMARY KEY (user_id, item_id)
);
CREATE TABLE IF NOT EXISTS albums (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, owner_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  shared INTEGER DEFAULT 1, cover INTEGER, created_at INTEGER
);
CREATE TABLE IF NOT EXISTS album_items (
  album_id INTEGER REFERENCES albums(id) ON DELETE CASCADE,
  item_id INTEGER REFERENCES media_items(id) ON DELETE CASCADE,
  added_at INTEGER, PRIMARY KEY (album_id, item_id)
);

CREATE TABLE IF NOT EXISTS tv_sources (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, url TEXT NOT NULL UNIQUE, epg_url TEXT,
  preset TEXT, enabled INTEGER DEFAULT 1, channels INTEGER DEFAULT 0, error TEXT, updated_at INTEGER
);
CREATE TABLE IF NOT EXISTS tv_channels (
  id INTEGER PRIMARY KEY,
  source_id INTEGER NOT NULL REFERENCES tv_sources(id) ON DELETE CASCADE,
  name TEXT NOT NULL, logo TEXT, grp TEXT, url TEXT NOT NULL, tvg_id TEXT, number INTEGER,
  hidden INTEGER DEFAULT 0, seen INTEGER,
  UNIQUE(source_id, url)
);
CREATE INDEX IF NOT EXISTS tvc_tvg ON tv_channels(tvg_id);
CREATE TABLE IF NOT EXISTS tv_epg (
  tvg_id TEXT NOT NULL, start INTEGER NOT NULL, stop INTEGER NOT NULL,
  title TEXT, sub TEXT, descr TEXT, cat TEXT,
  PRIMARY KEY (tvg_id, start)
);
CREATE INDEX IF NOT EXISTS tve_time ON tv_epg(stop);
CREATE TABLE IF NOT EXISTS user_tv (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  channel_id INTEGER NOT NULL REFERENCES tv_channels(id) ON DELETE CASCADE,
  favorite INTEGER DEFAULT 0, last_watched INTEGER,
  PRIMARY KEY (user_id, channel_id)
);

CREATE TABLE IF NOT EXISTS watchlist (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  tmdb_type TEXT NOT NULL, tmdb_id INTEGER NOT NULL,
  title TEXT, poster TEXT, year INTEGER, added_at INTEGER,
  PRIMARY KEY (user_id, tmdb_type, tmdb_id)
);
`);

module.exports = { db };

// channels that didn't answer the last check (hidden from the guide until they work again)
{ const have = new Set(db.prepare('PRAGMA table_info(tv_channels)').all().map((c) => c.name));
  if (!have.has('dead')) db.exec('ALTER TABLE tv_channels ADD COLUMN dead INTEGER DEFAULT 0');
  if (!have.has('checked')) db.exec('ALTER TABLE tv_channels ADD COLUMN checked INTEGER'); }

// browser-ready copies (optimize.js)
{ const have = new Set(db.prepare('PRAGMA table_info(media_items)').all().map((c) => c.name));
  if (!have.has('opt_path')) db.exec('ALTER TABLE media_items ADD COLUMN opt_path TEXT');
  if (!have.has('opt_state')) db.exec('ALTER TABLE media_items ADD COLUMN opt_state TEXT'); }
// the guide knows which episode it is (S2E5) and whether it's new (1), a repeat (0) or doesn't say
{ const have = new Set(db.prepare('PRAGMA table_info(tv_epg)').all().map((c) => c.name));
  if (!have.has('ep')) db.exec('ALTER TABLE tv_epg ADD COLUMN ep TEXT');
  if (!have.has('isnew')) db.exec('ALTER TABLE tv_epg ADD COLUMN isnew INTEGER'); }
