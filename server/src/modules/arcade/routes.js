const fs = require('fs');
const path = require('path');
const express = require('express');
const config = require('../../core/config');
const { db, getSetting, setSetting } = require('../../core/db');
const { requireAdmin } = require('../../core/auth');
const { SYSTEMS, BY_ID } = require('./systems');
const { detectSystem } = require('./detect');
const scanner = require('./scanner');
const scraper = require('./scraper');
const locations = require('./locations');
const bundle = require('./bundle');
const art = require('./art');

const r = express.Router();
const raw = express.raw({ type: '*/*', limit: '1gb' });
const json = express.json();

function biosStatus(s) {
  if (!s.bios) return null;
  const files = s.bios.map((b) => ({ ...b, present: fs.existsSync(path.join(config.dirs.bios, b.file)) }));
  return { files, ok: !s.bios.some((b) => b.required) || files.some((f) => f.present) };
}
// state = the web player's save, native = the TV app's own emulator, sram = the game's battery save (TV app)
const SAVES = { state: 'state.bin', shot: 'shot.png', native: 'native.bin', sram: 'sram.bin' };
const saveDir = (uid, gid) => path.join(config.dirs.saves, String(uid), String(gid));

// Genre families used for categories ("Shoot'em Up" + "Shooter" -> Shooter, etc.)
function family(genre) {
  if (!genre) return null;
  const g = genre.toLowerCase();
  if (/fight/.test(g)) return 'Fighting';
  if (/beat/.test(g)) return "Beat 'em Up";
  if (/shoot|shmup|lightgun/.test(g)) return 'Shooter';
  if (/platform/.test(g)) return 'Platform';
  if (/rac|driv/.test(g)) return 'Racing';
  if (/sport|ball|golf|tennis|hockey|soccer|wrestl|box/.test(g)) return 'Sports';
  if (/puzzle|quiz|board|card|tetris/.test(g)) return 'Puzzle & Party';
  if (/role|rpg/.test(g)) return 'RPG';
  if (/adventure/.test(g)) return 'Adventure';
  if (/action/.test(g)) return 'Action';
  if (/strateg|simulat/.test(g)) return 'Strategy & Sim';
  if (/pinball|gambl|casino/.test(g)) return 'Pinball & Casino';
  if (/music|danc|rhythm/.test(g)) return 'Music';
  return 'Other';
}

function publicGame(g, uid) {
  if (!g) return null;
  const ug = uid ? db.prepare('SELECT * FROM user_games WHERE user_id = ? AND game_id = ?').get(uid, g.id) : null;
  const sys = BY_ID[g.system] || {};
  return {
    id: g.id, system: g.system, title: g.title, canon: g.canon, file: g.file_name, region: g.region, tags: JSON.parse(g.tags || '[]'),
    size: g.size, kind: g.kind, discs: g.kind === 'multi' ? JSON.parse(g.parts).discs.length : 1,
    year: g.year, developer: g.developer, publisher: g.publisher, genre: g.genre, category: family(g.genre),
    players: g.players || null, vertical: !!g.vertical, arcade: sys.id === 'arcade' || sys.id === 'mame',
    favorite: !!ug?.favorite, playCount: ug?.play_count || 0, lastPlayed: ug?.last_played || null, addedAt: g.added_at,
    art: require('./artwork').flags(g),
    hasSave: uid ? fs.existsSync(path.join(saveDir(uid, g.id), 'state.bin')) || fs.existsSync(path.join(saveDir(uid, g.id), 'native.bin')) : false,
    folder: path.dirname(path.relative(g.root, g.path)),
    playable: sys.mode === 'browser', pending: !g.scraped_at, cat: family(g.genre) || 'Other',
    copies: db.prepare('SELECT COUNT(*) n FROM games WHERE dup_of = ?').get(g.id).n + 1
  };
}

