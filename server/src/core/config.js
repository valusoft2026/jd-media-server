const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const read = (f, d) => { try { return fs.readFileSync(path.join(ROOT, f), 'utf8').trim(); } catch { return d; } };
const bool = (v, d) => (v === undefined || v === '' ? d : /^(1|true|yes|on)$/i.test(v));

// App data (database, login secret). Games, art and saves live in the master location instead.
const DATA = process.env.JD_DATA || (fs.existsSync('/data') ? '/data' : path.join(ROOT, 'data'));
fs.mkdirSync(DATA, { recursive: true });
const EJS_DIR = process.env.EJS_DIR || (fs.existsSync('/app/ejs') ? '/app/ejs' : path.join(ROOT, 'ejs'));

// ---- Master games location ----
// Holds one folder per system (real games or links to other locations) and _JD/ with art, info, saves, BIOS.
const MASTER_FILE = path.join(DATA, 'master.json');
const DEFAULT_MASTER = process.env.MASTER_FOLDER || (fs.existsSync('/games') ? '/games' : path.join(DATA, 'games'));
let master = DEFAULT_MASTER;
try { master = JSON.parse(fs.readFileSync(MASTER_FILE, 'utf8')).path || DEFAULT_MASTER; } catch {}

const JD_SUBDIRS = ['artwork', 'saves', 'bios', 'gamedb', 'cache'];
function ensureMaster(p) {
  fs.mkdirSync(p, { recursive: true });
  for (const d of JD_SUBDIRS) fs.mkdirSync(path.join(p, '_JD', d), { recursive: true });
}
ensureMaster(master);

// Folders the folder browser may show (in Docker these host paths are mounted at the same path)
const BROWSE_ROOTS = (process.env.BROWSE_ROOTS || '/media;/mnt;/home;/srv;/games;/host;/Volumes;/Users').split(';').map((p) => p.trim()).filter(Boolean);

const config = {
  name: 'JD Media Server',
  version: read('VERSION', '0.0.0'),
  build: read('BUILD', 'dev'),
  port: Number(process.env.PORT || 8484),
  DATA,
  EJS_DIR,
  WEB_DIR: path.join(ROOT, 'web'),
  BROWSE_ROOTS,
  get master() { return master; },
  setMaster(p) {
    ensureMaster(p);
    master = p;
    fs.writeFileSync(MASTER_FILE, JSON.stringify({ path: p }));
  },
  ensureMaster,
  dirs: {},
  // Extra read-only roots that are scanned in place (no links): ROM_PATHS (; separated)
  extraRoots: () => (process.env.ROM_PATHS || '').split(';').map((p) => p.trim()).filter(Boolean),
  password: process.env.APP_PASSWORD || '',
  trustLan: bool(process.env.TRUST_LAN, true),
  trustProxy: bool(process.env.TRUST_PROXY, true),
  allowInternetDefault: bool(process.env.ALLOW_INTERNET, true),
  turn: { url: process.env.TURN_URL || '', secret: process.env.TURN_SECRET || '', stun: process.env.STUN_URL || '' }
};
for (const d of JD_SUBDIRS) Object.defineProperty(config.dirs, d, { enumerable: true, get: () => path.join(master, '_JD', d) });

module.exports = config;
