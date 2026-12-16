// Game locations: folders anywhere (drives, NAS, mounted Pi images) linked into the master
// location's system folders with symbolic links. Nothing is copied or moved.
const fs = require('fs');
const path = require('path');
const config = require('../../core/config');
const { db } = require('../../core/db');
const { SYSTEMS, BY_ID, HINT_MAP } = require('./systems');

db.exec(`CREATE TABLE IF NOT EXISTS locations (
  id INTEGER PRIMARY KEY, path TEXT UNIQUE NOT NULL, mode TEXT NOT NULL, links TEXT, added_at INTEGER
)`);

const inside = (p, root) => p === root || p.startsWith(root.endsWith(path.sep) ? root : root + path.sep);
function allowed(p) {
  const abs = path.resolve(p);
  return config.BROWSE_ROOTS.some((r) => inside(abs, r)) || inside(abs, config.master);
}

// Folder browser: lists sub-folders and how many game-looking files each has at the top level.
const { ALL_ROM_EXT } = require('./systems');
function browse(p) {
  if (!p) {
    const roots = config.BROWSE_ROOTS.filter((r) => { try { return fs.statSync(r).isDirectory(); } catch { return false; } }).map((r) => ({ name: r === '/host' ? 'Whole server (read-only)' : r, path: r }));
    return { path: '', parent: null, dirs: [...require('../../core/drives').drives(config.BROWSE_ROOTS), ...roots] };
  }
  const abs = path.resolve(p);
  if (!allowed(abs)) throw new Error('That folder is outside the places JD can see');
  const out = [];
  let files = 0;
  for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
    if (e.name.startsWith('.') || e.name === '_JD') continue;
    const full = path.join(abs, e.name);
    let isDir = e.isDirectory();
    if (e.isSymbolicLink()) { try { isDir = fs.statSync(full).isDirectory(); } catch { continue; } }
    if (isDir) out.push({ name: e.name, path: full, system: HINT_MAP[e.name.toLowerCase()] || null });
    else if (ALL_ROM_EXT.has(path.extname(e.name).slice(1).toLowerCase())) files++;
  }
  out.sort((a, b) => a.name.localeCompare(b.name));
  const parent = config.BROWSE_ROOTS.includes(abs) ? '' : path.dirname(abs);
  return { path: abs, parent, dirs: out, gameFiles: files, guess: guessLayout(abs) };
}

// Find a RetroPie / Batocera / Recalbox style "roms" folder: sub-folders named after systems.
function systemSubfolders(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory() || e.isSymbolicLink())
      .map((e) => ({ name: e.name, path: path.join(dir, e.name), system: HINT_MAP[e.name.toLowerCase()] }))
      .filter((x) => x.system);
  } catch { return []; }
}
function findRomsFolder(dir, depth = 0) {
  if (depth > 5) return null;
  const subs = systemSubfolders(dir);
  if (subs.length >= 2) return dir;
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return null; }
  // likely spots first
  const pri = (n) => (/^(roms|userdata|share|recalbox|retropie|home|pi)$/i.test(n) ? 0 : 1);
  for (const e of entries.filter((x) => x.isDirectory() && !x.name.startsWith('.')).sort((a, b) => pri(a.name) - pri(b.name))) {
    if (/^(proc|sys|dev|usr|lib|bin|sbin|boot|etc|var|tmp|run|snap)$/i.test(e.name)) continue;
    const hit = findRomsFolder(path.join(dir, e.name), depth + 1);
    if (hit) return hit;
  }
  return null;
}
function guessLayout(abs) {
  const own = HINT_MAP[path.basename(abs).toLowerCase()];
  if (own) return { kind: 'system', system: own };
  const subs = systemSubfolders(abs);
  if (subs.length >= 2) return { kind: 'collection', systems: subs.map((s) => s.system) };
  return null;
}

function linkName(target, sysFolder) {
  // "<folder name> (link)" and a number if it's taken
  let base = path.basename(target) + ' (link)';
  let name = base, n = 2;
  while (true) {
    const p = path.join(sysFolder, name);
    let st = null;
    try { st = fs.lstatSync(p); } catch {}
    if (!st) return p;
    if (st.isSymbolicLink() && fs.readlinkSync(p) === target) return p;
    name = `${base} ${n++}`;
  }
}

/**
 * Add a location. mode: a system id, or 'auto' (folder of system folders, e.g. a Pi image's roms folder).
 * Returns the links made.
 */
function addLocation(p, mode = 'auto', opts = {}) {
  const abs = path.resolve(p);
  if (!allowed(abs)) throw new Error('That folder is outside the places JD can see');
  if (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) throw new Error('Folder not found');
  if (inside(abs, config.master)) throw new Error('That folder is already inside the master location');
  const links = [];
  const pairs = [];
  const make = (target, sysId) => {
    if (opts.copy) { pairs.push({ target, system: sysId }); return; }
    const sysFolder = path.join(config.master, BY_ID[sysId].folder);
    fs.mkdirSync(sysFolder, { recursive: true });
    const lp = linkName(target, sysFolder);
    if (!fs.existsSync(lp)) fs.symlinkSync(target, lp, 'dir');
    links.push({ system: sysId, link: lp, target });
  };
  if (mode !== 'auto') {
    if (!BY_ID[mode]) throw new Error('Unknown system');
    make(abs, mode);
  } else {
    const own = HINT_MAP[path.basename(abs).toLowerCase()];
    if (own) make(abs, own);
    else {
      const roms = findRomsFolder(abs);
      if (!roms) throw new Error('No system folders found here. Pick the system for this folder instead.');
      for (const s of systemSubfolders(roms)) make(s.path, s.system);
    }
  }
  if (opts.copy) { startCopy(pairs); return pairs.map((x) => ({ system: x.system, target: x.target, copy: true })); }
  db.prepare('INSERT INTO locations(path, mode, links, added_at) VALUES(?,?,?,?) ON CONFLICT(path) DO UPDATE SET mode=excluded.mode, links=excluded.links')
    .run(abs, mode, JSON.stringify(links), Date.now());
  return links;
}

