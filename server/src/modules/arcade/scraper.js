// Automatic cover art + game info.
// Info: libretro game database (matched by ROM checksum, then by name): year, maker, genre, players.
// Art: libretro thumbnail library (box art, in-game screenshot, title screen).
// Everything is saved in the master location's _JD folder, so it only downloads once.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const config = require('../../core/config');
const { db, getSetting } = require('../../core/db');
const { BY_ID } = require('./systems');
const { readRdb } = require('./rdb');
const { listZip } = require('./detect');

const RAW = 'https://raw.githubusercontent.com';
const DB_URL = (name) => `${RAW}/libretro/libretro-database/master/rdb/${encodeURIComponent(name)}.rdb`;
const THUMB_URLS = (sys, kind, name) => [
  `${RAW}/libretro-thumbnails/${sys.replace(/ /g, '_')}/master/${kind}/${encodeURIComponent(name)}.png`,
  `https://thumbnails.libretro.com/${encodeURIComponent(sys)}/${kind}/${encodeURIComponent(name)}.png`
];
const RDB_NAME = { mame: 'MAME 2003-Plus' };
const ARCADE = new Set(['arcade', 'mame']);
const THUMB_NAME = { mame: 'MAME' };

const state = { running: false, done: 0, total: 0, matched: 0, art: 0, missing: 0, failed: 0, current: '', error: null, finishedAt: null };
const internetOn = () => getSetting('allowInternet', config.allowInternetDefault);

async function get(url, ms = 20000) {
  const r = await fetch(url, { signal: AbortSignal.timeout(ms), headers: { 'User-Agent': 'JD-Home-Media-Center' } });
  if (!r.ok) return null;
  return Buffer.from(await r.arrayBuffer());
}

