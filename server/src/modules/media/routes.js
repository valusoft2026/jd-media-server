// Videos & Photos API
const fs = require('fs');
const path = require('path');
const express = require('express');
const { db } = require('./db');
const { getSetting, setSetting } = require('../../core/db');
const config = require('../../core/config');
const auth = require('../../core/auth');
const U = require('./util');
const meta = require('./meta');
const scanner = require('./scanner');
const stream = require('./stream');
const cloud = require('./cloud');

const optimize = require('./optimize');
const r = express.Router();
const json = express.json();
const admin = auth.requireAdmin;
const KINDS = { movies: 'Movies', tv: 'TV Shows', home: 'Home Videos', other: 'Other videos', photos: 'Photos' };

// ---------- helpers ----------
const artUrl = (type, id, kind, has) => (has ? `/api/media/${type}/${id}/art?kind=${kind}` : null);
function artPath(ref) {
  if (!ref) return null;
  if (ref.startsWith('cache:')) { const [dir, file] = ref.slice(6).split('/'); return U.cacheFile(dir, file); }
  return ref;
}
const userRow = (uid, id) => db.prepare('SELECT position, watched, favorite FROM user_media WHERE user_id = ? AND item_id = ?').get(uid, id) || { position: 0, watched: 0, favorite: 0 };
function itemCard(it, uid) {
  const u = userRow(uid, it.id);
  return {
    id: it.id, kind: it.kind, title: it.title, year: it.year, library: it.library_id, show: it.show_id, season: it.season, episode: it.episode,
    duration: it.duration, rating: it.rating, genres: it.genres, taken: it.taken_at,
    poster: artUrl('items', it.id, 'poster', it.poster), backdrop: artUrl('items', it.id, 'backdrop', it.backdrop), thumb: artUrl('items', it.id, 'thumb', it.thumb),
    progress: it.duration && u.position ? Math.min(1, u.position / it.duration) : 0, position: u.position, watched: !!u.watched, favorite: !!u.favorite,
    hd: it.height >= 2000 ? '4K' : it.height >= 1000 ? 'HD' : null
  };
}
function showCard(s, uid) {
  const n = db.prepare('SELECT COUNT(*) n FROM media_items WHERE show_id = ? AND dup_of IS NULL').get(s.id).n;
  const w = db.prepare('SELECT COUNT(*) n FROM media_items i JOIN user_media u ON u.item_id = i.id AND u.user_id = ? AND u.watched = 1 WHERE i.show_id = ? AND i.dup_of IS NULL').get(uid, s.id).n;
  return { id: s.id, type: 'show', title: s.title, year: s.year, library: s.library_id, genres: s.genres, rating: s.rating, episodes: n, unwatched: n - w, poster: artUrl('shows', s.id, 'poster', s.poster), backdrop: artUrl('shows', s.id, 'backdrop', s.backdrop) };
}
const tagFilter = `(EXISTS(SELECT 1 FROM media_tags t WHERE t.item_id = i.id AND t.tag = ?) OR EXISTS(SELECT 1 FROM media_tags t WHERE t.show_id = i.show_id AND t.tag = ?) OR EXISTS(SELECT 1 FROM media_sources s, json_each(COALESCE(s.tags,'[]')) j WHERE s.id = i.source_id AND j.value = ? COLLATE NOCASE))`;
const getItem = (id) => db.prepare('SELECT * FROM media_items WHERE id = ?').get(Number(id));

// ---------- libraries & folders ----------
r.get('/libraries', (req, res) => {
  const libs = db.prepare('SELECT * FROM media_libraries ORDER BY sort, id').all();
  res.json(libs.map((l) => ({
    ...l, kindName: KINDS[l.kind],
    count: l.kind === 'tv' ? db.prepare('SELECT COUNT(*) n FROM media_shows WHERE library_id = ?').get(l.id).n : db.prepare('SELECT COUNT(*) n FROM media_items WHERE library_id = ? AND dup_of IS NULL').get(l.id).n,
    sources: db.prepare('SELECT id, path, mode, remote, tags, status FROM media_sources WHERE library_id = ?').all(l.id).map((s) => ({ ...s, tags: JSON.parse(s.tags || '[]'), files: db.prepare('SELECT COUNT(*) n FROM media_items WHERE source_id = ?').get(s.id).n }))
  })));
});
r.post('/libraries', admin, json, (req, res) => {
  const b = req.body || {};
  if (!KINDS[b.kind]) return res.status(400).json({ error: 'Pick a library type' });
  const have = require('./onelib').single(b.kind);          // there is only one Movies, one TV, one Home videos, one Photos
  if (have) return res.json({ id: have.id, existing: true });
  const name = String(b.name || KINDS[b.kind]).trim().slice(0, 60);
  const id = Number(db.prepare('INSERT INTO media_libraries(name, kind, sort, created_at) VALUES(?,?,?,?)').run(name, b.kind, Date.now() % 1e6, Date.now()).lastInsertRowid);
  res.json({ id });
});
r.put('/libraries/:id', admin, json, (req, res) => {
  const b = req.body || {};
  if (b.name) db.prepare('UPDATE media_libraries SET name = ? WHERE id = ?').run(String(b.name).slice(0, 60), Number(req.params.id));
  res.json({ ok: true });
});
r.delete('/libraries/:id', admin, (req, res) => { db.prepare('DELETE FROM media_libraries WHERE id = ?').run(Number(req.params.id)); res.json({ ok: true }); });

