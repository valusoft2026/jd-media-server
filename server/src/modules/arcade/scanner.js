// Indexes ROM folders. Nothing is moved, renamed or written inside them.
const fs = require('fs');
const ARCADE_BIOS = new Set(('neogeo neocdz pgm pgm2 cpzn1 cpzn2 cvs decocass konamigx megaplay megatech playch10 skns stvbios acpsx atarisy1 coh1000a coh1000c coh1000t coh1000w coh1001l coh1002e coh1002m coh1002v coh3002c coh3002t ' +
  'crysbios hng64 isgsm nmk004 ym2608 sammymdl taitofx1 taitogn taitotz tps aleck64 naomi naomi2 naomigd awbios hod2bios f355bios f355dlx airlbios cdibios bubsys segasp triforce chihiro ' +
  'gp_110 kviper tourvis midssio qsound qsound_hle sys246 sys256 sys573 hikaru konamigv konendev mac2bios maxaflex nss pdpbios sfcbox shtzone sp_bios stvbios tlcs900 ' +
  'v4bios vsnes zn1 zn2 bios cubeqst dsp1 dsp2 dsp3 dsp4 st010 st011 st018 cx4 skimaxx neogeo_bios spectrum fdsbios').split(' '));
const path = require('path');
const config = require('../../core/config');
const { db, getSetting, tx } = require('../../core/db');
const { ALL_ROM_EXT, BY_ID } = require('./systems');
const { detectSystem, parseTitle } = require('./detect');

const SKIP_DIRS = new Set(['_jd', 'media', 'boxart', 'images', 'covers', 'snap', 'snaps', 'screenshots', 'manuals', 'videos', 'bios', 'saves', 'states', 'downloaded_images', '@eadir', '#recycle', '$recycle.bin', 'system volume information']);
const IMG_EXT = ['png', 'jpg', 'jpeg', 'webp'];
const ART_DIRS = ['', 'media', 'boxart', 'images', 'covers', 'media/boxart', 'media/covers', 'media/images'];

const state = { running: false, root: null, files: 0, games: 0, unsorted: [], startedAt: null, finishedAt: null, error: null };

const { SYSTEMS } = require('./systems');
const UNSORTED = '_Unsorted';

function allRoots() {
  return [...new Set([config.master, ...config.extraRoots()])];
}

// One folder per system in the master location, so people just drop games in.
function ensureSystemFolders() {
  for (const s of SYSTEMS) fs.mkdirSync(path.join(config.master, s.folder), { recursive: true });
  fs.mkdirSync(path.join(config.master, UNSORTED), { recursive: true });
  const readme = path.join(config.master, 'READ ME - how to add games.txt');
  if (!fs.existsSync(readme)) fs.writeFileSync(readme, 'Drop ROM files or zips into the folder for their system.\nJD Media Server adds them automatically and downloads the cover art.\nNot sure of the system? Use the _Unsorted folder.\nGame art, info and saves are kept in the _JD folder.\n');
}

// --- cached directory listings for artwork lookups ---
function makeLister() {
  const cache = new Map();
  return (dir) => {
    if (cache.has(dir)) return cache.get(dir);
    let m = null;
    try {
      m = new Map();
      for (const f of fs.readdirSync(dir)) m.set(f.toLowerCase(), f);
    } catch { m = null; }
    cache.set(dir, m);
    return m;
  };
}

function findArt(list, absPath, system, title) {
  const dir = path.dirname(absPath);
  const base = path.basename(absPath).replace(/\.[^.]+$/, '');
  const names = [base.toLowerCase(), title.toLowerCase()];
  const sysDir = path.join(config.dirs.artwork, system);
  for (const sub of ART_DIRS.map((s) => path.join(dir, s)).concat([sysDir])) {
    const l = list(sub);
    if (!l) continue;
    for (const n of names) for (const e of IMG_EXT) {
      const hit = l.get(`${n}.${e}`);
      if (hit) return path.join(sub, hit);
    }
  }
  return null;
}

function parseCue(file) {
  try {
    const txt = fs.readFileSync(file, 'utf8');
    return [...txt.matchAll(/^\s*FILE\s+"?(.+?)"?\s+\w+\s*$/gim)].map((m) => path.join(path.dirname(file), m[1]));
  } catch { return []; }
}
function parseM3u(file) {
  try {
    return fs.readFileSync(file, 'utf8').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#')).map((l) => path.join(path.dirname(file), l));
  } catch { return []; }
}

// Walks a folder tree, following links to other locations (each real folder once).
async function walk(root, onDir, offline) {
  const stack = [root];
  const seen = new Set();
  while (stack.length) {
    const dir = stack.pop();
    let real;
    try { real = await fs.promises.realpath(dir); } catch { offline.push(dir); continue; }
    if (seen.has(real)) continue;
    seen.add(real);
    let entries;
    try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { offline.push(dir); continue; }
    const files = [];
    for (const e of entries) {
      if (e.name.startsWith('.')) continue;
      const full = path.join(dir, e.name);
      let isDir = e.isDirectory(), isFile = e.isFile();
      if (e.isSymbolicLink()) {
        try { const st = await fs.promises.stat(full); isDir = st.isDirectory(); isFile = st.isFile(); }
        catch { offline.push(full); continue; } // linked drive/NAS not available right now
      }
      if (isDir) { if (!SKIP_DIRS.has(e.name.toLowerCase())) stack.push(full); }
      else if (isFile) files.push(e.name);
    }
    if (files.length) await onDir(dir, files);
  }
}