r.get('/systems', (req, res) => {
  const counts = Object.fromEntries(db.prepare('SELECT system, COUNT(*) n FROM games WHERE dup_of IS NULL AND COALESCE(offline, 0) = 0 GROUP BY system').all().map((x) => [x.system, x.n]));
  res.json(SYSTEMS.map((s) => ({
    id: s.id, name: s.name, maker: s.maker, year: s.year, color: s.color, mode: s.mode, native: s.native || null,
    core: s.core || null, games: counts[s.id] || 0, bios: biosStatus(s), threads: !!s.threads, folder: s.folder,
    stream: require('../streamer').platformFor(s.id), canStream: require('../streamer').canStream(s.id)
  })));
});
// a photo of the real console (downloaded once from Wikipedia, then offline)
r.get('/systems/:id/photo', async (req, res) => {
  const f = await require('./consoleart').get(req.params.id);
  if (!f) return res.status(404).end();
  if (req.query.small) return sendSmall(f, res, false);
  res.setHeader('Cache-Control', 'max-age=604800');
  res.sendFile(f);
});

// Categories: genres, and 2 / 3 / 4-player games (each with genre sub-categories)
r.get('/categories', (req, res) => {
  const rows = db.prepare('SELECT genre, players, vertical FROM games WHERE dup_of IS NULL AND COALESCE(offline, 0) = 0').all();
  const genres = {}, players = { 2: {}, 3: {}, 4: {} };
  let vertical = 0;
  for (const g of rows) {
    const f = family(g.genre);
    if (f) genres[f] = (genres[f] || 0) + 1;
    const p = g.players >= 4 ? 4 : g.players;
    if (p >= 2) { const k = f || 'Other'; players[p][k] = (players[p][k] || 0) + 1; }
    if (g.vertical) vertical++;
  }
  res.json({ genres, players, vertical, unknownPlayers: rows.filter((g) => !g.players).length });
});

r.get('/games', (req, res) => {
  const { system, q, fav, recent, category, players, vertical } = req.query;
  const uid = req.user.id;
  const where = ['g.dup_of IS NULL', 'COALESCE(g.offline, 0) = 0'], args = [];
  let join = '';
  if (system) { where.push('g.system = ?'); args.push(system); }
  if (fav === '1' || recent === '1') { join = 'JOIN user_games ug ON ug.game_id = g.id AND ug.user_id = ' + Number(uid); }
  if (fav === '1') where.push('ug.favorite = 1');
  if (recent === '1') where.push('ug.last_played IS NOT NULL');
  if (players) { const p = Number(players); where.push(p >= 4 ? 'g.players >= 4' : 'g.players = ?'); if (p < 4) args.push(p); }
  if (vertical === '1') where.push('g.vertical = 1');
  if (q) for (const w of String(q).toLowerCase().split(/\s+/).filter(Boolean)) { where.push('(lower(g.title) LIKE ? OR lower(g.file_name) LIKE ? OR lower(IFNULL(g.genre,\'\')) LIKE ?)'); args.push(`%${w}%`, `%${w}%`, `%${w}%`); }
  const order = recent === '1' ? 'ug.last_played DESC' : req.query.sort === 'added' ? 'g.added_at DESC' : 'g.sort_title, g.region';
  const limit = Math.min(Number(req.query.limit) || 5000, 20000);
  let rows = db.prepare(`SELECT g.* FROM games g ${join} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY ${order} LIMIT ${limit}`).all(...args);
  if (category) rows = rows.filter((g) => (family(g.genre) || 'Other') === category);
  res.json(rows.map((g) => publicGame(g, uid)));
});