const inside = (p, root) => p === root || p.startsWith(root.endsWith(path.sep) ? root : root + path.sep);
const allowed = (p) => config.BROWSE_ROOTS.some((x) => inside(p, x)) || inside(p, U.mediaFolder());
function countTypes(dir, budget = { n: 4000 }) {
  const c = { videos: 0, photos: 0 };
  const go = (d, depth) => {
    if (depth > 6 || budget.n <= 0) return;
    let ents; try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      if (budget.n-- <= 0) return;
      if (e.name.startsWith('.') || e.name === '_JD') continue;
      if (e.isDirectory()) go(path.join(d, e.name), depth + 1);
      else if (U.isVideo(e.name)) c.videos++;
      else if (U.isPhoto(e.name)) c.photos++;
    }
  };
  go(dir, 0);
  c.more = budget.n <= 0;
  return c;
}
r.get('/browse', admin, (req, res) => {
  const p = String(req.query.path || '');
  if (!p) return res.json({ path: '', parent: null, dirs: [...require('../../core/drives').drives(config.BROWSE_ROOTS), ...[...new Set([...config.BROWSE_ROOTS, U.mediaFolder()])].filter((x) => { try { return fs.statSync(x).isDirectory(); } catch { return false; } }).map((x) => ({ name: x === '/host' ? 'Whole server (read-only)' : x, path: x }))] });
  const abs = path.resolve(p);
  if (!allowed(abs)) return res.status(400).json({ error: 'That folder is outside the places JD can see' });
  let ents; try { ents = fs.readdirSync(abs, { withFileTypes: true }); } catch (e) { return res.status(400).json({ error: e.message }); }
  const dirs = ents.filter((e) => !e.name.startsWith('.') && e.name !== '_JD' && (e.isDirectory() || e.isSymbolicLink())).map((e) => ({ name: e.name, path: path.join(abs, e.name) })).filter((d) => { try { return fs.statSync(d.path).isDirectory(); } catch { return false; } }).sort((a, b) => a.name.localeCompare(b.name));
  const parent = config.BROWSE_ROOTS.includes(abs) ? '' : path.dirname(abs);
  res.json({ path: abs, parent, dirs, counts: countTypes(abs) });
});
r.post('/libraries/:id/sources', admin, json, async (req, res) => {
  const lib = db.prepare('SELECT * FROM media_libraries WHERE id = ?').get(Number(req.params.id));
  if (!lib) return res.status(404).end();
  const b = req.body || {};
  const tags = JSON.stringify((Array.isArray(b.tags) ? b.tags : String(b.tags || '').split(',')).map((t) => String(t).trim()).filter(Boolean).slice(0, 20));
  try {
    if (b.cloud) {
      const { remote, path: rp = '' } = b.cloud;
      if (!(await cloud.remotes()).some((x) => x.name === remote)) throw new Error('That cloud account is not connected');
      if (b.copy) {
        const dest = path.join(U.mediaFolder(), lib.name.replace(/[\\/:*?"<>|]/g, '_'), `${remote} ${path.basename(rp) || ''}`.trim());
        db.prepare('INSERT OR IGNORE INTO media_sources(library_id, path, mode, tags, added_at) VALUES(?,?,?,?,?)').run(lib.id, dest, 'copy', tags, Date.now());
        scanner.state.copy = { from: `${remote}:${rp}`, to: dest, running: true, line: '' };
        cloud.copyTo(remote, rp, dest, lib.kind === 'photos' ? U.PHOTO_EXT : U.VIDEO_EXT).then((st) => { scanner.state.copy = { ...scanner.state.copy, running: false, error: st.error }; scanner.scan(); scanner.watch(); });
        const tick = setInterval(() => { const st = cloud.copies.get(dest); if (!st) return; scanner.state.copy.line = st.line; if (!st.running) clearInterval(tick); }, 2000);
        return res.json({ ok: true, copying: true });
      }
      db.prepare('INSERT OR IGNORE INTO media_sources(library_id, path, mode, remote, tags, added_at) VALUES(?,?,?,?,?,?)').run(lib.id, rp, 'cloud', remote, tags, Date.now());
      scanner.scan();
      return res.json({ ok: true });
    }
    const abs = path.resolve(String(b.path || ''));
    if (!b.path || !allowed(abs) || !fs.statSync(abs).isDirectory()) throw new Error('Pick a folder');
    if (b.copy) {
      const dest = path.join(U.mediaFolder(), lib.name.replace(/[\\/:*?"<>|]/g, '_'), path.basename(abs));
      if (inside(abs, dest) || inside(dest, abs)) throw new Error('That folder is already inside JD’s media folder');
      db.prepare('INSERT OR IGNORE INTO media_sources(library_id, path, mode, tags, added_at) VALUES(?,?,?,?,?)').run(lib.id, dest, 'copy', tags, Date.now());
      scanner.copyIn(abs, dest, lib.kind).then(() => { scanner.scan(); scanner.watch(); });
      return res.json({ ok: true, copying: true });
    }
    db.prepare('INSERT OR IGNORE INTO media_sources(library_id, path, mode, tags, added_at) VALUES(?,?,?,?,?)').run(lib.id, abs, 'link', tags, Date.now());
    scanner.scan().then(() => scanner.watch());
    res.json({ ok: true });
  } catch (e) { res.status(400).json({ error: e.message }); }
});
r.put('/sources/:id', admin, json, (req, res) => {
  const b = req.body || {};
  if (b.tags !== undefined) db.prepare('UPDATE media_sources SET tags = ? WHERE id = ?').run(JSON.stringify((Array.isArray(b.tags) ? b.tags : String(b.tags).split(',')).map((t) => String(t).trim()).filter(Boolean)), Number(req.params.id));
  res.json({ ok: true });
});
r.delete('/sources/:id', admin, (req, res) => { db.prepare('DELETE FROM media_sources WHERE id = ?').run(Number(req.params.id)); db.exec('DELETE FROM media_shows WHERE id NOT IN (SELECT DISTINCT show_id FROM media_items WHERE show_id IS NOT NULL)'); scanner.watch(); res.json({ ok: true }); });

// ---------- status & settings ----------
r.get('/status', async (req, res) => res.json({
  scan: { ...scanner.state }, streams: [...stream.active.values()].map((s) => ({ user: s.user, item: s.item, mode: s.mode, since: s.started })),
  optimize: { ...optimize.state, todo: optimize.countTodo(), mode: optimize.mode() },
  gpu: !!U.VAAPI_DEV, rclone: await cloud.hasRclone(), tmdb: !!meta.tmdbKey(), mediaFolder: U.mediaFolder()
}));
r.post('/scan', admin, (req, res) => { scanner.scan(); res.json({ ok: true }); });
r.get('/optimize', admin, (req, res) => res.json({ mode: optimize.mode(), ...optimize.state, todo: optimize.countTodo(), usage: optimize.usage(), failedN: db.prepare("SELECT COUNT(*) n FROM media_items WHERE opt_state = 'failed'").get().n }));
r.put('/optimize', admin, json, (req, res) => { const m = String(req.body?.mode || ''); if (['anytime', 'night', 'off'].includes(m)) { setSetting('optimizeMode', m); if (m === 'off') optimize.pause(); else optimize.kick(); } res.json({ ok: true }); });
r.post('/optimize/clear', admin, (req, res) => { optimize.clearAll(); res.json({ ok: true }); });
r.post('/optimize/retry', admin, (req, res) => { optimize.retryFailed(); res.json({ ok: true }); });
r.post('/rescrape', admin, json, (req, res) => { scanner.rescrape(!!req.body?.all); res.json({ ok: true }); });
r.get('/settings', admin, (req, res) => res.json({ tmdbKey: meta.tmdbKey() ? '••••' + meta.tmdbKey().slice(-4) : '', tmdbLang: getSetting('tmdbLang', 'en-US'), mediaFolder: U.mediaFolder() }));
r.put('/settings', admin, json, async (req, res) => {
  const b = req.body || {};
  if (b.tmdbKey !== undefined) {
    const k = String(b.tmdbKey).trim();
    if (k) {
      let ok = false; try { ok = await meta.testKey(k); } catch {}
      if (!ok) return res.status(400).json({ error: 'TMDB did not accept that key. Copy the "API Key" or the "API Read Access Token" from themoviedb.org → Settings → API.' });
    }
    setSetting('tmdbKey', k);
    if (k) scanner.rescrape(false);
  }
  if (b.tmdbLang) setSetting('tmdbLang', String(b.tmdbLang).slice(0, 10));
  if (b.mediaFolder) { const p = path.resolve(String(b.mediaFolder)); if (!config.BROWSE_ROOTS.some((x) => inside(p, x))) return res.status(400).json({ error: 'Pick a folder JD can see' }); U.setMediaFolder(p); }
  res.json({ ok: true });
});

// ---------- browsing ----------
r.get('/home', (req, res) => {
  const uid = req.user.id;
  const cont = db.prepare(`SELECT i.* FROM media_items i JOIN user_media u ON u.item_id = i.id AND u.user_id = ? WHERE i.kind != 'photo' AND u.watched = 0 AND u.position > 30 AND i.dup_of IS NULL ORDER BY u.updated_at DESC LIMIT 20`).all(uid);
  // next episode of shows you're watching
  const lastEps = db.prepare(`SELECT i.show_id, i.season, i.episode, MAX(u.updated_at) t FROM media_items i JOIN user_media u ON u.item_id = i.id AND u.user_id = ? AND u.watched = 1 WHERE i.show_id IS NOT NULL GROUP BY i.show_id ORDER BY t DESC LIMIT 20`).all(uid);
  const nextUp = [];
  for (const l of lastEps) {
    const w = db.prepare(`SELECT season, episode FROM media_items i JOIN user_media u ON u.item_id = i.id AND u.user_id = ? AND u.watched = 1 WHERE i.show_id = ? ORDER BY season DESC, episode DESC LIMIT 1`).get(uid, l.show_id);
    const n = db.prepare(`SELECT * FROM media_items WHERE show_id = ? AND dup_of IS NULL AND (season > ? OR (season = ? AND episode > ?)) ORDER BY season, episode LIMIT 1`).get(l.show_id, w.season, w.season, w.episode);
    if (n && !cont.some((c) => c.id === n.id)) nextUp.push(n);
  }
  const libs = db.prepare("SELECT * FROM media_libraries WHERE kind != 'photos' ORDER BY sort, id").all();
  const rows = [];
  for (const l of libs) {
    if (l.kind === 'tv') {
      const shows = db.prepare(`SELECT s.*, MAX(i.added_at) a FROM media_shows s JOIN media_items i ON i.show_id = s.id WHERE s.library_id = ? GROUP BY s.id ORDER BY a DESC LIMIT 24`).all(l.id);
      if (shows.length) rows.push({ title: `New in ${l.name}`, library: l.id, kind: l.kind, items: shows.map((s) => showCard(s, uid)) });
    } else {
      const items = db.prepare(`SELECT * FROM media_items WHERE library_id = ? AND dup_of IS NULL ORDER BY ${l.kind === 'home' ? 'COALESCE(taken_at, mtime)' : 'added_at'} DESC LIMIT 24`).all(l.id);
      if (items.length) rows.push({ title: l.kind === 'home' ? `Latest ${l.name}` : `New in ${l.name}`, library: l.id, kind: l.kind, items: items.map((i) => itemCard(i, uid)) });
    }
  }
  const tags = db.prepare(`SELECT tag, COUNT(*) n FROM (SELECT t.tag FROM media_tags t UNION ALL SELECT j.value FROM media_sources s, json_each(COALESCE(s.tags,'[]')) j) GROUP BY tag COLLATE NOCASE ORDER BY n DESC LIMIT 30`).all();
  const hero = db.prepare("SELECT * FROM media_items WHERE kind = 'movie' AND backdrop IS NOT NULL AND dup_of IS NULL ORDER BY RANDOM() LIMIT 6").all();
  res.json({ continue: cont.map((i) => itemCard(i, uid)), nextUp: nextUp.slice(0, 20).map((i) => itemCard(i, uid)), rows, tags, hero: hero.map((i) => ({ ...itemCard(i, uid), overview: i.overview })), libraries: libs.map((l) => ({ id: l.id, name: l.name, kind: l.kind, count: l.kind === 'tv' ? db.prepare('SELECT COUNT(*) n FROM media_shows WHERE library_id = ?').get(l.id).n : db.prepare("SELECT COUNT(*) n FROM media_items WHERE library_id = ? AND dup_of IS NULL AND kind != 'photo'").get(l.id).n })) });
});
r.get('/items', (req, res) => {
  const where = ["i.kind != 'photo'", 'i.dup_of IS NULL'], args = [];
  const qp = req.query;
  if (qp.library) { where.push('i.library_id = ?'); args.push(Number(qp.library)); }
  if (qp.kind) { where.push('i.kind = ?'); args.push(String(qp.kind)); }
  if (!qp.kind && !qp.library) where.push("i.kind IN ('movie','video')");
  if (qp.q) { where.push('(i.title LIKE ? OR i.overview LIKE ?)'); args.push(`%${qp.q}%`, `%${qp.q}%`); }
  if (qp.genre) { where.push('i.genres LIKE ?'); args.push(`%${qp.genre}%`); }
  if (qp.tag) { where.push(tagFilter); args.push(qp.tag, qp.tag, qp.tag); }
  if (qp.year) { where.push('(i.year = ? OR strftime(\'%Y\', COALESCE(i.taken_at, i.mtime) / 1000, \'unixepoch\') = ?)'); args.push(Number(qp.year), String(qp.year)); }
  if (qp.fav === '1') { where.push('i.id IN (SELECT item_id FROM user_media WHERE user_id = ? AND favorite = 1)'); args.push(req.user.id); }
  if (qp.unwatched === '1') { where.push('i.id NOT IN (SELECT item_id FROM user_media WHERE user_id = ? AND watched = 1)'); args.push(req.user.id); }
  const order = { added: 'i.added_at DESC', year: 'i.year DESC, i.sort_title', rating: 'i.rating DESC', date: 'COALESCE(i.taken_at, i.mtime) DESC', title: 'i.sort_title' }[qp.sort] || 'i.sort_title';
  const limit = Math.min(2000, Number(qp.limit) || 500);
  res.json(db.prepare(`SELECT i.* FROM media_items i WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT ${limit}`).all(...args).map((i) => itemCard(i, req.user.id)));
});
// Browse a library by its folders: ?library=ID&dir=<sourceId>/<sub/dir>
r.get('/folders', (req, res) => {
  const lib = Number(req.query.library);
  const sources = db.prepare('SELECT * FROM media_sources WHERE library_id = ? ORDER BY id').all(lib);
  const order = { added: 'i.added_at DESC', year: 'i.year DESC, i.sort_title', rating: 'i.rating DESC', date: 'COALESCE(i.taken_at, i.mtime) DESC', title: 'i.sort_title' }[req.query.sort] || 'i.sort_title';
  const items = db.prepare(`SELECT i.* FROM media_items i WHERE i.library_id = ? AND i.kind != 'photo' AND i.dup_of IS NULL ORDER BY ${order}`).all(lib);
  const base = (p) => String(p).replace(/\/+$/, '').split(/[\/:]/).pop() || p;
  const rel = (it) => {
    const src = sources.find((x) => x.id === it.source_id);
    let root = src ? (src.mode === 'cloud' ? `${src.remote}:${src.path || ''}` : src.path) : '';
    root = root.replace(/\/+$/, '');
    const p = String(it.path);
    if (root && p.startsWith(root + '/')) return p.slice(root.length + 1);
    if (root && p.startsWith(root)) return p.slice(root.length).replace(/^\/+/, '');
    return p.split('/').pop();
  };
  const dir = String(req.query.dir || '');
  const one = sources.length === 1;
  // a few pictures from across the folder, for the 3D folders
  const peek = (l) => [...new Set([l[0], l[Math.floor(l.length / 2)], l[l.length - 1]])].filter(Boolean).map((i) => itemCard(i, req.user.id).thumb).filter(Boolean);
  // top level with several folders added: one folder card per added folder
  if (!dir && !one) {
    const folders = sources.map((src) => {
      const mine = items.filter((it) => it.source_id === src.id);
      return { name: base(src.mode === 'cloud' ? `${src.remote}:${src.path || ''}` : src.path), dir: `${src.id}/`, count: mine.length, thumb: mine[0] ? itemCard(mine[0], req.user.id).thumb : null, thumbs: peek(mine) };
    }).filter((f) => f.count);
    return res.json({ path: [], folders, items: [] });
  }
  const [sidRaw, ...restParts] = (dir || `${sources[0] ? sources[0].id : 0}/`).split('/');
  const sid = Number(sidRaw), sub = restParts.join('/').replace(/^\/+|\/+$/g, '');
  const src = sources.find((x) => x.id === sid);
  if (!src) return res.json({ path: [], folders: [], items: [] });
  const pre = sub ? sub + '/' : '';
  const folders = new Map(), here = [];
  for (const it of items) {
    if (it.source_id !== sid) continue;
    const r_ = rel(it);
    if (!r_.startsWith(pre)) continue;
    const rest = r_.slice(pre.length);
    const k = rest.indexOf('/');
    if (k < 0) { here.push(it); continue; }
    const name = rest.slice(0, k);
    const f = folders.get(name) || { name, dir: `${sid}/${pre}${name}`, count: 0, first: it, all: [] };
    f.count++; f.all.push(it); folders.set(name, f);
  }
  const crumbs = [];
  if (!one) crumbs.push({ name: base(src.mode === 'cloud' ? `${src.remote}:${src.path || ''}` : src.path), dir: `${sid}/` });
  let acc = '';
  for (const part of sub ? sub.split('/') : []) { acc = acc ? `${acc}/${part}` : part; crumbs.push({ name: part, dir: `${sid}/${acc}` }); }
  res.json({
    path: crumbs,
    folders: [...folders.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })).map((f) => ({ name: f.name, dir: f.dir, count: f.count, thumb: itemCard(f.first, req.user.id).thumb, thumbs: peek(f.all) })),
    items: here.map((i) => itemCard(i, req.user.id))
  });
});
// One "My list" across Media: favorite videos, favorite Live TV channels, streaming watchlist
r.get('/mylist', (req, res) => {
  const uid = req.user.id;
  const items = db.prepare("SELECT i.* FROM media_items i JOIN user_media u ON u.item_id = i.id AND u.user_id = ? AND u.favorite = 1 WHERE i.kind != 'photo' AND i.dup_of IS NULL ORDER BY u.updated_at DESC LIMIT 60").all(uid).map((i) => itemCard(i, uid));
  let channels = [];
  try { channels = db.prepare('SELECT c.id, c.name, c.logo, c.number FROM tv_channels c JOIN user_tv u ON u.channel_id = c.id AND u.user_id = ? AND u.favorite = 1 JOIN tv_sources s ON s.id = c.source_id AND s.enabled = 1 WHERE COALESCE(c.dead,0) = 0 ORDER BY c.number, c.name LIMIT 60').all(uid); } catch {}
  let watchlist = [];
  try { watchlist = db.prepare('SELECT tmdb_type type, tmdb_id id, title, poster, year FROM watchlist WHERE user_id = ? ORDER BY added_at DESC LIMIT 60').all(uid); } catch {}
  res.json({ items, channels, watchlist });
});
r.get('/shows', (req, res) => {
  const where = [], args = [];
  if (req.query.library) { where.push('library_id = ?'); args.push(Number(req.query.library)); }
  if (req.query.q) { where.push('title LIKE ?'); args.push(`%${req.query.q}%`); }
  if (req.query.genre) { where.push('genres LIKE ?'); args.push(`%${req.query.genre}%`); }
  if (req.query.tag) { where.push('(EXISTS(SELECT 1 FROM media_tags t WHERE t.show_id = media_shows.id AND t.tag = ?) OR EXISTS(SELECT 1 FROM media_items i WHERE i.show_id = media_shows.id AND ' + tagFilter + '))'); args.push(req.query.tag, req.query.tag, req.query.tag, req.query.tag); }
  res.json(db.prepare(`SELECT * FROM media_shows ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY sort_title`).all(...args).map((s) => showCard(s, req.user.id)));
});
r.get('/genres', (req, res) => {
  const rows = db.prepare(`SELECT genres FROM media_items WHERE genres IS NOT NULL ${req.query.library ? 'AND library_id = ' + Number(req.query.library) : ''} UNION ALL SELECT genres FROM media_shows WHERE genres IS NOT NULL ${req.query.library ? 'AND library_id = ' + Number(req.query.library) : ''}`).all();
  const n = {};
  for (const r_ of rows) for (const g of r_.genres.split(',').map((x) => x.trim()).filter(Boolean)) n[g] = (n[g] || 0) + 1;
  const lib = req.query.library ? ' AND library_id = ' + Number(req.query.library) : '';
  const artFor = (g) => {
    const i = db.prepare(`SELECT id, poster, backdrop FROM media_items WHERE genres LIKE ? AND (backdrop IS NOT NULL OR poster IS NOT NULL) AND dup_of IS NULL${lib} ORDER BY rating DESC LIMIT 1`).get(`%${g}%`);
    if (i) return i.backdrop ? artUrl('items', i.id, 'backdrop', i.backdrop) : artUrl('items', i.id, 'poster', i.poster);
    const sh = db.prepare(`SELECT id, poster, backdrop FROM media_shows WHERE genres LIKE ? AND (backdrop IS NOT NULL OR poster IS NOT NULL)${lib} ORDER BY rating DESC LIMIT 1`).get(`%${g}%`);
    return sh ? (sh.backdrop ? artUrl('shows', sh.id, 'backdrop', sh.backdrop) : artUrl('shows', sh.id, 'poster', sh.poster)) : null;
  };
  res.json(Object.entries(n).sort((a, b) => b[1] - a[1]).map(([name, count], k) => ({ name, count, art: k < 24 ? artFor(name) : null })));
});
r.get('/tags', (req, res) => res.json(db.prepare(`SELECT tag, COUNT(*) n FROM (SELECT t.tag FROM media_tags t UNION ALL SELECT j.value FROM media_sources s, json_each(COALESCE(s.tags,'[]')) j) GROUP BY tag COLLATE NOCASE ORDER BY tag`).all()));
r.get('/shows/:id', (req, res) => {
  const s = db.prepare('SELECT * FROM media_shows WHERE id = ?').get(Number(req.params.id));
  if (!s) return res.status(404).end();
  const eps = db.prepare('SELECT * FROM media_items WHERE show_id = ? AND dup_of IS NULL ORDER BY season, episode').all(s.id).map((e) => ({ ...itemCard(e, req.user.id), overview: e.overview }));
  const next = eps.find((e) => !e.watched && e.progress > 0) || eps.find((e) => !e.watched) || eps[0];
  const tags = db.prepare('SELECT tag FROM media_tags WHERE show_id = ?').all(s.id).map((t) => t.tag);
  res.json({ ...showCard(s, req.user.id), overview: s.overview, extra: JSON.parse(s.extra || '{}'), tmdb: s.tmdb_id, tags, seasons: [...new Set(eps.map((e) => e.season))], episodes: eps, next: next ? next.id : null });
});
r.get('/items/:id', (req, res) => {
  const it = getItem(req.params.id);
  if (!it) return res.status(404).end();
  const others = db.prepare('SELECT i.path, s.mode, s.status FROM media_items i LEFT JOIN media_sources s ON s.id = i.source_id WHERE i.fp = ? AND i.id != ?').all(it.fp || '-', it.id);
  const tags = db.prepare('SELECT tag FROM media_tags WHERE item_id = ?').all(it.id).map((t) => t.tag);
  const srcTags = JSON.parse(db.prepare('SELECT tags FROM media_sources WHERE id = ?').get(it.source_id)?.tags || '[]');
  let next = null;
  if (it.show_id) next = db.prepare('SELECT id, title, season, episode FROM media_items WHERE show_id = ? AND dup_of IS NULL AND (season > ? OR (season = ? AND episode > ?)) ORDER BY season, episode LIMIT 1').get(it.show_id, it.season, it.season, it.episode) || null;
  const show = it.show_id ? db.prepare('SELECT id, title FROM media_shows WHERE id = ?').get(it.show_id) : null;
  res.json({ ...itemCard(it, req.user.id), overview: it.overview, extra: JSON.parse(it.extra || '{}'), tmdb: it.tmdb_id, file: it.file_name, size: it.size, width: it.width, height: it.height, vcodec: it.vcodec, acodec: it.acodec, subs: stream.subList(it), audios: JSON.parse(it.probe || '{}').audios || [], tags, folderTags: srcTags, alsoAt: others.map((o) => o.path), next, showInfo: show, isAdmin: req.user.role === 'admin' });
});
r.put('/items/:id/info', admin, json, async (req, res) => {
  const it = getItem(req.params.id);
  if (!it) return res.status(404).end();
  const b = req.body || {};
  const ed = JSON.parse(it.edited || '{}');
  const o = {};
  for (const k of ['title', 'year', 'overview']) if (b[k] !== undefined) { o[k] = k === 'year' ? (Number(b[k]) || null) : String(b[k]); ed[k] = 1; }
  if (o.title) o.sort_title = U.sortTitle(o.title);
  if (b.tmdb !== undefined) { o.tmdb_id = Number(b.tmdb) || null; o.scraped_at = null; }
  const keys = Object.keys(o);
  if (keys.length) db.prepare(`UPDATE media_items SET ${keys.map((k) => k + ' = ?').join(', ')}, edited = ? WHERE id = ?`).run(...keys.map((k) => o[k]), JSON.stringify(ed), it.id);
  if (b.tmdb !== undefined && it.kind === 'movie') await meta.scrapeMovie(getItem(it.id)).catch(() => {});
  res.json(itemCard(getItem(it.id), req.user.id));
});
r.put('/shows/:id/info', admin, json, async (req, res) => {
  const s = db.prepare('SELECT * FROM media_shows WHERE id = ?').get(Number(req.params.id));
  if (!s) return res.status(404).end();
  const b = req.body || {};
  if (b.title) db.prepare('UPDATE media_shows SET title = ?, sort_title = ? WHERE id = ?').run(String(b.title), U.sortTitle(b.title), s.id);
  if (b.tmdb !== undefined) { db.prepare('UPDATE media_shows SET tmdb_id = ?, scraped_at = NULL WHERE id = ?').run(Number(b.tmdb) || null, s.id); await meta.scrapeShow(db.prepare('SELECT * FROM media_shows WHERE id = ?').get(s.id)).catch(() => {}); }
  res.json({ ok: true });
});
const setTags = (col, id, tags) => {
  db.prepare(`DELETE FROM media_tags WHERE ${col} = ?`).run(id);
  const ins = db.prepare(`INSERT INTO media_tags(${col}, tag) VALUES(?, ?)`);
  for (const t of [...new Set((tags || []).map((x) => String(x).trim()).filter(Boolean))].slice(0, 30)) ins.run(id, t);
};
r.put('/items/:id/tags', json, (req, res) => { setTags('item_id', Number(req.params.id), req.body?.tags); res.json({ ok: true }); });
r.put('/shows/:id/tags', json, (req, res) => { setTags('show_id', Number(req.params.id), req.body?.tags); res.json({ ok: true }); });

// ---------- per-user state ----------
const upsertUser = (uid, id, o) => {
  db.prepare('INSERT INTO user_media(user_id, item_id, updated_at) VALUES(?,?,?) ON CONFLICT DO NOTHING').run(uid, id, Date.now());
  const keys = Object.keys(o);
  db.prepare(`UPDATE user_media SET ${keys.map((k) => k + ' = ?').join(', ')}, updated_at = ? WHERE user_id = ? AND item_id = ?`).run(...keys.map((k) => o[k]), Date.now(), uid, id);
};
r.post('/items/:id/progress', json, (req, res) => {
  const it = getItem(req.params.id);
  if (!it) return res.status(404).end();
  const pos = Math.max(0, Number(req.body?.position) || 0);
  const dur = it.duration || Number(req.body?.duration) || 0;
  const done = dur && (pos > dur * 0.92 || dur - pos < 120 && dur > 600);
  upsertUser(req.user.id, it.id, done ? { position: 0, watched: 1 } : { position: pos });
  res.json({ watched: !!done });
});
r.post('/items/:id/watched', json, (req, res) => {
  const ids = req.body?.season !== undefined ? db.prepare('SELECT id FROM media_items WHERE show_id = ? AND season = ?').all(Number(req.params.id), Number(req.body.season)).map((x) => x.id) : [Number(req.params.id)];
  for (const id of ids) upsertUser(req.user.id, id, { watched: req.body?.watched === false ? 0 : 1, position: 0 });
  res.json({ ok: true });
});
r.post('/items/:id/favorite', (req, res) => {
  const u = userRow(req.user.id, Number(req.params.id));
  upsertUser(req.user.id, Number(req.params.id), { favorite: u.favorite ? 0 : 1 });
  res.json({ favorite: !u.favorite });
});

// ---------- art, playback ----------
const sendArt = (res, ref) => {
  const f = artPath(ref);
  if (!f || !fs.existsSync(f)) return res.status(404).end();
  res.setHeader('Cache-Control', 'max-age=3600');
  res.sendFile(f, { dotfiles: 'allow' });
};
r.get('/items/:id/art', (req, res) => { const it = getItem(req.params.id); if (!it) return res.status(404).end(); const k = req.query.kind; sendArt(res, k === 'backdrop' ? it.backdrop : k === 'thumb' ? it.thumb : it.poster || it.thumb); });
r.get('/shows/:id/art', (req, res) => { const s = db.prepare('SELECT poster, backdrop FROM media_shows WHERE id = ?').get(Number(req.params.id)); if (!s) return res.status(404).end(); sendArt(res, req.query.kind === 'backdrop' ? s.backdrop : s.poster); });
r.get('/items/:id/playinfo', (req, res) => {
  const it = getItem(req.params.id);
  if (!it) return res.status(404).end();
  const can = { hevc: req.query.hevc === '1', vp9: req.query.vp9 === '1', av1: req.query.av1 === '1', ac3: req.query.ac3 === '1' };
  const pl = req.query.force === '1' ? { mode: 'transcode' } : optimize.ready(it) && stream.plan(it, can).mode !== 'direct' ? { mode: 'direct', copy: true } : stream.plan(it, can);
  const u = userRow(req.user.id, it.id);
  res.json({ id: it.id, title: it.title, mode: pl.mode, duration: it.duration, url: pl.mode === 'direct' ? `/api/media/items/${it.id}/file` : `/api/media/items/${it.id}/stream`, position: u.watched ? 0 : u.position, subs: stream.subList(it), gpu: !!U.VAAPI_DEV && (Number(it.height) || 0) >= 700 });
});
r.get('/items/:id/file', (req, res) => { const it = getItem(req.params.id); if (!it) return res.status(404).end(); stream.sendFile(req, res, it).catch(() => res.status(500).end()); });
r.get('/items/:id/stream', (req, res) => { const it = getItem(req.params.id); if (!it) return res.status(404).end(); stream.sendStream(req, res, it, req.user).catch((e) => { console.warn('[stream]', e.message); res.status(500).end(); }); });
r.get('/items/:id/subs/:sid.vtt', (req, res) => { const it = getItem(req.params.id); if (!it || !/^[ex]\d+$/.test(req.params.sid)) return res.status(404).end(); stream.sendSub(req, res, it, req.params.sid); });

// ================= PHOTOS =================
const P = express.Router();
const photoCard = (p, uid) => ({ id: p.id, w: p.width || 4, h: p.height || 3, t: p.taken_at || p.mtime, fav: !!db.prepare('SELECT favorite FROM user_media WHERE user_id = ? AND item_id = ?').get(uid, p.id)?.favorite, cam: p.camera || null, gps: p.lat != null, name: p.file_name, folder: p.folder });
const photoWhere = (qp, uid) => {
  const where = ["i.kind = 'photo'", 'i.dup_of IS NULL'], args = [];
  if (qp.library) { where.push('i.library_id = ?'); args.push(Number(qp.library)); }
  if (qp.year) { where.push("strftime('%Y', COALESCE(i.taken_at, i.mtime) / 1000, 'unixepoch', 'localtime') = ?"); args.push(String(qp.year)); }
  if (qp.month) { where.push("strftime('%Y-%m', COALESCE(i.taken_at, i.mtime) / 1000, 'unixepoch', 'localtime') = ?"); args.push(String(qp.month)); }
  if (qp.before) { where.push('COALESCE(i.taken_at, i.mtime) < ?'); args.push(Number(qp.before)); }
  if (qp.fav === '1') { where.push('i.id IN (SELECT item_id FROM user_media WHERE user_id = ? AND favorite = 1)'); args.push(uid); }
  if (qp.album) { where.push('i.id IN (SELECT item_id FROM album_items WHERE album_id = ?)'); args.push(Number(qp.album)); }
  if (qp.tag) { where.push(tagFilter); args.push(qp.tag, qp.tag, qp.tag); }
  if (qp.folder !== undefined && qp.source) { where.push("i.source_id = ? AND COALESCE(i.folder, '') = ?"); args.push(Number(qp.source), String(qp.folder)); }
  if (qp.q) { where.push('(i.file_name LIKE ? OR i.folder LIKE ? OR i.camera LIKE ?)'); args.push(`%${qp.q}%`, `%${qp.q}%`, `%${qp.q}%`); }
  if (qp.places === '1') where.push('i.lat IS NOT NULL');
  return { where: where.join(' AND '), args };
};
P.get('/timeline', (req, res) => {
  const { where, args } = photoWhere(req.query, req.user.id);
  const limit = Math.min(1000, Number(req.query.limit) || 300);
  const rows = db.prepare(`SELECT i.* FROM media_items i WHERE ${where} ORDER BY COALESCE(i.taken_at, i.mtime) ${req.query.order === 'asc' ? 'ASC' : 'DESC'}, i.id DESC LIMIT ${limit}`).all(...args);
  res.json({ photos: rows.map((p) => photoCard(p, req.user.id)), more: rows.length === limit, before: rows.length ? (rows[rows.length - 1].taken_at || rows[rows.length - 1].mtime) : null });
});
P.get('/months', (req, res) => {
  const { where, args } = photoWhere({ ...req.query, before: undefined }, req.user.id);
  res.json(db.prepare(`SELECT strftime('%Y-%m', COALESCE(i.taken_at, i.mtime) / 1000, 'unixepoch', 'localtime') ym, COUNT(*) n, MAX(COALESCE(i.taken_at, i.mtime)) last, MIN(i.id) cover FROM media_items i WHERE ${where} GROUP BY ym ORDER BY ym DESC`).all(...args));
});
// Memories: this day in past years + a random "rediscover" set
P.get('/memories', (req, res) => {
  const md = new Date().toISOString().slice(5, 10);
  const yr = new Date().getFullYear();
  const days = db.prepare(`SELECT strftime('%Y', taken_at / 1000, 'unixepoch', 'localtime') y, GROUP_CONCAT(id) ids FROM (SELECT id, taken_at FROM media_items WHERE kind = 'photo' AND dup_of IS NULL AND strftime('%m-%d', taken_at / 1000, 'unixepoch', 'localtime') BETWEEN ? AND ? ORDER BY RANDOM()) GROUP BY y ORDER BY y DESC`)
    .all(md, new Date(Date.now() + 2 * 864e5).toISOString().slice(5, 10)).filter((d) => Number(d.y) < yr);
  const rnd = db.prepare("SELECT id FROM media_items WHERE kind = 'photo' AND dup_of IS NULL ORDER BY RANDOM() LIMIT 24").all().map((x) => x.id);
  res.json({ onThisDay: days.map((d) => ({ year: Number(d.y), ago: yr - Number(d.y), ids: d.ids.split(',').map(Number).slice(0, 40) })), rediscover: rnd });
});
// Folder browser, like Movies & TV: subfolders as tiles (with nested counts) and the photos directly in this folder
P.get('/tree', (req, res) => {
  const rows = db.prepare(`SELECT i.source_id sid, COALESCE(i.folder, '') folder, COUNT(*) n, MIN(i.id) cover, MAX(i.id) last, s.path root, s.mode, s.remote, s.path spath FROM media_items i JOIN media_sources s ON s.id = i.source_id WHERE i.kind = 'photo' AND i.dup_of IS NULL GROUP BY i.source_id, i.folder`).all();
  const name = (r) => String(r.mode === 'cloud' ? `${r.remote}:${r.spath || ''}` : r.root).replace(/\/+$/, '').split('/').pop() || r.root;
  const srcs = [...new Map(rows.map((r) => [r.sid, r])).values()];
  const dir = String(req.query.dir || '');
  if (!dir && srcs.length > 1) {
    return res.json({ path: [], here: null, folders: srcs.map((r) => { const mine = rows.filter((x) => x.sid === r.sid); return { name: name(r), dir: `${r.sid}/`, count: mine.reduce((a, x) => a + x.n, 0), cover: Math.min(...mine.map((x) => x.cover)), covers: [...new Set(mine.flatMap((x) => [x.cover, x.last]))].slice(0, 3) }; }) });
  }
  const [sidRaw, ...rest] = (dir || `${srcs[0]?.sid || 0}/`).split('/');
  const sid = Number(sidRaw), sub = rest.join('/').replace(/^\/+|\/+$/g, '');
  const mine = rows.filter((r) => r.sid === sid);
  if (!mine.length) return res.json({ path: [], here: null, folders: [] });
  const pre = sub ? sub + '/' : '';
  const kids = new Map();
  let here = null;
  for (const r of mine) {
    if (r.folder === sub) { here = { source: sid, folder: sub, count: r.n, covers: [...new Set([r.cover, r.last])] }; continue; }
    if (!r.folder.startsWith(pre) || (sub === '' && r.folder === '')) continue;
    const k = r.folder.slice(pre.length).split('/')[0];
    const f = kids.get(k) || { name: k, dir: `${sid}/${pre}${k}`, count: 0, cover: r.cover, covers: [] };
    f.count += r.n; f.cover = Math.min(f.cover, r.cover); for (const c of [r.cover, r.last]) if (f.covers.length < 3 && !f.covers.includes(c)) f.covers.push(c); kids.set(k, f);
  }
  const crumbs = srcs.length > 1 ? [{ name: name(mine[0]), dir: `${sid}/` }] : [];
  let acc = '';
  for (const part of sub ? sub.split('/') : []) { acc = acc ? `${acc}/${part}` : part; crumbs.push({ name: part, dir: `${sid}/${acc}` }); }
  res.json({ path: crumbs, here, folders: [...kids.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })) });
});
P.get('/folders', (req, res) => res.json(db.prepare(`SELECT i.source_id source, i.folder, COUNT(*) n, MAX(i.taken_at) last, MIN(i.id) cover, s.path root FROM media_items i JOIN media_sources s ON s.id = i.source_id WHERE i.kind = 'photo' AND i.dup_of IS NULL GROUP BY i.source_id, i.folder ORDER BY last DESC`).all()));
P.get('/places', (req, res) => res.json(db.prepare("SELECT id, lat, lon, taken_at t FROM media_items WHERE kind = 'photo' AND dup_of IS NULL AND lat IS NOT NULL ORDER BY taken_at DESC LIMIT 5000").all()));
P.get('/:id/info', (req, res) => {
  const p = getItem(req.params.id);
  if (!p || p.kind !== 'photo') return res.status(404).end();
  const albums = db.prepare('SELECT a.id, a.name FROM albums a JOIN album_items x ON x.album_id = a.id WHERE x.item_id = ?').all(p.id);
  res.json({ ...photoCard(p, req.user.id), path: req.user.role === 'admin' ? p.path : undefined, size: p.size, lat: p.lat, lon: p.lon, albums, tags: db.prepare('SELECT tag FROM media_tags WHERE item_id = ?').all(p.id).map((t) => t.tag) });
});
// Thumbnails: made during indexing, or right now if a photo is shown before indexing reached it.
// Never cache a miss (that's what left broken tiles behind); a photo that can't be read gets a placeholder.
const thumbJobs = new Map();
let thumbBusy = 0; const thumbWait = [];
const thumbSlot = () => (thumbBusy < 3 ? (thumbBusy++, Promise.resolve()) : new Promise((r) => thumbWait.push(r)));
const thumbDone = () => { const n = thumbWait.shift(); if (n) n(); else thumbBusy--; };
const NOTHUMB = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 3"><rect width="4" height="3" fill="#1c2233"/><path d="M1.2 2.1l.6-.7.5.5.4-.3.6.5z" fill="#3a4560"/></svg>';
P.get('/:id/thumb', async (req, res) => {
  let p = getItem(req.params.id);
  if (!p) return res.status(404).end();
  let f = artPath(p.thumb);
  if ((!f || !fs.existsSync(f)) && p.kind === 'photo') {
    if (!thumbJobs.has(p.id)) thumbJobs.set(p.id, thumbSlot().then(() => meta.processPhoto(p)).catch((e) => console.log(`[photos] can't read ${p.file_name}: ${e.message}`)).finally(() => { thumbDone(); thumbJobs.delete(p.id); }));
    await thumbJobs.get(p.id);
    p = getItem(p.id); f = artPath(p.thumb);
  }
  if (f && fs.existsSync(f)) { res.setHeader('Cache-Control', 'max-age=604800'); return res.sendFile(f, { dotfiles: 'allow' }); }
  res.setHeader('Cache-Control', 'no-store');
  res.type('image/svg+xml').send(NOTHUMB);
});
P.get('/:id/view', async (req, res) => {
  const p = getItem(req.params.id);
  if (!p) return res.status(404).end();
  try { const f = await meta.photoPreview(p); if (!f) return stream.sendFile(req, res, p); res.setHeader('Cache-Control', 'max-age=604800'); res.sendFile(f); } catch { res.status(500).end(); }
});
P.get('/:id/original', (req, res) => { const p = getItem(req.params.id); if (!p) return res.status(404).end(); res.setHeader('Content-Disposition', `attachment; filename="${p.file_name.replace(/"/g, '')}"`); stream.sendFile(req, res, p); });
P.post('/:id/favorite', (req, res) => { const u = userRow(req.user.id, Number(req.params.id)); upsertUser(req.user.id, Number(req.params.id), { favorite: u.favorite ? 0 : 1 }); res.json({ favorite: !u.favorite }); });
P.get('/albums', (req, res) => res.json(db.prepare('SELECT a.*, (SELECT COUNT(*) FROM album_items x WHERE x.album_id = a.id) n, COALESCE(a.cover, (SELECT item_id FROM album_items x WHERE x.album_id = a.id ORDER BY added_at LIMIT 1)) cover FROM albums a WHERE a.shared = 1 OR a.owner_id = ? ORDER BY a.created_at DESC').all(req.user.id)));
P.post('/albums', json, (req, res) => {
  const name = String(req.body?.name || '').trim().slice(0, 80);
  if (!name) return res.status(400).json({ error: 'Give the album a name' });
  const id = Number(db.prepare('INSERT INTO albums(name, owner_id, shared, created_at) VALUES(?,?,?,?)').run(name, req.user.id, req.body?.shared === false ? 0 : 1, Date.now()).lastInsertRowid);
  if (Array.isArray(req.body?.items)) { const ins = db.prepare('INSERT OR IGNORE INTO album_items(album_id, item_id, added_at) VALUES(?,?,?)'); for (const i of req.body.items) ins.run(id, Number(i), Date.now()); }
  res.json({ id });
});
P.put('/albums/:id', json, (req, res) => {
  const a = db.prepare('SELECT * FROM albums WHERE id = ?').get(Number(req.params.id));
  if (!a || (a.owner_id !== req.user.id && req.user.role !== 'admin' && !a.shared)) return res.status(404).end();
  const b = req.body || {};
  if (b.name) db.prepare('UPDATE albums SET name = ? WHERE id = ?').run(String(b.name).slice(0, 80), a.id);
  if (b.cover) db.prepare('UPDATE albums SET cover = ? WHERE id = ?').run(Number(b.cover), a.id);
  const ins = db.prepare('INSERT OR IGNORE INTO album_items(album_id, item_id, added_at) VALUES(?,?,?)');
  for (const i of b.add || []) ins.run(a.id, Number(i), Date.now());
  for (const i of b.remove || []) db.prepare('DELETE FROM album_items WHERE album_id = ? AND item_id = ?').run(a.id, Number(i));
  res.json({ ok: true });
});
P.delete('/albums/:id', (req, res) => {
  const a = db.prepare('SELECT * FROM albums WHERE id = ?').get(Number(req.params.id));
  if (!a || (a.owner_id !== req.user.id && req.user.role !== 'admin')) return res.status(404).end();
  db.prepare('DELETE FROM albums WHERE id = ?').run(a.id);
  res.json({ ok: true });
});

// ================= CLOUD ACCOUNTS =================
const C = express.Router();
C.get('/', async (req, res) => res.json({ available: await cloud.hasRclone(), types: Object.entries(cloud.TYPES).map(([id, t]) => ({ id, name: t.name, password: !!t.password })), remotes: await cloud.remotes() }));
C.post('/auth/start', admin, json, async (req, res) => { try { res.json(await cloud.startAuth(req.body?.type, req.body?.name)); } catch (e) { res.status(400).json({ error: e.message }); } });
C.post('/auth/finish', admin, json, async (req, res) => { try { res.json(await cloud.finishAuth(req.body?.name, req.body?.url)); } catch (e) { res.status(400).json({ error: e.message }); } });
C.post('/direct', admin, json, async (req, res) => { try { const b = req.body || {}; res.json(await cloud.addDirect(b.type, b.name, b)); } catch (e) { res.status(400).json({ error: e.message.slice(-300) }); } });
C.delete('/:name', admin, async (req, res) => { try { await cloud.removeRemote(req.params.name); res.json({ ok: true }); } catch (e) { res.status(400).json({ error: e.message }); } });
C.get('/:name/browse', admin, async (req, res) => {
  try {
    const p = String(req.query.path || '').replace(/^\/+/, '');
    const list = await cloud.lsDirs(req.params.name, p);
    res.json({ path: p, dirs: list.filter((x) => x.IsDir).map((x) => ({ name: x.Name, path: p ? `${p}/${x.Name}` : x.Name })), videos: list.filter((x) => !x.IsDir && U.isVideo(x.Name)).length, photos: list.filter((x) => !x.IsDir && U.isPhoto(x.Name)).length });
  } catch (e) { res.status(400).json({ error: e.message.slice(-300) }); }
});

module.exports = { router: r, photos: P, cloud: C };