// ---- copy a location into the master folder (background job with progress) ----
const copyState = { running: false, files: 0, totalFiles: 0, bytes: 0, totalBytes: 0, current: '', error: null, finishedAt: null, onDone: null };
async function listFiles(dir, out = []) {
  for (const e of await fs.promises.readdir(dir, { withFileTypes: true })) {
    if (e.name.startsWith('.')) continue;
    const full = path.join(dir, e.name);
    let st;
    try { st = await fs.promises.stat(full); } catch { continue; }
    if (st.isDirectory()) await listFiles(full, out);
    else if (st.isFile()) out.push({ full, size: st.size });
  }
  return out;
}
async function startCopy(pairs) {
  if (copyState.running) throw new Error('A copy is already running');
  Object.assign(copyState, { running: true, files: 0, totalFiles: 0, bytes: 0, totalBytes: 0, current: '', error: null, finishedAt: null });
  try {
    const jobs = [];
    for (const { target, system } of pairs) {
      const dest = path.join(config.master, BY_ID[system].folder, path.basename(target));
      for (const f of await listFiles(target)) jobs.push({ src: f.full, size: f.size, dst: path.join(dest, path.relative(target, f.full)) });
    }
    copyState.totalFiles = jobs.length;
    copyState.totalBytes = jobs.reduce((n, j) => n + j.size, 0);
    for (const j of jobs) {
      copyState.current = path.basename(j.src);
      let skip = false;
      try { skip = (await fs.promises.stat(j.dst)).size === j.size; } catch {}
      if (!skip) {
        await fs.promises.mkdir(path.dirname(j.dst), { recursive: true });
        await fs.promises.copyFile(j.src, j.dst + '.part');
        await fs.promises.rename(j.dst + '.part', j.dst);
      }
      copyState.files++; copyState.bytes += j.size;
    }
  } catch (e) { copyState.error = e.message; console.error('[copy]', e); }
  finally {
    copyState.running = false; copyState.current = ''; copyState.finishedAt = Date.now();
    if (copyState.onDone) copyState.onDone();
  }
}

function removeLocation(p) {
  const row = db.prepare('SELECT * FROM locations WHERE path = ?').get(p);
  if (!row) return;
  for (const l of JSON.parse(row.links || '[]')) {
    try { if (fs.lstatSync(l.link).isSymbolicLink() && inside(l.link, config.master)) fs.unlinkSync(l.link); } catch {}
  }
  db.prepare('DELETE FROM locations WHERE path = ?').run(p);
}

function list() {
  return db.prepare('SELECT * FROM locations ORDER BY added_at').all().map((r) => {
    let online = false;
    try { online = fs.statSync(r.path).isDirectory(); } catch {}
    const links = JSON.parse(r.links || '[]');
    const games = links.reduce((n, l) => n + db.prepare("SELECT COUNT(*) n FROM games WHERE path LIKE ? ESCAPE '\\'").get(l.link.replace(/[\\%_]/g, '\\$&') + '/%').n, 0);
    return { path: r.path, mode: r.mode, online, games, systems: [...new Set(links.map((l) => l.system))] };
  });
}

// Move the master location. Art, info and saves move with it; games and links are left alone and
// the old master is added as a location so nothing disappears.
function setMaster(p) {
  const abs = path.resolve(p);
  if (!allowed(abs)) throw new Error('That folder is outside the places JD can see');
  const old = config.master;
  if (abs === old) return;
  config.ensureMaster(abs);
  fs.accessSync(abs, fs.constants.W_OK);
  for (const d of ['artwork', 'saves', 'bios', 'gamedb']) {
    const from = path.join(old, '_JD', d), to = path.join(abs, '_JD', d);
    try { fs.cpSync(from, to, { recursive: true, force: false, errorOnExist: false }); } catch {}
  }
  config.setMaster(abs);
  // repoint stored artwork paths that lived in the old _JD folder
  db.prepare("UPDATE games SET art = replace(art, ?, ?) WHERE art LIKE ?").run(path.join(old, '_JD'), path.join(abs, '_JD'), path.join(old, '_JD') + '%');
  try {
    const hasGames = SYSTEMS.some((s) => { try { return fs.readdirSync(path.join(old, s.folder)).length > 0; } catch { return false; } });
    if (hasGames && !inside(abs, old)) addLocation(old, 'auto');
  } catch {}
}

module.exports = { browse, addLocation, removeLocation, list, setMaster, allowed, copyState };