// ---- Browsing by category (TV and phone): the categories of a system (or of everything), then one page of games at a time ----
const EXTRA = /\((hack|homebrew|aftermarket|pirate|beta|proto|prototype|demo|sample|kiosk)\b[^)]*\)|\[(h|hack|p)\d*[^\]]*\]/i;
const browseCache = new Map();
function browseIndex(system) {
  const hit = browseCache.get(system || '');
  if (hit && Date.now() - hit.at < 10000) return hit.rows;
  const rows = db.prepare(`SELECT id, system, title, sort_title, file_name, genre, players, vertical, year FROM games WHERE dup_of IS NULL AND COALESCE(offline, 0) = 0 ${system ? 'AND system = ?' : ''} ORDER BY sort_title, region`).all(...(system ? [system] : []));
  const known = new Map();
  for (const g of rows) { const f = family(g.genre); if (f && f !== 'Other') known.set(g.system + '|' + g.title.toLowerCase(), f); }
  for (const g of rows) {
    const f = family(g.genre);
    g.cat = EXTRA.test(g.file_name) ? 'Extras' : f && f !== 'Other' ? f
      : known.get(g.system + '|' + g.title.toLowerCase().split(/\s+-\s+|:\s+/)[0]) || 'Other';    // "Chrono Trigger - …" goes with Chrono Trigger
  }
  browseCache.set(system || '', { at: Date.now(), rows });
  return rows;
}
function browseList(system, cat, uid) {
  const rows = browseIndex(system);
  if (cat === 'recent' || cat === 'fav') {
    const ug = new Map(db.prepare(`SELECT game_id, last_played FROM user_games WHERE user_id = ? AND ${cat === 'fav' ? 'favorite = 1' : 'last_played IS NOT NULL'}`).all(uid).map((x) => [x.game_id, x.last_played || 0]));
    const l = rows.filter((g) => ug.has(g.id));
    return cat === 'recent' ? l.sort((a, b) => ug.get(b.id) - ug.get(a.id)).slice(0, 60) : l;
  }
  if (!cat || cat === 'all') return rows;
  if (cat === 'p2') return rows.filter((g) => g.players === 2);
  if (cat === 'p3') return rows.filter((g) => g.players === 3);
  if (cat === 'p4') return rows.filter((g) => g.players >= 4);
  if (cat === 'vertical') return rows.filter((g) => g.vertical);
  return rows.filter((g) => g.cat === cat);
}
r.get('/browse', (req, res) => {
  const system = BY_ID[req.query.system] ? req.query.system : null, rows = browseIndex(system), n = {};
  for (const g of rows) n[g.cat] = (n[g.cat] || 0) + 1;
  const out = [], add = (id, name, count) => { if (count) out.push({ id, name, n: count }); };
  add('recent', 'Continue playing', browseList(system, 'recent', req.user.id).length);
  add('fav', 'Favorites', browseList(system, 'fav', req.user.id).length);
  add('all', 'All games A–Z', rows.length);
  for (const [k, c] of Object.entries(n).filter(([k]) => k !== 'Other' && k !== 'Extras').sort((a, b) => b[1] - a[1])) add(k, k, c);
  add('p2', '2 players', browseList(system, 'p2').length); add('p3', '3 players', browseList(system, 'p3').length); add('p4', '4+ players', browseList(system, 'p4').length);
  add('vertical', 'Vertical screen', browseList(system, 'vertical').length);
  add('Extras', 'Hacks & demos', n.Extras); add('Other', 'Not sorted yet', n.Other);
  res.json({ total: rows.length, cats: out });
});
r.get('/browse/games', (req, res) => {
  const system = BY_ID[req.query.system] ? req.query.system : null, cat = String(req.query.cat || 'all'), l = browseList(system, cat, req.user.id);
  const offset = Math.max(0, Number(req.query.offset) || 0), limit = Math.min(200, Number(req.query.limit) || 60), letters = {};
  if (cat !== 'recent') l.forEach((g, i) => { const c = (g.sort_title || g.title)[0]?.toUpperCase(), k = /[A-Z]/.test(c) ? c : '#'; if (!(k in letters)) letters[k] = i; });
  const aw = require('./artwork');
  res.json({ total: l.length, letters, games: l.slice(offset, offset + limit).map((x) => {
    const g = getGame(x.id); let v = 0;
    try { const f = g && aw.fileFor(g, 'box'); if (f) v = Math.floor(fs.statSync(f).mtimeMs).toString(36); } catch {}
    return { id: x.id, s: x.system, t: x.title, y: x.year, p: x.players, c: x.cat === 'Other' || x.cat === 'Extras' ? '' : x.cat, v };
  }) });
});

const getGame = (id) => db.prepare('SELECT * FROM games WHERE id = ?').get(Number(id));