async function scan(onlyRoot, opts = {}) {
  if (state.running) return state;
  Object.assign(state, { running: true, files: 0, games: 0, unsorted: [], startedAt: Date.now(), finishedAt: null, error: null });
  const stamp = Date.now();
  const folderRules = getSetting('folderRules', {});
  const list = makeLister();
  const roots = onlyRoot ? [onlyRoot] : allRoots();
  try { ensureSystemFolders(); } catch (e) { console.error('[scan] cannot create system folders in', config.master, e.message); }
  try {
    for (const root of roots) {
      state.root = root;
      let online = false;
      try { online = fs.statSync(root).isDirectory(); } catch {}
      if (!online) { db.prepare('UPDATE games SET offline = 1 WHERE root = ?').run(root); continue; } // offline NAS/drive: keep its games (favorites, saves) but hide them, try again next scan
      const rows = [];
      const offline = [];
      await walk(root, async (dir, names) => {
        const lower = new Map(names.map((n) => [n.toLowerCase(), n]));
        const consumed = new Set();
        const items = [];
        // m3u and cue first so their tracks/discs are not listed twice
        for (const n of names) {
          const ext = path.extname(n).slice(1).toLowerCase();
          if (ext === 'm3u') {
            const parts = parseM3u(path.join(dir, n));
            const all = [];
            for (const p of parts) {
              all.push(p); consumed.add(path.basename(p).toLowerCase());
              if (p.toLowerCase().endsWith('.cue')) for (const t of parseCue(p)) { all.push(t); consumed.add(path.basename(t).toLowerCase()); }
            }
            items.push({ name: n, kind: 'm3u', parts: all });
          }
        }
        for (const n of names) {
          const ext = path.extname(n).slice(1).toLowerCase();
          if (ext === 'cue' && !consumed.has(n.toLowerCase())) {
            const tracks = parseCue(path.join(dir, n));
            tracks.forEach((t) => consumed.add(path.basename(t).toLowerCase()));
            items.push({ name: n, kind: 'cue', parts: tracks, sniff: tracks[0] });
          }
        }
        for (const n of names) {
          const ext = path.extname(n).slice(1).toLowerCase();
          if (consumed.has(n.toLowerCase()) || ext === 'cue' || ext === 'm3u' || !ALL_ROM_EXT.has(ext)) continue;
          items.push({ name: n, kind: 'file', parts: [] });
        }
        for (const it of items) {
          state.files++;
          const abs = path.join(dir, it.name);
          let st;
          try { st = fs.statSync(abs); } catch { continue; }
          const rel = path.relative(root, abs);
          const existing = db.prepare('SELECT id, system, size, mtime FROM games WHERE path = ?').get(abs);
          let system = existing && existing.size === st.size && existing.mtime === Math.floor(st.mtimeMs) && !opts.force ? existing.system : null;
          if (!system) system = detectSystem(it.sniff && fs.existsSync(it.sniff) ? it.sniff : abs, rel, st.size, folderRules);
          if (!system || !BY_ID[system]) {
            if (state.unsorted.length < 500) state.unsorted.push({ path: abs, folder: path.relative(root, dir), root });
            continue;
          }
          // arcade BIOS / system sets (neogeo.zip, pgm.zip…) stay in the folder for the emulator but aren't games
          if ((system === 'arcade' || system === 'mame') && ARCADE_BIOS.has(path.basename(abs).toLowerCase().replace(/\.(zip|7z)$/, ''))) continue;
          // PS3 disc folders: the game is …/<Game>/PS3_GAME/USRDIR/EBOOT.BIN (named after <Game>); other files in it aren't games
          let t;
          if (system === 'ps3' && /[\\/]PS3_GAME[\\/]/i.test(abs)) {
            if (!/[\\/]PS3_GAME[\\/]USRDIR[\\/]EBOOT\.BIN$/i.test(abs)) continue;
            t = parseTitle(path.basename(path.resolve(dir, '..', '..')));
          } else t = parseTitle(it.name);
          rows.push({ abs, root, dir, system, st, t, it, existing });
        }
      }, offline);
      // Multi-disc grouping: "Game (Disc 1)", "Game (Disc 2)" in the same folder -> one entry
      const groups = new Map();
      for (const r of rows) {
        if (r.t.disc && r.it.kind !== 'm3u') {
          const k = `${r.system}|${r.dir}|${r.t.title}|${r.t.region || ''}`;
          if (!groups.has(k)) groups.set(k, []);
          groups.get(k).push(r);
        }
      }
      const drop = new Set();
      for (const g of groups.values()) {
        if (g.length < 2) continue;
        g.sort((a, b) => a.t.disc - b.t.disc);
        const main = g[0];
        main.it = { ...main.it, kind: 'multi', discs: g.map((r) => ({ file: r.abs, kind: r.it.kind, parts: r.it.parts })) };
        g.slice(1).forEach((r) => drop.add(r.abs));
      }
      tx(() => {
        const up = db.prepare(`INSERT INTO games(system, title, sort_title, file_name, path, root, size, mtime, kind, parts, region, tags, art, added_at, seen_scan)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
          ON CONFLICT(path) DO UPDATE SET system=excluded.system, title=CASE WHEN games.canon IS NOT NULL AND excluded.system IN ('arcade','mame') THEN games.title ELSE excluded.title END, sort_title=CASE WHEN games.canon IS NOT NULL AND excluded.system IN ('arcade','mame') THEN games.sort_title ELSE excluded.sort_title END, file_name=excluded.file_name,
            root=excluded.root, size=excluded.size, mtime=excluded.mtime, kind=excluded.kind, parts=excluded.parts, region=excluded.region,
            tags=excluded.tags, art=excluded.art, seen_scan=excluded.seen_scan,
            crc=CASE WHEN games.size = excluded.size AND games.mtime = excluded.mtime THEN games.crc ELSE NULL END,
            rom_crc=CASE WHEN games.size = excluded.size AND games.mtime = excluded.mtime THEN games.rom_crc ELSE NULL END,
            fp=CASE WHEN games.size = excluded.size AND games.mtime = excluded.mtime THEN games.fp ELSE NULL END,
            scraped_at=CASE WHEN games.size = excluded.size AND games.mtime = excluded.mtime THEN games.scraped_at ELSE NULL END`);
        for (const r of rows) {
          if (drop.has(r.abs)) continue;
          const parts = r.it.kind === 'multi' ? { discs: r.it.discs } : r.it.parts.length ? { files: r.it.parts } : null;
          up.run(r.system, r.t.title, r.t.sort, path.basename(r.abs), r.abs, root, r.st.size, Math.floor(r.st.mtimeMs), r.it.kind,
            parts ? JSON.stringify(parts) : null, r.t.region, JSON.stringify(r.t.tags), findArt(list, r.abs, r.system, r.t.title), Date.now(), stamp);
          state.games++;
        }
        // games behind an offline link keep their place until the drive comes back
        const gone = db.prepare('SELECT id, path FROM games WHERE root = ? AND (seen_scan IS NULL OR seen_scan <> ?)').all(root, stamp);
        const del = db.prepare('DELETE FROM games WHERE id = ?');
        const hide = db.prepare('UPDATE games SET offline = 1 WHERE id = ?');
        for (const g of gone) { if (offline.some((o) => g.path === o || g.path.startsWith(o + path.sep))) hide.run(g.id); else del.run(g.id); }
        db.prepare('UPDATE games SET offline = 0 WHERE root = ? AND seen_scan = ? AND offline = 1').run(root, stamp);
        state.offline = offline;
      });
    }
    // BIOS folders inside the game folders (RetroPie/Batocera copies, a "bios" folder next to the games) → _JD/bios
    for (const root of roots) { try { require('./biosimport').importFrom(root); } catch {} }
  } catch (e) {
    state.error = String(e && e.message || e);
    console.error('[scan]', e);
  } finally {
    state.running = false;
    state.root = null;
    state.finishedAt = Date.now();
    console.log(`[scan] ${state.games} games, ${state.unsorted.length} unsorted, ${((state.finishedAt - state.startedAt) / 1000).toFixed(1)}s`);
  }
  return state;
}