// ---- game databases, one per system, refreshed monthly ----
const loaded = new Map();
async function gameDb(systemId) {
  const s = BY_ID[systemId];
  const name = RDB_NAME[systemId] || s.thumbs;
  if (!name) return null;
  if (loaded.has(name)) return loaded.get(name);
  const file = path.join(config.dirs.gamedb, name + '.rdb');
  let fresh = false;
  try { fresh = Date.now() - fs.statSync(file).mtimeMs < 30 * 864e5; } catch {}
  if (!fresh && internetOn()) {
    try { const b = await get(DB_URL(name), 120000); if (b && b.length > 16) fs.writeFileSync(file, b); } catch (e) { state.error = 'Game database download failed'; }
  }
  if (!fs.existsSync(file)) { loaded.set(name, null); return null; }
  const byCrc = new Map(), byName = new Map(), byTitle = new Map(), byRom = new Map();
  for (const r of readRdb(file)) {
    if (!r.name) continue;
    const rec = { name: r.name, year: r.releaseyear || null, developer: r.developer || null, publisher: r.publisher || null, genre: r.genre || null, players: r.users || null };
    if (r.crc) byCrc.set(Buffer.isBuffer(r.crc) ? r.crc.toString('hex') : String(r.crc).toLowerCase(), rec);
    byName.set(r.name.toLowerCase(), rec);
    // arcade sets are named by their short ROM name (tsamurai.zip = "Samurai Nihon-ichi")
    if (r.rom_name) { const k = String(r.rom_name).toLowerCase().replace(/\.(zip|7z)$/, ''); if (!byRom.has(k)) byRom.set(k, rec); }
    const t = normTitle(r.name);
    const prev = byTitle.get(t);
    // prefer USA, then World, then Europe for plain-title matches; keep the record with most info
    const score = (x) => (/\(USA/.test(x.name) ? 3 : /\(World/.test(x.name) ? 2 : /\(Europe/.test(x.name) ? 1 : 0) + (x.genre ? 2 : 0) + (x.players ? 2 : 0);
    if (!prev || score(rec) > score(prev)) byTitle.set(t, rec);
  }
  // fill missing genre/players from other entries with the same title
  const extra = new Map();
  for (const rec of byName.values()) {
    const t = normTitle(rec.name), e = extra.get(t) || {};
    for (const k of ['genre', 'players', 'developer', 'year']) if (rec[k] && !e[k]) e[k] = rec[k];
    extra.set(t, e);
  }
  const out = { byCrc, byName, byTitle, byRom, extra };
  loaded.set(name, out);
  return out;
}
const normTitle = (n) => n.toLowerCase().replace(/\s*[([][^)\]]*[)\]]/g, '').replace(/^(.*), (the|a|an)$/, '$2 $1').replace(/[^a-z0-9]+/g, ' ').trim();

// ---- ROM checksum the database expects (headers removed) ----
async function romCrc(g) {
  if (g.kind !== 'file' || g.size > 96 * 1024 * 1024) return null;
  const ext = path.extname(g.path).slice(1).toLowerCase();
  if (ext === 'zip') {
    const e = listZip(g.path, true).find((x) => !/\.(txt|nfo|diz|jpg|png)$/i.test(x.name));
    return e ? e.crc.toString(16).padStart(8, '0') : null;
  }
  const buf = await fs.promises.readFile(g.path);
  let skip = 0;
  const s4 = buf.toString('latin1', 0, 4);
  if ((g.system === 'nes' || g.system === 'fds') && (s4 === 'NES\x1a' || s4 === 'FDS\x1a')) skip = 16;
  else if (g.system === 'snes' && buf.length % 1024 === 512) skip = 512;
  else if (g.system === 'lynx' && s4 === 'LYNX') skip = 64;
  else if (g.system === 'atari7800' && buf.toString('latin1', 1, 10) === 'ATARI7800') skip = 128;
  return (zlib.crc32(buf.subarray(skip)) >>> 0).toString(16).padStart(8, '0');
}

const safeName = (n) => n.replace(/[&*/:`<>?\\|"]/g, '_');

async function fetchArt(sysThumbs, kind, names, dest) {
  if (fs.existsSync(dest)) return dest;
  for (const n of names) {
    for (const url of THUMB_URLS(sysThumbs, kind, safeName(n))) {
      try {
        const b = await get(url);
        if (b && b.length > 200 && b[0] === 0x89) { fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.writeFileSync(dest, b); return dest; }
      } catch {}
    }
  }
  return null;
}

async function scrapeOne(g, opts = {}) {
  const sys = BY_ID[g.system];
  if (!sys) return;
  const base = g.file_name.replace(/\.[^.]+$/, '');
  const gdb = await gameDb(g.system);
  let rec = null;
  let crc = g.rom_crc;
  if (gdb) {
    if (!crc) { try { crc = await romCrc(g); } catch {} }
    rec = (crc && gdb.byCrc.get(crc)) || gdb.byRom.get(base.toLowerCase()) || gdb.byName.get(base.toLowerCase()) || gdb.byTitle.get(normTitle(base)) || gdb.byTitle.get(normTitle(g.title)) || null;
  }
  const extra = { ...(rec && gdb ? gdb.extra.get(normTitle(rec.name)) || {} : {}) };
  const canon = rec ? rec.name : null;
  const edited = g.edited ? JSON.parse(g.edited) : {};
  // artwork
  const thumbs = THUMB_NAME[g.system] || sys.thumbs;
  const names = [...new Set([canon, base, base.replace(/\s*\[[^\]]*\]/g, '').trim()].filter(Boolean))];
  const key = safeName(canon || base);
  const dir = path.join(config.dirs.artwork, g.system);
  let box = null, snap = null, title = null;
  if (thumbs && internetOn()) {
    box = await fetchArt(thumbs, 'Named_Boxarts', names, path.join(dir, `${key}.box.png`));
    snap = await fetchArt(thumbs, 'Named_Snaps', names, path.join(dir, `${key}.snap.png`));
    title = await fetchArt(thumbs, 'Named_Titles', names, path.join(dir, `${key}.title.png`));
  }
  // what the Pi image / EmulationStation setup already knows (offline)
  const es = require('./es').info(g);
  if (es) {
    fs.mkdirSync(dir, { recursive: true });
    const take = (src, kind) => { if (!src) return null; const to = path.join(dir, `${key}.${kind}${path.extname(src).toLowerCase() || '.png'}`); try { if (!fs.existsSync(to)) fs.copyFileSync(src, to); return to; } catch { return null; } };
    box = box || take(es.thumbnail || es.image, 'box');
    if (es.image && es.image !== es.thumbnail) snap = snap || take(es.image, 'snap');
    title = title || take(es.marquee, 'title');
    if (es.desc && !g.description) db.prepare('UPDATE games SET description = ? WHERE id = ?').run(es.desc.slice(0, 4000), g.id);
  }
  // IGDB (if its keys are set): cover, screenshot and details when the libretro sets don't have them
  let ig = null;
  if (internetOn() && !ARCADE.has(g.system) && (!box || !rec) && require('./igdb').enabled()) {
    try {
      ig = require('./igdb').details(await require('./igdb').find(g.title, g.system));
      if (ig && !box && ig.cover) box = await saveImage(ig.cover, path.join(dir, `${key}.box.png`));
      if (ig && !snap && ig.snap) snap = await saveImage(ig.snap, path.join(dir, `${key}.snap.png`));
      if (ig?.summary && !g.description) db.prepare('UPDATE games SET description = ? WHERE id = ? AND (description IS NULL OR description = \'\')').run(ig.summary.slice(0, 4000), g.id);
    } catch (e) { if (!state.error) state.error = e.message; }
  }
  // arcade games: show the real name instead of the short ROM name
  if (rec && ARCADE.has(g.system) && !edited.title) {
    const nice = rec.name.replace(/\s*\([^)]*\)\s*$/g, '').replace(/\s*\([^)]*\)/g, '').trim() || rec.name;
    db.prepare('UPDATE games SET title = ?, sort_title = ? WHERE id = ?').run(nice, nice.toLowerCase().replace(/^(the|a|an)\s+/, ''), g.id);
  }
  const pick = (k, v) => (edited[k] !== undefined ? edited[k] : v);
  if (ig) for (const k of ['year', 'developer', 'genre', 'players']) if (!rec?.[k] && !extra[k] && ig[k]) extra[k] = ig[k];
  if (ig?.publisher && !rec?.publisher) extra.publisher = ig.publisher;
  db.prepare(`UPDATE games SET canon = ?, rom_crc = ?, year = ?, developer = ?, publisher = ?, genre = ?, players = ?,
      art_box = COALESCE(?, art_box), art_snap = COALESCE(?, art_snap), art_title = COALESCE(?, art_title), scraped_at = ? WHERE id = ?`)
    .run(canon, crc || null, pick('year', rec?.year || extra.year || es?.year || null), pick('developer', rec?.developer || extra.developer || es?.developer || null), rec?.publisher || extra.publisher || es?.publisher || null,
      pick('genre', rec?.genre || extra.genre || es?.genre || null), pick('players', rec?.players || extra.players || es?.players || null), box, snap, title, Date.now(), g.id);
  if (rec) state.matched++;
  // everything else: your own media folders, logos, Wikipedia cover (title + console), Commons logo, IGDB art
  const r = await require('./artwork').fill(g, { dir, key, thumbs, names, fetchArt, igdb: ig, online: internetOn(), force: !!opts.force, sysName: sys.name });
  if (r.box) state.art++; else state.missing++;
}

async function saveImage(url, dest) {
  if (fs.existsSync(dest)) return dest;
  const b = await get(url);
  if (!b || b.length < 500) return null;
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  await require('sharp')(b).png().toFile(dest);
  return dest;
}
// Cover from Wikipedia: search "<title> <console> video game", take the article's main picture (the box art on game pages).
const WIKI_UA = { 'User-Agent': 'JD-Media-Server/1.0 (https://github.com/valusoft2026/jd-media-server)' };
const words = (t) => t.toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter((w) => w.length > 1 && !['the', 'of', 'and', 'video', 'game'].includes(w));
async function wikiCover(g, sys, dest) {
  if (fs.existsSync(dest)) return dest;
  const t = String(g.title || '').replace(/\s+-\s+/g, ': ').trim();
  if (!t) return null;
  const q = new URLSearchParams({ action: 'query', format: 'json', generator: 'search', gsrsearch: `${t} ${sys.name} video game`, gsrlimit: '5',
    prop: 'pageimages', piprop: 'thumbnail', pithumbsize: '600', pilicense: 'any', origin: '*' });
  const r = await fetch('https://en.wikipedia.org/w/api.php?' + q, { signal: AbortSignal.timeout(15000), headers: WIKI_UA });
  if (!r.ok) return null;
  const pages = Object.values((await r.json())?.query?.pages || {}).sort((a, b) => (a.index || 0) - (b.index || 0));
  const want = words(t);
  for (const p of pages) {
    if (!p.thumbnail?.source) continue;
    const have = new Set(words(p.title.replace(/\s*\(.*?\)\s*/g, ' ')));
    const hit = want.filter((w) => have.has(w)).length;
    if (hit < (want.length <= 3 ? want.length : Math.ceil(want.length * 0.8))) continue;   // the article has to be about this game
    const img = await fetch(p.thumbnail.source, { signal: AbortSignal.timeout(20000), headers: WIKI_UA });
    if (!img.ok) continue;
    const buf = Buffer.from(await img.arrayBuffer());
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    await require('sharp')(buf).png().toFile(dest);
    return dest;
  }
  return null;
}

// Scrape every game that hasn't been looked up yet (or everything with force).
// Games looked up before the Wikipedia cover fallback existed, still without a cover, get one more try.
const COVER_FALLBACK_SINCE = Date.parse('2026-12-17T16:00:00Z');
async function run(opts = {}) {
  if (state.running) return state;
  // new games, plus games still without a cover whose next retry is due (1, 2, 4, 8, 16 then every 30 days)
  const noCover = `COALESCE(art, art_box) IS NULL AND COALESCE(art_user, '') NOT LIKE '%"box"%'`;
  const due = `(art_checked IS NULL OR art_checked < ${Date.now()} - (CASE WHEN COALESCE(art_tries,0) >= 5 THEN 30 ELSE (1 << COALESCE(art_tries,0)) END) * 86400000)`;
  const where = opts.force ? '1=1' : opts.retryNow ? `(scraped_at IS NULL OR (${noCover}))` : opts.only ? 'id = ' + Number(opts.only) : `(scraped_at IS NULL OR (${noCover} AND ${due}) OR (art_checked IS NULL AND scraped_at < ${COVER_FALLBACK_SINCE}))`;
  const rows = db.prepare(`SELECT * FROM games WHERE COALESCE(offline,0) = 0 AND ${where} ${opts.system ? 'AND system = ?' : ''} ORDER BY system`).all(...(opts.system ? [opts.system] : []));
  if (!rows.length) return state;   // nothing new or due
  Object.assign(state, { running: true, done: 0, total: rows.length, matched: 0, art: 0, missing: 0, failed: 0, error: null, startedAt: Date.now(), mode: opts.force ? 'refresh' : opts.retryNow ? 'scan' : 'missing' });
  try {
    let i = 0;
    const worker = async () => {
      while (i < rows.length) {
        const g = rows[i++];
        state.current = g.title;
        try { await scrapeOne(g, opts); } catch (e) { state.error = e.message; state.failed++; }
        state.done++;
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
  } finally {
    state.running = false; state.current = ''; state.finishedAt = Date.now();
    console.log(`[scrape] ${state.done} games, ${state.matched} matched, ${state.art} with covers, ${state.missing} still missing`);
  }
  return state;
}

// Background: look for missing artwork every 6 hours (Settings → Games → Artwork: "Find missing artwork automatically")
setInterval(() => { if (!state.running && getSetting('autoArt', true) !== false && internetOn()) run().catch(() => {}); }, 6 * 3600e3).unref?.();

module.exports = { run, state, scrapeOne, wikiCover };