r.get('/games/:id', (req, res) => {
  const g = getGame(req.params.id);
  if (!g) return res.status(404).json({ error: 'Not found' });
  const versions = db.prepare('SELECT id, title, region, canon, file_name FROM games WHERE dup_of = ? ORDER BY file_name').all(g.id);
  let artSrc = {}; try { artSrc = JSON.parse(g.art_src || '{}'); } catch {}
  let artUser = {}; try { artUser = JSON.parse(g.art_user || '{}'); } catch {}
  for (const v of Object.values(artSrc)) delete v.file;       // no server paths to the browser
  res.json({ ...publicGame(g, req.user.id), versions, artSrc, artUser: Object.keys(artUser) });
});

// Edit game info by hand (genre, players, vertical, year, title) — kept through re-scrapes
r.put('/games/:id/info', json, (req, res) => {
  const g = getGame(req.params.id);
  if (!g) return res.status(404).end();
  const b = req.body || {}, edited = g.edited ? JSON.parse(g.edited) : {};
  if (b.title) { db.prepare('UPDATE games SET title = ? WHERE id = ?').run(String(b.title).slice(0, 120), g.id); edited.title = b.title; }
  if (b.genre !== undefined) { db.prepare('UPDATE games SET genre = ? WHERE id = ?').run(b.genre || null, g.id); edited.genre = b.genre || null; }
  if (b.players !== undefined) { const p = b.players ? Math.max(1, Math.min(8, Number(b.players))) : null; db.prepare('UPDATE games SET players = ? WHERE id = ?').run(p, g.id); edited.players = p; }
  if (b.year !== undefined) { db.prepare('UPDATE games SET year = ? WHERE id = ?').run(b.year ? Number(b.year) : null, g.id); edited.year = b.year || null; }
  if (b.vertical !== undefined) db.prepare('UPDATE games SET vertical = ? WHERE id = ?').run(b.vertical ? 1 : 0, g.id);
  db.prepare('UPDATE games SET edited = ? WHERE id = ?').run(JSON.stringify(edited), g.id);
  res.json(publicGame(getGame(g.id), req.user.id));
});

// the file name at the end matters: emulators (FBNeo especially) recognise games by it
r.get(['/games/:id/rom', '/games/:id/rom/:name'], async (req, res, next) => {
  const g = getGame(req.params.id);
  if (!g) return res.status(404).end();
  sendRom(g, res).catch(next);
});
async function sendRom(g, res) {
  if (bundle.needsBundle(g)) return bundle.send(g, res);
  res.sendFile(g.path, { dotfiles: 'allow', headers: { 'Content-Type': 'application/octet-stream' } });
}

