// DVR: record Live TV channels to a folder you choose — one show, or every new airing of a series
// (matched by title on that channel from the guide). Recordings are written as .ts while recording
// (safe if anything stops halfway), then turned into .mp4 so every device plays them.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const express = require('express');
const { db } = require('./db');
const { getSetting, setSetting } = require('../../core/db');
const auth = require('../../core/auth');
const U = require('./util');

db.exec(`
CREATE TABLE IF NOT EXISTS dvr_jobs (
  id INTEGER PRIMARY KEY, channel_id INTEGER, channel TEXT, title TEXT, sub TEXT, start INTEGER, stop INTEGER,
  status TEXT DEFAULT 'scheduled', file TEXT, size INTEGER, error TEXT, user_id INTEGER, rule_id INTEGER, created INTEGER,
  UNIQUE(channel_id, start)
);
CREATE TABLE IF NOT EXISTS dvr_rules (id INTEGER PRIMARY KEY, channel_id INTEGER, title TEXT, user_id INTEGER, keep INTEGER DEFAULT 0, created INTEGER);
`);

const settings = () => ({
  folder: getSetting('dvrFolder', path.join(U.mediaFolder(), 'Recordings')),
  padBefore: getSetting('dvrPadBefore', 1), padAfter: getSetting('dvrPadAfter', 3),
  maxAtOnce: getSetting('dvrMax', 2)
});
const running = new Map(); // job id -> { proc, file }
const safe = (s) => String(s || 'Recording').replace(/[\\/:*?"<>|]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Recording';
const stamp = (t) => { const d = new Date(t); const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}${p(d.getMinutes())}`; };

function channel(id) { return db.prepare('SELECT * FROM tv_channels WHERE id = ?').get(id); }
function headersFor(ch) {
  try { return require('./tv').upstreamHeaders(ch.id); } catch { return { 'user-agent': 'Mozilla/5.0' }; }
}

function startJob(j) {
  const s = settings(), ch = channel(j.channel_id);
  if (!ch) return db.prepare("UPDATE dvr_jobs SET status = 'failed', error = 'Channel is gone' WHERE id = ?").run(j.id);
  const dir = path.join(s.folder, safe(j.title));
  try { fs.mkdirSync(dir, { recursive: true }); } catch (e) { return db.prepare("UPDATE dvr_jobs SET status = 'failed', error = ? WHERE id = ?").run(`Can't write to ${s.folder}: ${e.message}`, j.id); }
  const base = path.join(dir, `${safe(j.title)} - ${stamp(j.start)}`);
  const ts = base + '.ts';
  const h = headersFor(ch);
  const secs = Math.max(30, Math.round((j.stop + s.padAfter * 60e3 - Date.now()) / 1000));
  const args = ['-v', 'error', '-nostdin', '-y', '-user_agent', h['user-agent'] || 'Mozilla/5.0'];
  if (h.referer) args.push('-referer', h.referer);
  args.push('-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', '10', '-i', ch.url, '-t', String(secs), '-map', '0:v:0?', '-map', '0:a?', '-c', 'copy', '-f', 'mpegts', ts);
  const proc = spawn('ffmpeg', args, { stdio: ['ignore', 'ignore', 'pipe'] });
  let err = '';
  proc.stderr.on('data', (d) => { err = (err + d).slice(-600); });
  running.set(j.id, { proc, file: ts });
  db.prepare("UPDATE dvr_jobs SET status = 'recording', file = ?, error = NULL WHERE id = ?").run(ts, j.id);
  console.log(`[dvr] recording ${j.title} on ${ch.name}`);
  proc.on('close', () => {
    running.delete(j.id);
    const cur = db.prepare('SELECT status FROM dvr_jobs WHERE id = ?').get(j.id);
    let size = 0; try { size = fs.statSync(ts).size; } catch {}
    if (size < 512 * 1024) {
      db.prepare("UPDATE dvr_jobs SET status = 'failed', error = ? WHERE id = ?").run(cur?.status === 'cancelled' ? 'Stopped' : (err.trim().split('\n').pop() || 'The channel didn’t send anything'), j.id);
      try { fs.rmSync(ts, { force: true }); } catch {}
      return;
    }
    // .ts -> .mp4 (no re-encode), so it plays in every browser and TV
    const mp4 = base + '.mp4';
    const fin = spawn('ffmpeg', ['-v', 'error', '-nostdin', '-y', '-i', ts, '-map', '0', '-c', 'copy', '-c:a', 'aac', '-movflags', '+faststart', mp4], { stdio: 'ignore' });
    fin.on('close', (code) => {
      let out = ts;
      if (code === 0) { try { if (fs.statSync(mp4).size > 0) { fs.rmSync(ts, { force: true }); out = mp4; } } catch {} }
      let sz = 0; try { sz = fs.statSync(out).size; } catch {}
      db.prepare("UPDATE dvr_jobs SET status = 'done', file = ?, size = ? WHERE id = ?").run(out, sz, j.id);
      console.log(`[dvr] finished ${j.title} (${Math.round(sz / 1048576)} MB)`);
    });
  });
}

// Every new airing of a series rule within the next day becomes a job
function applyRules() {
  const now = Date.now();
  const rules = db.prepare('SELECT * FROM dvr_rules').all();
  for (const r of rules) {
    const ch = channel(r.channel_id);
    if (!ch?.tvg_id) continue;
    const progs = db.prepare('SELECT start, stop, title, sub FROM tv_epg WHERE tvg_id = ? AND title = ? AND start > ? AND start < ?').all(ch.tvg_id, r.title, now, now + 24 * 3600e3);
    for (const p of progs) {
      db.prepare('INSERT OR IGNORE INTO dvr_jobs(channel_id, channel, title, sub, start, stop, user_id, rule_id, created) VALUES(?,?,?,?,?,?,?,?,?)').run(ch.id, ch.name, p.title, p.sub || null, p.start, p.stop, r.user_id, r.id, now);
    }
  }
}
function tick() {
  try {
    applyRules();
    const s = settings(), now = Date.now();
    // stop anything past its end (ffmpeg's -t normally does this)
    for (const [id, r] of running) { const j = db.prepare('SELECT stop FROM dvr_jobs WHERE id = ?').get(id); if (!j || now > j.stop + (s.padAfter + 2) * 60e3) r.proc.kill('SIGINT'); }
    const due = db.prepare("SELECT * FROM dvr_jobs WHERE status = 'scheduled' AND start - ? <= ? ORDER BY start").all(s.padBefore * 60e3, now);
    for (const j of due) {
      if (j.stop < now) { db.prepare("UPDATE dvr_jobs SET status = 'failed', error = 'Missed (the server was off)' WHERE id = ?").run(j.id); continue; }
      if (running.size >= s.maxAtOnce) { db.prepare("UPDATE dvr_jobs SET status = 'failed', error = ? WHERE id = ?").run(`Skipped — already recording ${running.size} shows (limit in Settings)`, j.id); continue; }
      startJob(j);
    }
  } catch (e) { console.error('[dvr]', e.message); }
}
// After a restart, anything that was mid-recording is finished with what it has
db.prepare("UPDATE dvr_jobs SET status = 'failed', error = 'The server restarted while recording' WHERE status = 'recording'").run();
setInterval(tick, 20e3).unref();
setTimeout(tick, 5000).unref();

// ---------- API ----------
const r = express.Router();
const json = express.json();
const row = (j) => ({ ...j, file: undefined, hasFile: !!(j.file && j.status === 'done'), mine: undefined });
r.get('/', (req, res) => {
  const jobs = db.prepare("SELECT * FROM dvr_jobs WHERE status != 'cancelled' ORDER BY CASE status WHEN 'recording' THEN 0 WHEN 'scheduled' THEN 1 ELSE 2 END, CASE WHEN status = 'scheduled' THEN start ELSE -start END LIMIT 500").all();
  const rules = db.prepare('SELECT r.*, c.name channel FROM dvr_rules r LEFT JOIN tv_channels c ON c.id = r.channel_id ORDER BY r.title').all();
  res.json({ jobs: jobs.map(row), rules, recording: running.size, settings: req.user.role === 'admin' ? settings() : undefined });
});
// Record one airing ({channelId, start, stop, title}) or a series ({channelId, title, series: true})
r.post('/', json, (req, res) => {
  const b = req.body || {}, ch = channel(Number(b.channelId));
  if (!ch) return res.status(400).json({ error: 'Pick a channel' });
  const title = String(b.title || ch.name).slice(0, 120);
  if (b.series) {
    if (!db.prepare('SELECT 1 FROM dvr_rules WHERE channel_id = ? AND title = ?').get(ch.id, title)) db.prepare('INSERT INTO dvr_rules(channel_id, title, user_id, created) VALUES(?,?,?,?)').run(ch.id, title, req.user.id, Date.now());
    applyRules(); tick();
    return res.json({ ok: true, series: true });
  }
  const start = Number(b.start) || Date.now(), stop = Number(b.stop) || start + 60 * 60e3;
  if (stop <= Date.now()) return res.status(400).json({ error: 'That show has already ended' });
  if (stop - start > 8 * 3600e3) return res.status(400).json({ error: 'Recordings are limited to 8 hours' });
  db.prepare('INSERT OR IGNORE INTO dvr_jobs(channel_id, channel, title, sub, start, stop, user_id, created) VALUES(?,?,?,?,?,?,?,?)').run(ch.id, ch.name, title, b.sub ? String(b.sub).slice(0, 200) : null, start, stop, req.user.id, Date.now());
  tick();
  res.json({ ok: true });
});
r.delete('/rules/:id', (req, res) => {
  const rule = db.prepare('SELECT * FROM dvr_rules WHERE id = ?').get(Number(req.params.id));
  if (!rule) return res.json({ ok: true });
  if (rule.user_id !== req.user.id && req.user.role !== 'admin') return res.status(403).json({ error: 'Not yours' });
  db.prepare('DELETE FROM dvr_rules WHERE id = ?').run(rule.id);
  db.prepare("DELETE FROM dvr_jobs WHERE rule_id = ? AND status = 'scheduled'").run(rule.id);
  res.json({ ok: true });
});
// Cancel a scheduled one, stop a recording, or delete a finished one (and its file)
r.delete('/:id', (req, res) => {
  const j = db.prepare('SELECT * FROM dvr_jobs WHERE id = ?').get(Number(req.params.id));
  if (!j) return res.json({ ok: true });
  if (j.user_id !== req.user.id && req.user.role !== 'admin') return res.status(403).json({ error: 'Only who set it up (or an admin) can remove it' });
  if (running.has(j.id)) { db.prepare("UPDATE dvr_jobs SET status = 'cancelled' WHERE id = ?").run(j.id); running.get(j.id).proc.kill('SIGINT'); return res.json({ ok: true, stopped: true }); }
  if (j.file && j.status === 'done' && req.query.keepFile !== '1') { try { fs.rmSync(j.file, { force: true }); } catch {} }
  db.prepare('DELETE FROM dvr_jobs WHERE id = ?').run(j.id);
  res.json({ ok: true });
});
r.get('/:id/file', (req, res) => {
  const j = db.prepare('SELECT * FROM dvr_jobs WHERE id = ?').get(Number(req.params.id));
  if (!j?.file || !fs.existsSync(j.file)) return res.status(404).end();
  res.sendFile(j.file, { dotfiles: 'allow', headers: { 'Content-Type': j.file.endsWith('.mp4') ? 'video/mp4' : 'video/mp2t' } });
});
r.get('/settings', (req, res) => res.json(settings()));
r.put('/settings', auth.requireAdmin, json, (req, res) => {
  const b = req.body || {};
  if (b.folder !== undefined) {
    const f = path.resolve(String(b.folder));
    try { fs.mkdirSync(f, { recursive: true }); fs.accessSync(f, fs.constants.W_OK); } catch (e) { return res.status(400).json({ error: `Can't write to that folder: ${e.message}` }); }
    setSetting('dvrFolder', f);
  }
  for (const [k, key, lo, hi] of [['padBefore', 'dvrPadBefore', 0, 30], ['padAfter', 'dvrPadAfter', 0, 60], ['maxAtOnce', 'dvrMax', 1, 6]]) if (b[k] !== undefined) setSetting(key, Math.max(lo, Math.min(hi, Math.round(Number(b[k]) || 0))));
  res.json(settings());
});

const stats = () => ({ recording: [...running.keys()].map((id) => db.prepare('SELECT title, channel, stop FROM dvr_jobs WHERE id = ?').get(id)).filter(Boolean), scheduled: db.prepare("SELECT COUNT(*) n FROM dvr_jobs WHERE status = 'scheduled'").get().n, folder: settings().folder });
module.exports = { router: r, stats, settings };
