// Videos + Photos indexing. A folder added to Photos only ever indexes pictures, and the same
// folder added to a video library only indexes videos, so mixed folders never show twice.
const fs = require('fs');
const path = require('path');
const { db } = require('./db');
const { tx } = require('../../core/db');
const U = require('./util');
const meta = require('./meta');
const cloud = require('./cloud');

const state = { running: false, phase: 'idle', items: 0, todo: 0, done: 0, copy: null, last: 0, error: null };
const SKIP_DIR = /^(\.|_JD$|@eaDir$|#recycle$|\$RECYCLE\.BIN$|System Volume Information$|lost\+found$|\.thumbnails$|\.trash)/i;
const EXTRAS = /^(extras?|featurettes?|behind the scenes|deleted scenes|interviews|trailers?|samples?)$/i;

function walk(root, want, out = [], seen = new Set(), depth = 0, base = root) {
  if (depth > 25) return out;
  let real; try { real = fs.realpathSync(root); } catch { return out; }
  if (seen.has(real)) return out;
  seen.add(real);
  let ents; try { ents = fs.readdirSync(root, { withFileTypes: true }); } catch { return out; }
  for (const e of ents) {
    if (SKIP_DIR.test(e.name)) continue;
    const full = path.join(root, e.name);
    let st;
    if (e.isDirectory() || e.isSymbolicLink()) {
      try { st = fs.statSync(full); } catch { continue; }
      if (st.isDirectory()) { walk(full, want, out, seen, depth + 1, base); continue; }
    }
    if (!want(e.name)) continue;
    if (/(^|[\s._-])sample([\s._-]|$)/i.test(e.name)) continue;
    try { st = st || fs.statSync(full); } catch { continue; }
    if (st.size < 1024) continue;
    out.push({ path: full, rel: path.relative(base, full), size: st.size, mtime: Math.round(st.mtimeMs) });
  }
  return out;
}

function kindFor(lib) { return lib.kind === 'movies' ? 'movie' : lib.kind === 'tv' ? 'episode' : lib.kind === 'photos' ? 'photo' : 'video'; }

const getShow = (libId, ep) => {
  let sh = db.prepare('SELECT id FROM media_shows WHERE library_id = ? AND folder = ?').get(libId, ep.showFolder);
  if (!sh) sh = { id: Number(db.prepare('INSERT INTO media_shows(library_id, title, sort_title, year, folder) VALUES(?,?,?,?,?)').run(libId, ep.show, U.sortTitle(ep.show), ep.showYear, ep.showFolder).lastInsertRowid) };
  return sh.id;
};

async function scanSource(lib, src, scanId) {
  let files, online = true;
  const want = U.wants(lib.kind);
  if (src.mode === 'cloud') {
    try { files = (await cloud.listFiles(src.remote, src.path)).filter((f) => want(f.rel)).map((f) => ({ ...f, path: `cloud://${src.remote}/${src.path ? src.path.replace(/\/$/, '') + '/' : ''}${f.rel}` })); }
    catch (e) { online = false; files = []; console.warn('[media] cloud', src.remote, e.message.slice(0, 200)); }
  } else {
    online = fs.existsSync(src.path);
    files = online ? walk(src.path, want) : [];
  }
  db.prepare('UPDATE media_sources SET status = ? WHERE id = ?').run(online ? 'ok' : 'offline', src.id);
  if (!online) return 0;
  const kind = kindFor(lib);
  const find = db.prepare('SELECT id, size, mtime, library_id, folder FROM media_items WHERE path = ?');
  const refolder = db.prepare('UPDATE media_items SET folder = ? WHERE id = ?');
  const ins = db.prepare(`INSERT INTO media_items(library_id, source_id, kind, path, folder, file_name, size, mtime, title, sort_title, year, show_id, season, episode, episode_end, added_at, seen_scan)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const touch = db.prepare('UPDATE media_items SET seen_scan = ?, library_id = ?, source_id = ? WHERE id = ?');
  const changed = db.prepare('UPDATE media_items SET size = ?, mtime = ?, probed_at = NULL, fp = NULL, opt_path = NULL, opt_state = NULL, seen_scan = ? WHERE id = ?');
  const now = Date.now();
  tx(() => {
    for (const f of files) {
      const parts = f.rel.split(/[\\/]/);
      if (parts.slice(0, -1).some((p) => EXTRAS.test(p))) continue;
      const row = find.get(f.path);
      if (row) {
        const fd = parts.length > 1 ? parts.slice(0, -1).join('/') : '';
        if ((row.folder || '') !== fd) refolder.run(fd, row.id); // earlier builds saved every photo as if it sat at the top
        if (row.size !== f.size || Math.abs(row.mtime - f.mtime) > 2000) changed.run(f.size, f.mtime, scanId, row.id);
        else touch.run(scanId, lib.id, src.id, row.id);
        continue;
      }
      const fileName = parts[parts.length - 1];
      const folder = parts.length > 1 ? parts.slice(0, -1).join('/') : '';
      let title, year = null, showId = null, season = null, episode = null, epEnd = null, k = kind;
      if (kind === 'movie') ({ title, year } = U.parseMovie(f.path));
      else if (kind === 'episode') {
        const ep = src.mode === 'cloud' ? U.parseEpisode(f.rel, '') : U.parseEpisode(f.path, src.path);
        if (ep) { showId = getShow(lib.id, ep); season = ep.season; episode = ep.episode; epEnd = ep.episode_end; title = ep.title || `Episode ${ep.episode}`; }
        else { k = 'video'; title = U.cleanName(path.basename(fileName, path.extname(fileName))); }
      } else title = kind === 'photo' ? path.basename(fileName, path.extname(fileName)) : U.cleanName(path.basename(fileName, path.extname(fileName))) || fileName;
      ins.run(lib.id, src.id, k, f.path, folder, fileName, f.size, f.mtime, title, U.sortTitle(title), year, showId, season, episode, epEnd, now, scanId);
    }
    // gone from an online folder = deleted
    db.prepare('DELETE FROM media_items WHERE source_id = ? AND seen_scan != ?').run(src.id, scanId);
  });
  return files.length;
}

let again = false, current = null;
async function scan() {
  if (state.running) { again = true; return current; }
  current = scanOnce();
  const r = await current;
  if (again) { again = false; return scan(); }
  return r;
}
async function scanOnce() {
  state.running = true; state.phase = 'Looking for files'; state.error = null;
  const scanId = Date.now();
  try {
    let n = 0;
    for (const lib of db.prepare('SELECT * FROM media_libraries').all()) {
      for (const src of db.prepare('SELECT * FROM media_sources WHERE library_id = ?').all(lib.id)) {
        try { n += await scanSource(lib, src, scanId); } catch (e) { console.warn('[media] scan', src.path, e.message); }
      }
    }
    db.exec('DELETE FROM media_shows WHERE id NOT IN (SELECT DISTINCT show_id FROM media_items WHERE show_id IS NOT NULL)');
    state.items = n;
    await process_();
  } catch (e) { state.error = e.message; console.error('[media]', e); }
  state.running = false; state.phase = 'idle'; state.last = Date.now();
  return state;
}

// ---- after a scan: fingerprints, duplicates, video info + thumbnails, photo info, artwork ----
async function pool(rows, n, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, rows.length) }, async () => {
    while (i < rows.length) { const r = rows[i++]; try { await fn(r); } catch (e) { console.warn('[media]', r.file_name || r.title, e.message.slice(0, 200)); } state.done++; }
  }));
}
async function process_() {
  const fpRows = db.prepare('SELECT id, path, size, kind FROM media_items WHERE fp IS NULL').all();
  state.phase = 'Checking for duplicates'; state.todo = fpRows.length; state.done = 0;
  await pool(fpRows, 4, async (r) => db.prepare('UPDATE media_items SET fp = ? WHERE id = ?').run(await meta.fingerprint(r), r.id));
  markDuplicates();

  const vids = db.prepare("SELECT * FROM media_items WHERE kind != 'photo' AND probed_at IS NULL AND dup_of IS NULL ORDER BY added_at DESC").all();
  state.phase = 'Reading videos and making thumbnails'; state.todo = vids.length; state.done = 0;
  await pool(vids, 2, meta.probeVideo);

  const pics = db.prepare("SELECT * FROM media_items WHERE kind = 'photo' AND probed_at IS NULL AND dup_of IS NULL ORDER BY added_at DESC").all();
  state.phase = 'Reading photos'; state.todo = pics.length; state.done = 0;
  await pool(pics, 2, meta.processPhoto);

  const movies = db.prepare("SELECT * FROM media_items WHERE kind = 'movie' AND scraped_at IS NULL AND dup_of IS NULL").all();
  const shows = db.prepare('SELECT * FROM media_shows WHERE scraped_at IS NULL').all();
  state.phase = 'Getting posters and info'; state.todo = movies.length + shows.length; state.done = 0;
  await pool(movies, 3, meta.scrapeMovie);
  await pool(shows, 2, meta.scrapeShow);
}
// Same file in several places (two drives, a copy, a phone backup) shows once. The others stay as backups.
function markDuplicates() {
  tx(() => {
    db.exec('UPDATE media_items SET dup_of = NULL WHERE dup_of IS NOT NULL');
    const groups = db.prepare('SELECT fp FROM media_items WHERE fp IS NOT NULL GROUP BY fp HAVING COUNT(*) > 1').all();
    const members = db.prepare(`SELECT i.id, s.status, s.mode FROM media_items i LEFT JOIN media_sources s ON s.id = i.source_id WHERE i.fp = ?
      ORDER BY (s.status = 'offline'), (s.mode = 'cloud'), (s.mode != 'copy'), i.id`);
    const upd = db.prepare('UPDATE media_items SET dup_of = ? WHERE id = ?');
    for (const g of groups) { const m = members.all(g.fp); for (const x of m.slice(1)) upd.run(m[0].id, x.id); }
  });
}
// Rescan just to recompute scraping after a TMDB key is added
async function rescrape(all) {
  if (all) { db.exec("UPDATE media_items SET scraped_at = NULL WHERE kind IN ('movie','episode')"); db.exec('UPDATE media_shows SET scraped_at = NULL'); }
  else { db.exec("UPDATE media_items SET scraped_at = NULL WHERE kind = 'movie' AND tmdb_id IS NULL"); db.exec('UPDATE media_shows SET scraped_at = NULL WHERE tmdb_id IS NULL'); }
  return scan();
}

// ---- copy a folder in, keeping only the right kind of files (+ subtitles/info/posters for videos) ----
async function copyIn(srcPath, dest, libKind) {
  const want = U.wants(libKind);
  const side = (n) => libKind !== 'photos' && (U.SUB_EXT.has(U.ext(n)) || /\.(nfo)$/i.test(n) || /^(poster|folder|fanart|backdrop|cover)\.(jpe?g|png|webp)$/i.test(n) || /-(poster|fanart)\.(jpe?g|png|webp)$/i.test(n));
  const list = walk(srcPath, (n) => want(n) || side(n));
  state.copy = { from: srcPath, to: dest, files: list.length, done: 0, bytes: list.reduce((a, f) => a + f.size, 0), copied: 0, running: true, error: null };
  try {
    for (const f of list) {
      const to = path.join(dest, f.rel);
      fs.mkdirSync(path.dirname(to), { recursive: true });
      let skip = false; try { skip = fs.statSync(to).size === f.size; } catch {}
      if (!skip) { await fs.promises.copyFile(f.path, to + '.part'); fs.renameSync(to + '.part', to); }
      state.copy.done++; state.copy.copied += f.size;
    }
  } catch (e) { state.copy.error = e.message; }
  state.copy.running = false;
}

// ---- watch local folders for new files ----
const watchers = new Map();
let watchT;
function watch() {
  const want = new Set(db.prepare("SELECT path FROM media_sources WHERE mode != 'cloud'").all().map((r) => r.path));
  for (const [p, w] of watchers) if (!want.has(p)) { w.close(); watchers.delete(p); }
  for (const p of want) {
    if (watchers.has(p) || !fs.existsSync(p)) continue;
    try {
      const w = fs.watch(p, { recursive: true }, (ev, f) => {
        if (!f || !(U.isVideo(f) || U.isPhoto(f))) return;
        clearTimeout(watchT); watchT = setTimeout(() => scan(), 6000);
      });
      w.on('error', () => { w.close(); watchers.delete(p); });
      watchers.set(p, w);
    } catch {}
  }
}

module.exports = { scan, state, rescrape, copyIn, watch, walk, markDuplicates };