// Small copies of the covers for shelves and lists (a TV box or phone chokes on hundreds of full-size scans).
// Made once, kept in the data folder; a changed picture gets a new name, so it's never stale.
const thumbing = new Map();
async function thumb(file) {
  const st = fs.statSync(file);
  const dir = path.join(config.DATA, 'art-small'), out = path.join(dir, require('crypto').createHash('sha1').update(`${file}|${st.mtimeMs}|${st.size}`).digest('hex') + '.webp');
  if (fs.existsSync(out)) return out;
  if (!thumbing.has(out)) thumbing.set(out, (async () => {
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${out}.${process.pid}.tmp`;
    await require('sharp')(file).rotate().resize(320, 320, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 78 }).toFile(tmp);
    fs.renameSync(tmp, out);
    return out;
  })().finally(() => thumbing.delete(out)));
  return thumbing.get(out);
}
async function sendSmall(file, res, forever) {
  let f = file;
  try { f = await thumb(file); } catch { /* not a picture sharp can read: send the original */ }
  res.sendFile(f, { dotfiles: 'allow', headers: { 'Cache-Control': forever ? 'private, max-age=31536000, immutable' : 'no-cache' } });
}

function sendArt(g, kind, res, query = {}) {
  const file = require('./artwork').fileFor(g, kind);
  if (file && query.small) return sendSmall(file, res, !!query.v);
  if (file) return res.sendFile(file, { dotfiles: 'allow', headers: { 'Cache-Control': 'no-cache' } });   // revalidates, so new artwork shows at once
  if (kind !== 'box') return res.status(404).end();
  res.type('image/svg+xml').set('Cache-Control', 'no-cache')   // a stand-in: the real cover may arrive any minute
    .send(art.generated(g, BY_ID[g.system]));
}
r.get('/games/:id/art', (req, res) => {
  const g = getGame(req.params.id);
  if (!g) return res.status(404).end();
  sendArt(g, require('./artwork').KINDS.includes(req.query.kind) ? req.query.kind : 'box', res, req.query);
});

// ---- Artwork Manager ----
r.get('/artwork', (req, res) => res.json({ ...require('./artwork').stats(), run: scraper.state, auto: getSetting('autoArt', true) !== false, internet: !!getSetting('allowInternet', config.allowInternetDefault) }));
r.post('/artwork/scan', requireAdmin, json, (req, res) => {
  // with the internet off this still finds your own media folders
  if (scraper.state.running) return res.json(scraper.state);
  scraper.run({ force: req.body?.mode === 'refresh', retryNow: req.body?.mode !== 'refresh' }).catch(() => {});
  res.json(scraper.state);
});
r.put('/artwork/auto', requireAdmin, json, (req, res) => { setSetting('autoArt', !!req.body?.on); res.json({ ok: true }); });
// one game: look again now (keeps artwork you picked)
r.post('/games/:id/art/refresh', requireAdmin, async (req, res) => {
  const g = getGame(req.params.id);
  if (!g) return res.status(404).end();
  try { await scraper.scrapeOne(g, { force: true }); res.json({ ok: true, art: require('./artwork').flags(getGame(g.id)) }); } catch (e) { res.status(500).json({ error: e.message }); }
});
// your own picture for one kind (front, back, disc, logo, background, screenshot, title screen)
r.put('/games/:id/art/:kind', requireAdmin, express.raw({ type: () => true, limit: '40mb' }), async (req, res) => {
  const g = getGame(req.params.id);
  if (!g) return res.status(404).end();
  if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: 'No picture arrived' });
  try { await require('./artwork').setUser(g.id, req.params.kind, req.body); res.json({ ok: true }); } catch (e) { res.status(400).json({ error: 'That doesn\'t look like a picture (' + e.message + ')' }); }
});
r.delete('/games/:id/art/:kind', requireAdmin, (req, res) => { require('./artwork').clearUser(Number(req.params.id), req.params.kind); res.json({ ok: true }); });

r.post('/games/:id/favorite', (req, res) => {
  const uid = req.user.id, gid = Number(req.params.id);
  db.prepare('INSERT INTO user_games(user_id, game_id, favorite) VALUES(?,?,1) ON CONFLICT(user_id, game_id) DO UPDATE SET favorite = 1 - favorite').run(uid, gid);
  res.json(publicGame(getGame(gid), uid));
});
r.post('/games/:id/played', (req, res) => {
  db.prepare('INSERT INTO user_games(user_id, game_id, play_count, last_played) VALUES(?,?,1,?) ON CONFLICT(user_id, game_id) DO UPDATE SET play_count = play_count + 1, last_played = excluded.last_played')
    .run(req.user.id, Number(req.params.id), Date.now());
  res.json({ ok: true });
});

// ---- save states: per user, kept in the master location ----
r.get('/saves/:id/:kind', (req, res) => {
  const f = path.join(saveDir(req.user.id, Number(req.params.id)), SAVES[req.params.kind] || 'none');
  if (!fs.existsSync(f)) return res.status(404).end();
  res.sendFile(f, { headers: { 'Cache-Control': 'no-store' } });
});
r.post('/saves/:id/:kind', raw, (req, res) => {
  const id = Number(req.params.id);
  if (!getGame(id) || !Object.hasOwn(SAVES, req.params.kind) || !req.body || !req.body.length) return res.status(400).end();
  const dir = saveDir(req.user.id, id);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, SAVES[req.params.kind]);
  fs.writeFileSync(file + '.tmp', req.body);
  fs.renameSync(file + '.tmp', file);
  res.json({ ok: true, bytes: req.body.length });
});
r.delete('/saves/:id', (req, res) => {
  fs.rmSync(saveDir(req.user.id, Number(req.params.id)), { recursive: true, force: true });
  res.json({ ok: true });
});

// ---- scan / scrape status ----
r.get('/status', (req, res) => res.json({ scan: scanner.state, scrape: scraper.state, copy: locations.copyState, master: config.master }));
r.post('/scan', json, (req, res) => {
  scanner.scan(null, { force: !!(req.body && req.body.force) }).then(() => scraper.run());
  res.json(scanner.state);
});
r.post('/scrape', requireAdmin, json, (req, res) => {
  if (!getSetting('allowInternet', config.allowInternetDefault)) return res.status(403).json({ error: 'Internet is turned off in Settings' });
  scraper.run({ force: !!(req.body && req.body.force), system: req.body && req.body.system });
  res.json(scraper.state);
});

// ---- master location + game locations (admin) ----
r.get('/browse', requireAdmin, (req, res) => {
  try { res.json(locations.browse(req.query.path || '')); } catch (e) { res.status(400).json({ error: e.message }); }
});
r.get('/locations', (req, res) => res.json({ master: config.master, locations: locations.list() }));
r.post('/locations', requireAdmin, json, (req, res) => {
  try {
    const copy = !!req.body.copy;
    if (copy && locations.copyState.running) return res.status(400).json({ error: 'A copy is already running — wait for it to finish' });
    locations.copyState.onDone = () => scanner.scan(config.master).then(() => scraper.run());
    const links = locations.addLocation(req.body.path, req.body.system || 'auto', { copy });
    try { require('./biosimport').importFrom(req.body.path); } catch {}
    if (!copy) scanner.scan(config.master).then(() => scraper.run());
    res.json({ links, copy, locations: locations.list() });
  } catch (e) { res.status(400).json({ error: e.message }); }
});
r.delete('/locations', requireAdmin, json, (req, res) => {
  locations.removeLocation(req.body.path);
  scanner.scan(config.master);
  res.json({ locations: locations.list() });
});
r.post('/master', requireAdmin, json, (req, res) => {
  try {
    locations.setMaster(req.body.path);
    scanner.watch();
    scanner.scan().then(() => scraper.run());
    res.json({ master: config.master });
  } catch (e) { res.status(400).json({ error: e.message }); }
});

// Files the scanner couldn't place -> pick the system for that folder
r.post('/folder-rule', requireAdmin, json, (req, res) => {
  const { root, folder, system } = req.body || {};
  if (!BY_ID[system]) return res.status(400).json({ error: 'Unknown system' });
  const rules = getSetting('folderRules', {});
  rules[folder || ''] = system;
  setSetting('folderRules', rules);
  scanner.scan(root || null, { force: true }).then(() => scraper.run());
  res.json({ ok: true });
});

// ---- drop-in upload: straight into the master folder for that system ----
r.put('/upload', (req, res) => {
  const name = path.basename(String(req.query.name || '')).replace(/[<>:"|?*\x00-\x1f]/g, '_');
  if (!name || name.startsWith('.')) return res.status(400).json({ error: 'Bad file name' });
  const tmpDir = path.join(config.dirs.cache, 'incoming');
  fs.mkdirSync(tmpDir, { recursive: true });
  const tmp = path.join(tmpDir, `${Date.now()}-${name}`);
  const out = fs.createWriteStream(tmp);
  req.pipe(out);
  out.on('error', (e) => res.status(500).json({ error: e.message }));
  out.on('finish', () => {
    const size = fs.statSync(tmp).size;
    const system = BY_ID[req.query.system] ? req.query.system : detectSystem(tmp, name, size, {});
    const folder = system ? BY_ID[system].folder : scanner.UNSORTED;
    fs.mkdirSync(path.join(config.master, folder), { recursive: true });
    let dest = path.join(config.master, folder, name);
    if (fs.existsSync(dest)) dest = path.join(config.master, folder, `${path.parse(name).name} (${Date.now() % 10000})${path.extname(name)}`);
    try { fs.renameSync(tmp, dest); } catch { fs.copyFileSync(tmp, dest); fs.unlinkSync(tmp); }
    res.json({ ok: true, system, name, size });
  });
});
r.post('/upload/done', (req, res) => { scanner.scan(config.master).then(() => scraper.run()); res.json({ ok: true }); });

// ---- IGDB keys (admin) ----
r.get('/igdb', requireAdmin, (req, res) => { const k = getSetting('igdb', null); res.json({ clientId: k?.clientId || '', hasSecret: !!k?.clientSecret }); });
r.put('/igdb', requireAdmin, json, async (req, res) => {
  const old = getSetting('igdb', null) || {};
  const clientId = String(req.body?.clientId || '').trim(), clientSecret = String(req.body?.clientSecret || '').trim() || old.clientSecret || '';
  if (!clientId) { setSetting('igdb', null); return res.json({ ok: true, off: true }); }
  setSetting('igdb', { clientId, clientSecret });
  try {
    const name = await require('./igdb').test();
    if (!name) return res.status(400).json({ error: 'IGDB answered but found nothing — check the keys' });
    // games that never got a cover get another look now
    db.prepare('UPDATE games SET scraped_at = NULL WHERE art_box IS NULL').run();
    scraper.run();
    res.json({ ok: true, test: name });
  } catch (e) { res.status(400).json({ error: e.message }); }
});

// ---- BIOS ----
// "Find BIOS files": look through a folder you pick (a Pi image, an extracted image, a NAS share) and copy in any BIOS JD knows
r.post('/bios/scan', requireAdmin, json, (req, res) => {
  const p = String(req.body?.path || '');
  if (!p || !path.isAbsolute(p) || !fs.existsSync(p)) return res.status(400).json({ error: 'Pick a folder' });
  const got = require('./biosimport').importFrom(p, { direct: true });
  res.json({ got: [...got], already: got.skipped, looked: got.looked });
});
// Every BIOS JD knows, with how many games in the library need it (missing ones that games need come first)
r.get('/bios', (req, res) => {
  const counts = Object.fromEntries(db.prepare('SELECT system, COUNT(*) n FROM games WHERE COALESCE(offline,0)=0 GROUP BY system').all().map((r) => [r.system, r.n]));
  const out = SYSTEMS.filter((s) => s.bios).map((s) => ({ id: s.id, name: s.name, games: counts[s.id] || 0, ...biosStatus(s) }));
  // PS2: any file name — recognised by what's inside
  let ps2 = []; try { ps2 = require('../streamer').ps2BiosList(); } catch {}
  out.push({ id: 'ps2', name: 'PlayStation 2', games: counts.ps2 || 0, ok: ps2.length > 0, any: true,
    files: ps2.length ? ps2.map((b) => ({ file: b.file, present: true, note: `${b.version} ${b.region}` })) : [{ file: 'any PS2 BIOS (4 MB)', present: false, required: true }] });
  const rank = (b) => (b.games && !b.ok ? 0 : b.games ? 1 : 2);
  res.json(out.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name)));
});
// any file type: browsers send no content type for files like .PUP, so read the body whatever it says
r.put('/bios', requireAdmin, express.raw({ type: () => true, limit: '1gb' }), (req, res) => {
  const name = path.basename(String(req.query.name || ''));
  if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: 'The file didn\'t arrive — try again' });
  if (/\.pup$/i.test(name) && req.body.toString('latin1', 0, 5) !== 'SCEUF') return res.status(400).json({ error: 'That isn\'t a PS3 system software file (PS3UPDAT.PUP from playstation.com)' });
  const b = SYSTEMS.flatMap((s) => s.bios || []).find((x) => x.file.toLowerCase() === name.toLowerCase());
  if (!b) return res.status(400).json({ error: 'Not a BIOS file JD uses' });
  fs.writeFileSync(path.join(config.dirs.bios, b.file), req.body);
  res.json({ ok: true });
});

module.exports = { router: r, getGame, biosStatus, publicGame, sendRom, sendArt };
