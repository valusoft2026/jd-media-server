// Server dashboard (admins): machine health (CPU, memory, graphics card, disks), what's happening right now
// (people watching, conversions, streamed consoles, lobbies, recordings) and the server's recent log.
const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');
const config = require('../../core/config');
const auth = require('../../core/auth');

// ---- recent log lines (kept in memory) ----
const LOG = [];
for (const level of ['log', 'warn', 'error']) {
  const orig = console[level].bind(console);
  console[level] = (...a) => {
    try { if (/ExperimentalWarning|--trace-warnings/.test(String(a[0]))) return orig(...a); LOG.push({ t: Date.now(), level, msg: a.map((x) => (typeof x === 'string' ? x : x instanceof Error ? x.message : JSON.stringify(x))).join(' ').slice(0, 600) }); if (LOG.length > 400) LOG.splice(0, LOG.length - 400); } catch {}
    orig(...a);
  };
}

// ---- CPU use, sampled ----
let lastCpu = null, cpuPct = 0;
function sampleCpu() {
  try {
    const l = fs.readFileSync('/proc/stat', 'utf8').split('\n')[0].trim().split(/\s+/).slice(1).map(Number);
    const idle = l[3] + (l[4] || 0), total = l.reduce((a, b) => a + b, 0);
    if (lastCpu) { const dt = total - lastCpu.total, di = idle - lastCpu.idle; cpuPct = dt > 0 ? Math.round((1 - di / dt) * 100) : 0; }
    lastCpu = { idle, total };
  } catch { cpuPct = Math.round((os.loadavg()[0] / os.cpus().length) * 100); }
}
sampleCpu(); setInterval(sampleCpu, 2000).unref();
const hist = { cpu: [], gpu: [] };

function memory() {
  try {
    const m = Object.fromEntries(fs.readFileSync('/proc/meminfo', 'utf8').split('\n').filter(Boolean).map((l) => { const [k, v] = l.split(':'); return [k, parseInt(v, 10) * 1024]; }));
    return { total: m.MemTotal, used: m.MemTotal - m.MemAvailable };
  } catch { return { total: os.totalmem(), used: os.totalmem() - os.freemem() }; }
}
const rd = (f) => { try { return fs.readFileSync(f, 'utf8').trim(); } catch { return null; } };
function gpus() {
  const out = [];
  let cards = []; try { cards = fs.readdirSync('/sys/class/drm').filter((n) => /^card\d+$/.test(n)); } catch {}
  for (const c of cards) {
    const d = `/sys/class/drm/${c}/device`;
    const vram = Number(rd(`${d}/mem_info_vram_total`)) || 0;
    const busy = rd(`${d}/gpu_busy_percent`);
    if (busy === null && !vram) continue;
    let temp = null;
    try { const hw = fs.readdirSync(`${d}/hwmon`)[0]; const t = rd(`${d}/hwmon/${hw}/temp1_input`); if (t) temp = Math.round(Number(t) / 1000); } catch {}
    const id = (rd(`${d}/uevent`) || '').match(/PCI_ID=(\w+):(\w+)/);
    const name = id && id[2].toUpperCase() === '66AF' ? 'Radeon VII' : vram > 2 ** 32 ? `Graphics card (${Math.round(vram / 2 ** 30)} GB)` : 'Built-in graphics';
    out.push({ card: c, name, busy: busy === null ? null : Number(busy), vramUsed: Number(rd(`${d}/mem_info_vram_used`)) || 0, vram, temp });
  }
  return out.sort((a, b) => b.vram - a.vram);
}
function disks() {
  const paths = new Map([['Games', config.master], ['JD data', config.DATA]]);
  try { paths.set('Videos & photos copies', require('../media/util').mediaFolder()); } catch {}
  try { paths.set('DVR recordings', require('../media/dvr').settings().folder); } catch {}
  try { const { db } = require('../media/db'); for (const s of db.prepare("SELECT DISTINCT path FROM media_sources WHERE mode != 'cloud'").all()) paths.set(path.basename(s.path) || s.path, s.path); } catch {}
  const seen = new Map();
  for (const [label, p] of paths) {
    try {
      let q = p; while (q && !fs.existsSync(q)) q = path.dirname(q);
      const st = fs.statfsSync(q), dev = fs.statSync(q).dev;
      const total = st.blocks * st.bsize, free = st.bavail * st.bsize;
      if (seen.has(dev)) { seen.get(dev).labels.push(label); continue; }
      seen.set(dev, { labels: [label], path: p, total, used: total - free, free });
    } catch {}
  }
  return [...seen.values()];
}
function activity() {
  const a = { watching: [], conversions: [], consoles: [], lobbies: [], recordings: [], optimizing: null, scans: [] };
  try {
    const { db } = require('../media/db');
    a.watching = db.prepare(`SELECT u.name, i.title, i.kind, m.position FROM user_media m JOIN users u ON u.id = m.user_id JOIN media_items i ON i.id = m.item_id WHERE m.updated_at > ? ORDER BY m.updated_at DESC`).all(Date.now() - 90e3);
  } catch {}
  try { a.conversions = [...require('../media/stream').active.values()].map((x) => ({ user: x.user, title: x.item, mode: x.mode, mins: Math.round((Date.now() - x.started) / 60000) })); } catch {}
  try { const o = require('../media/optimize').state; if (o.running) a.optimizing = { current: o.current, done: o.done, todo: o.todo }; } catch {}
  try { const s = require('../streamer').sessionsInfo(); a.consoles = s; } catch {}
  try { for (const room of require('../party/party').rooms.values()) if (room.members.size) a.lobbies.push({ id: room.lobbyId, people: [...room.members.values()].map((m) => m.name), game: room.game?.title || null, server: !!room.srv }); } catch {}
  try { a.recordings = require('../media/dvr').stats().recording; } catch {}
  try { const m = require('../media/scanner').state; if (m.running) a.scans.push(`Videos & photos: ${m.phase || 'scanning'}`); } catch {}
  try { const g = require('../arcade/scanner').state; if (g.running) a.scans.push('Games: finding files'); } catch {}
  return a;
}

const r = express.Router();
r.use(auth.requireAdmin);
r.get('/status', (req, res) => {
  const g = gpus(), mem = memory();
  hist.cpu.push(cpuPct); if (hist.cpu.length > 90) hist.cpu.shift();
  hist.gpu.push(g[0]?.busy ?? 0); if (hist.gpu.length > 90) hist.gpu.shift();
  let version = ''; try { version = fs.readFileSync(path.join(__dirname, '../../../../VERSION'), 'utf8').trim(); } catch {}
  res.json({
    version, uptime: Math.round(process.uptime()), hostUptime: Math.round(os.uptime()),
    cpu: { pct: cpuPct, cores: os.cpus().length, model: (os.cpus()[0]?.model || '').replace(/\s+/g, ' ').trim(), load: os.loadavg().map((x) => Math.round(x * 100) / 100) },
    mem, gpus: g, disks: disks(), hist, activity: activity(),
    errors: LOG.filter((l) => l.level === 'error' && l.t > Date.now() - 24 * 3600e3).length
  });
});
r.get('/logs', (req, res) => {
  const lvl = String(req.query.level || '');
  res.json(LOG.filter((l) => !lvl || l.level === lvl).slice(-300).reverse());
});
module.exports = { router: r };