// ---- watch the master folder: new files are picked up a few seconds after they land ----
let watcher = null, watchT = null;
function watch() {
  try { if (watcher) watcher.close(); } catch {}
  try {
    watcher = fs.watch(config.master, { recursive: true }, (ev, file) => {
      if (!file || String(file).startsWith('_JD') || /(^|\/)\./.test(file)) return;
      clearTimeout(watchT);
      watchT = setTimeout(() => scan(config.master).then(() => module.exports.onScanned && module.exports.onScanned()), 4000);
    });
  } catch (e) { console.warn('[watch] not available:', e.message); }
}

// Drives coming and going (a USB drive switched back on, a NAS waking up): every minute check whether each
// game location is reachable; when one comes back (or disappears), rescan so its games show (or hide) by themselves.
const reach = new Map();
setInterval(() => {
  if (state.running) return;
  let changed = [];
  try {
    for (const r of db.prepare('SELECT path FROM locations').all()) {
      let up = false; try { up = fs.statSync(r.path).isDirectory() && fs.readdirSync(r.path).length > 0; } catch {}
      if (reach.has(r.path) && reach.get(r.path) !== up) changed.push(`${r.path} ${up ? 'is back' : 'went away'}`);
      reach.set(r.path, up);
    }
  } catch {}
  if (changed.length) {
    console.log('[scan] ' + changed.join('; ') + ' — rescanning');
    scan().then(() => module.exports.onScanned && module.exports.onScanned()).catch(() => {});
  }
}, 60e3).unref?.();

module.exports = { scan, state, allRoots, ensureSystemFolders, watch, UNSORTED };
