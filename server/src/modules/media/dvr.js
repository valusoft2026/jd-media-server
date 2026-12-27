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

// open = "keep recording until I stop it"; locked = never deleted to make room; ekey = which episode; secs = how long it really recorded
const cols = db.prepare('PRAGMA table_info(dvr_jobs)').all().map((c) => c.name);
for (const c of ['open INTEGER DEFAULT 0', 'locked INTEGER DEFAULT 0', 'ekey TEXT', 'secs INTEGER DEFAULT 0', 'res TEXT', 'fixed INTEGER DEFAULT 0']) if (!cols.includes(c.split(' ')[0])) db.exec(`ALTER TABLE dvr_jobs ADD COLUMN ${c}`);
// mode: new = new episodes only, all = repeats too; keep = how many to keep (0 = all of them)
if (!db.prepare('PRAGMA table_info(dvr_rules)').all().some((c) => c.name === 'mode')) db.exec("ALTER TABLE dvr_rules ADD COLUMN mode TEXT DEFAULT 'new'");
const MAX = 8 * 3600e3;            // nothing records longer than this, so a forgotten recording can't fill the drive
const GB = 1e9;
const MARK = '.jd-recordings';     // left in the folder: if it's missing the drive isn't connected, and nothing may be written there

const settings = () => ({
  folder: getSetting('dvrFolder', path.join(U.mediaFolder(), 'Recordings')),
  padBefore: getSetting('dvrPadBefore', 1), padAfter: getSetting('dvrPadAfter', 3),
  maxAtOnce: getSetting('dvrMax', 2),
  limitGB: getSetting('dvrLimitGB', 0),          // 0 = no limit
  reserveGB: getSetting('dvrReserveGB', 10),     // always left free on the drive
  whenFull: getSetting('dvrWhenFull', 'stop')    // stop = you make room yourself, oldest = the oldest recordings go first
});
const running = new Map(); // job id -> { proc, base, part, strikes, stopping, timer, began, note }
const safe = (s) => String(s || 'Recording').replace(/[\\/:*?"<>|]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Recording';
const stamp = (t) => { const d = new Date(t); const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}${p(d.getMinutes())}`; };
const getJob = (id) => db.prepare('SELECT * FROM dvr_jobs WHERE id = ?').get(id);
const sizeOf = (f) => { try { return fs.statSync(f).size; } catch { return 0; } };

function channel(id) { return db.prepare('SELECT * FROM tv_channels WHERE id = ?').get(id); }
function headersFor(ch) {
  try { return require('./tv').upstreamHeaders(ch.id); } catch { return { 'user-agent': 'Mozilla/5.0' }; }
}

// ---------- space ----------
const disk = { online: true, free: 0, size: 0, known: false };
// a drive that was unplugged or a NAS that is off must not freeze JD: ask in the background, and give up after a few seconds
const within = (p, ms = 4000) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error('the drive doesn’t answer')), ms).unref())]);
async function checkDisk() {
  const { folder } = settings();
  try {
    if (getSetting('dvrMark', null) !== folder) {              // first time in this folder (JD's own default folder is made here)
      if (!getSetting('dvrFolder', null)) await within(fs.promises.mkdir(folder, { recursive: true }));
      await within(fs.promises.writeFile(path.join(folder, MARK), 'JD Media Server keeps its recordings here. This file tells JD the drive is connected.\n'));
      setSetting('dvrMark', folder);
    } else await within(fs.promises.access(path.join(folder, MARK)));
    const f = await within(fs.promises.statfs(folder));
    Object.assign(disk, { online: true, free: f.bavail * f.bsize, size: f.blocks * f.bsize, known: true });
  } catch { Object.assign(disk, { online: false, free: 0, size: 0, known: true }); }
}
const partsOf = (base) => { const l = []; for (let i = 1; i < 500; i++) { const f = i === 1 ? `${base}.ts` : `${base}.part${i}.ts`; if (!fs.existsSync(f)) break; l.push(f); } return l; };
const perHour = () => { const x = db.prepare("SELECT SUM(size) b, SUM(secs) s FROM dvr_jobs WHERE status = 'done' AND secs > 300").get(); return x.s > 1800 ? (x.b / x.s) * 3600 : 3 * GB; };
function space() {
  const s = settings();
  const inside = s.folder + path.sep;        // the limit is for this folder: recordings left on another drive don't count
  let used = db.prepare("SELECT COALESCE(SUM(size), 0) n FROM dvr_jobs WHERE status = 'done' AND substr(file, 1, ?) = ?").get(inside.length, inside).n;
  if (disk.online) for (const st of running.values()) if (st.base.startsWith(inside)) used += partsOf(st.base).reduce((n, f) => n + sizeOf(f), 0);
  const limit = s.limitGB * GB, byDisk = disk.known && disk.online ? disk.free - s.reserveGB * GB : Infinity, byLimit = limit ? limit - used : Infinity;
  const left = Math.min(byDisk, byLimit), rate = perHour();
  const next = db.prepare("SELECT COALESCE(SUM(stop - MAX(start, ?)), 0) n FROM dvr_jobs WHERE status IN ('scheduled','recording') AND open = 0 AND start < ?").get(Date.now(), Date.now() + 48 * 3600e3).n;
  return { online: disk.online, used, limit, free: disk.free, size: disk.size, left: Number.isFinite(left) ? Math.max(0, left) : null, full: left <= 0, why: left > 0 ? null : byLimit <= byDisk ? 'limit' : 'disk', hours: Number.isFinite(left) ? Math.max(0, left) / rate : null, need: (next / 3600e3) * rate, whenFull: s.whenFull };
}
const fullText = (sp) => !sp.online ? 'The recording drive isn’t connected' : sp.why === 'disk' ? 'The recording drive is full. Delete some recordings to make room' : `Recordings have reached the ${settings().limitGB} GB limit. Delete some to make room`;
function removeJob(j) {
  dropWatch(j.id);
  if (j.file && j.status === 'done') fs.rmSync(j.file, { force: true });
  try { if (j.file) fs.rmdirSync(path.dirname(j.file)); } catch {}         // only goes if it's empty
  // a series remembers what it already recorded, so a deleted episode doesn't come back with the next repeat
  if (j.rule_id && db.prepare('SELECT 1 FROM dvr_rules WHERE id = ?').get(j.rule_id)) db.prepare("UPDATE dvr_jobs SET status = 'gone', file = NULL, size = 0 WHERE id = ?").run(j.id);
  else db.prepare('DELETE FROM dvr_jobs WHERE id = ?').run(j.id);
}
// Only when the owner chose "delete the oldest": frees space until `bytes` fit
function makeRoom(bytes) {
  const s = settings();
  let sp = space();
  if (s.whenFull !== 'oldest' || !sp.online || sp.left === null || sp.left > bytes) return sp;
  for (const j of db.prepare("SELECT * FROM dvr_jobs WHERE status = 'done' AND locked = 0 ORDER BY start").all()) {
    if (!j.file || !j.file.startsWith(s.folder + path.sep)) continue;     // on another drive: deleting it wouldn't help
    try { removeJob(j); } catch { continue; }
    disk.free += j.size || 0;
    console.log(`[dvr] deleted the oldest recording to make room: ${j.title} (${Math.round((j.size || 0) / 1048576)} MB)`);
    sp = space();
    if (sp.left === null || sp.left > bytes) break;
  }
  return sp;
}

// ---------- watching while it records ----------
const { TsIndex, playlist } = require('./tsindex');
const watch = new Map();      // job id -> { base, parts: [TsIndex], over, seen }
function watchOf(id, base) {
  if (!watch.has(id)) watch.set(id, { base, parts: partsOf(base).map((f) => new TsIndex(f)), over: false, seen: 0 });
  return watch.get(id);
}
// The pieces go once the finished file is there, unless someone is still watching them
function dropWatch(id) {
  const w = watch.get(id); if (!w) return;
  watch.delete(id); clearInterval(w.timer);
  const j = getJob(id);
  if (w.over && (!j || !j.file || j.file.endsWith('.mp4'))) for (const f of partsOf(w.base)) fs.rmSync(f, { force: true });
}
const recorded = (id) => { const w = watch.get(id); return w ? Math.round(w.parts.reduce((n, x) => n + x.secs(), 0)) : 0; };
setInterval(() => { for (const id of running.keys()) { const w = watch.get(id), x = w && w.parts[w.parts.length - 1]; if (x) x.read().catch(() => {}); } }, 3000).unref();

// ---------- recording ----------
function startJob(j) {
  const s = settings();
  if (!channel(j.channel_id)) return db.prepare("UPDATE dvr_jobs SET status = 'failed', error = 'Channel is gone' WHERE id = ?").run(j.id);
  const old = j.file && /(\.part\d+)?\.ts$/.test(j.file) ? j.file.replace(/(\.part\d+)?\.ts$/, '') : null;       // carrying on after a restart
  const base = old || path.join(s.folder, safe(j.title), `${safe(j.title)} - ${stamp(j.start)}${j.ekey ? ' ' + safe(j.ekey).slice(0, 40) : ''}`);
  try { fs.mkdirSync(path.dirname(base), { recursive: true }); } catch (e) { return db.prepare("UPDATE dvr_jobs SET status = 'failed', error = ? WHERE id = ?").run(`Can't write to ${s.folder}: ${e.message}`, j.id); }
  running.set(j.id, { base, strikes: 0, err: '' });
  db.prepare("UPDATE dvr_jobs SET status = 'recording', file = ?, error = NULL WHERE id = ?").run(base + '.ts', j.id);
  runPart(j.id);
}
// A channel is often a list of the same picture in several qualities, in any order. Take the best one
// (H.264 when it's as good: every TV and browser plays it), and its sound if that comes separately.
async function best(ch) {
  const none = { video: ch.url };
  try {
    const res = await fetch(ch.url, { headers: headersFor(ch), redirect: 'follow', signal: AbortSignal.timeout(12000) });
    const type = res.headers.get('content-type') || '';
    if (!res.ok || !(/mpegurl/i.test(type) || /\.m3u8?$/i.test(new URL(res.url).pathname))) { res.body?.cancel().catch(() => {}); return none; }
    const lines = (await res.text()).split(/\r?\n/).map((l) => l.trim()), all = [], at = (l, k) => (l.match(new RegExp(`[:,]${k}=("[^"]*"|[^,]*)`)) || [])[1]?.replace(/"/g, '');
    lines.forEach((l, i) => {
      if (!l.startsWith('#EXT-X-STREAM-INF')) return;
      const url = lines.slice(i + 1).find((x) => x && !x.startsWith('#')); if (!url) return;
      const codecs = at(l, 'CODECS') || '';
      if (codecs && !/avc|hvc|hev|mp4v|dvh|av01|vp/i.test(codecs)) return;                 // sound only
      all.push({ url: new URL(url, res.url).href, h: Number((at(l, 'RESOLUTION') || '').split('x')[1]) || 0, bw: Number(at(l, 'BANDWIDTH')) || 0, avc: !codecs || /avc/i.test(codecs) ? 1 : 0, audio: at(l, 'AUDIO') });
    });
    if (!all.length) return none;
    const v = all.sort((a, b) => b.h - a.h || b.avc - a.avc || b.bw - a.bw)[0];
    const sounds = v.audio ? lines.filter((l) => l.startsWith('#EXT-X-MEDIA') && at(l, 'TYPE') === 'AUDIO' && at(l, 'GROUP-ID') === v.audio) : [];
    const snd = sounds.find((l) => at(l, 'DEFAULT') === 'YES') || sounds[0], uri = snd && at(snd, 'URI');
    return { video: v.url, audio: uri ? new URL(uri, res.url).href : null, h: v.h };
  } catch { return none; }
}
// At an ad break a few pictures can keep the channel's old clock, hours away from the rest: use their place in line instead.
// Left alone, that makes a one-hour show look hours long, and skipping ahead lands on nothing.
const CLOCK = ['-bsf:v', "setts=pts='if(gt(abs(PTS-DTS)*TB,5),DTS,PTS)'"];
const probe = (f) => new Promise((done) => {
  let o = ''; const p = spawn('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=height:format=duration', '-of', 'json', f], { stdio: ['ignore', 'pipe', 'ignore'] });
  p.stdout.on('data', (d) => { o += d; }); p.on('error', () => done({}));
  p.on('close', () => { try { const j = JSON.parse(o); done({ h: j.streams?.[0]?.height || 0, secs: Number(j.format?.duration) || 0 }); } catch { done({}); } });
});

// A channel can drop out in the middle of a show. JD tunes in again and joins the pieces at the end.
async function runPart(id) {
  const st = running.get(id), j = getJob(id), ch = j && channel(j.channel_id);
  if (!st) return;
  if (!ch) return finalize(id);
  const q = st.strikes % 2 ? { video: ch.url } : await best(ch);          // (didn't work? then the plain address, and let ffmpeg choose)
  if (running.get(id) !== st) return;
  if (st.stopping) return finalize(id);
  if (q.h) db.prepare('UPDATE dvr_jobs SET res = ? WHERE id = ?').run(`${q.h}p`, id);
  const n = partsOf(st.base).length + 1, ts = n === 1 ? `${st.base}.ts` : `${st.base}.part${n}.ts`;
  const w = watchOf(id, st.base), ix = w.parts[n - 1] = new TsIndex(ts);
  for (const x of w.parts.slice(0, -1)) x.end().catch(() => {});
  const h = headersFor(ch);
  // tick() ends it on time (the end can move while recording: "keep recording"); -t is only a safety stop
  const secs = Math.round((Math.max(MAX, j.stop - Date.now()) + MAX + 3600e3) / 1000);
  const from = ['-user_agent', h['user-agent'] || 'Mozilla/5.0', ...(h.referer ? ['-referer', h.referer] : []), ...(h.origin ? ['-headers', `Origin: ${h.origin}\r\n`] : []), '-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', '10'];
  const args = ['-v', 'error', '-nostdin', '-y', ...from, '-i', q.video, ...(q.audio ? [...from, '-i', q.audio, '-map', '0:v:0', '-map', '1:a:0'] : q.video === ch.url && st.strikes % 2 ? [] : ['-map', '0:v:0?', '-map', '0:a:0?']),
    '-t', String(secs), '-sn', '-dn', '-c', 'copy', ...CLOCK, '-f', 'mpegts', ts];
  const proc = spawn('ffmpeg', args, { stdio: ['ignore', 'ignore', 'pipe'] });
  st.proc = proc; st.began = Date.now();
  proc.on('error', (e) => { st.err = e.message; });
  proc.stderr.on('data', (d) => { st.err = (st.err + d).slice(-600); });
  console.log(`[dvr] recording ${j.title} on ${ch.name}${n > 1 ? ` (piece ${n})` : ''}`);
  proc.on('close', () => {
    st.proc = null;
    const ran = Date.now() - st.began, cur = getJob(id), got = sizeOf(ts) > 64 * 1024;
    if (!got) { fs.rmSync(ts, { force: true }); if (w.parts[n - 1] === ix) w.parts.length = n - 1; }
    else ix.end().catch(() => {});
    if (got) db.prepare('UPDATE dvr_jobs SET secs = COALESCE(secs, 0) + ? WHERE id = ?').run(Math.round(ran / 1000), id);
    if (!cur || st.stopping || cur.status !== 'recording' || Date.now() > cur.stop - 20e3) return finalize(id);
    st.strikes = got && ran > 15e3 ? 0 : st.strikes + 1;
    const byHand = cur.start === cur.created && !partsOf(st.base).length;       // someone is waiting for an answer: don't keep trying for minutes
    if (st.strikes > (byHand ? 2 : 15)) return finalize(id);
    st.timer = setTimeout(() => runPart(id), byHand ? 1500 : Math.min(60e3, 3000 * (st.strikes + 1)));
  });
}
function stopJob(id, note) {
  const st = running.get(id); if (!st || st.stopping) return;
  st.stopping = true; st.note = note || null;
  db.prepare("UPDATE dvr_jobs SET status = 'saving' WHERE id = ?").run(id);
  if (st.proc) st.proc.kill('SIGINT'); else { clearTimeout(st.timer); finalize(id); }
}
// pieces of .ts -> one .mp4 (no re-encode), so it plays in every browser and TV
function finalize(id) {
  const st = running.get(id); if (!st) return;
  running.delete(id);
  const j = getJob(id), parts = partsOf(st.base), total = parts.reduce((n, f) => n + sizeOf(f), 0);
  if (!j || total < 512 * 1024) {
    watch.delete(id);
    for (const f of parts) fs.rmSync(f, { force: true });
    try { fs.rmdirSync(path.dirname(st.base)); } catch {}
    if (j) db.prepare("UPDATE dvr_jobs SET status = 'failed', file = NULL, error = ? WHERE id = ?").run(st.note || (st.stopping && !st.err ? 'Stopped before anything was recorded' : st.err.trim().split('\n').pop() || 'The channel didn’t send anything'), id);
    return;
  }
  db.prepare("UPDATE dvr_jobs SET status = 'saving' WHERE id = ?").run(id);
  const mp4 = st.base + '.mp4', list = st.base + '.txt';
  let input = ['-i', parts[0]];
  if (parts.length > 1) { fs.writeFileSync(list, parts.map((f) => `file '${f.replace(/'/g, "'\\''")}'`).join('\n')); input = ['-f', 'concat', '-safe', '0', '-i', list]; }
  const fin = spawn('ffmpeg', ['-v', 'error', '-nostdin', '-y', ...input, '-map', '0:v:0?', '-map', '0:a:0?', '-c', 'copy', '-c:a', 'aac', ...CLOCK, '-movflags', '+faststart', mp4], { stdio: 'ignore' });
  let over = false;
  const end = (code) => {
    if (over) return; over = true;
    let out = parts.reduce((a, b) => (sizeOf(b) > sizeOf(a) ? b : a));
    const w = watch.get(id), using = w && Date.now() - w.seen < 10 * 60e3;
    if (code === 0 && sizeOf(mp4) > 0) { if (!using) for (const f of parts) fs.rmSync(f, { force: true }); out = mp4; } else fs.rmSync(mp4, { force: true });
    fs.rmSync(list, { force: true });
    const sz = sizeOf(out);
    db.prepare("UPDATE dvr_jobs SET status = 'done', file = ?, size = ?, error = ?, fixed = 1 WHERE id = ?").run(out, sz, st.note || null, id);
    probe(out).then((x) => { if (x.h) db.prepare('UPDATE dvr_jobs SET res = ? WHERE id = ?').run(`${x.h}p`, id); });
    if (w) { w.over = true; if (!using) dropWatch(id); else w.timer = setInterval(() => { if (Date.now() - w.seen > 30 * 60e3) dropWatch(id); }, 60e3).unref(); }
    console.log(`[dvr] finished ${j.title} (${Math.round(sz / 1048576)} MB${parts.length > 1 ? `, ${parts.length} pieces joined` : ''})`);
    const rule = j.rule_id && db.prepare('SELECT keep FROM dvr_rules WHERE id = ?').get(j.rule_id);
    if (rule?.keep) for (const x of db.prepare("SELECT * FROM dvr_jobs WHERE rule_id = ? AND status = 'done' AND locked = 0 ORDER BY start DESC LIMIT -1 OFFSET ?").all(j.rule_id, rule.keep)) { try { removeJob(x); console.log(`[dvr] ${x.title}: only the newest ${rule.keep} are kept, deleted ${stamp(x.start)}`); } catch {} }
  };
  fin.on('error', () => end(1)); fin.on('close', end);
}

// ---------- series ----------
const same = (x) => String(x || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const epKey = (p) => p.ep || (p.sub && same(p.sub) !== same(p.title) && same(p.sub)) || null;
// Every matching airing in the guide becomes a job
function applyRules() {
  const now = Date.now();
  for (const r of db.prepare('SELECT * FROM dvr_rules').all()) {
    const ch = channel(r.channel_id);
    if (!ch?.tvg_id || !db.prepare('SELECT 1 FROM tv_epg WHERE tvg_id = ? AND start > ? LIMIT 1').get(ch.tvg_id, now)) continue;
    const progs = db.prepare('SELECT start, stop, title, sub, ep, isnew FROM tv_epg WHERE tvg_id = ? AND title = ? AND stop > ? ORDER BY start').all(ch.tvg_id, r.title, now + 120e3);
    // the guide moved or dropped a show: so does its recording
    const starts = new Set(progs.map((p) => p.start));
    for (const j of db.prepare("SELECT id, start FROM dvr_jobs WHERE rule_id = ? AND status = 'scheduled' AND start > ?").all(r.id, now + 10 * 60e3)) if (!starts.has(j.start)) db.prepare('DELETE FROM dvr_jobs WHERE id = ?').run(j.id);
    // some guides mark new episodes, some mark repeats, some neither
    const marksNew = !!db.prepare('SELECT 1 FROM tv_epg WHERE tvg_id = ? AND isnew = 1 LIMIT 1').get(ch.tvg_id);
    for (const p of progs) {
      if (r.mode !== 'all' && !(p.isnew === 1 || (p.isnew == null && !marksNew))) continue;
      if (db.prepare('SELECT 1 FROM dvr_jobs WHERE channel_id = ? AND start = ?').get(ch.id, p.start)) continue;
      if (p.start <= now && db.prepare("SELECT 1 FROM dvr_jobs WHERE channel_id = ? AND status = 'recording' AND stop >= ?").get(ch.id, p.stop - 60e3)) continue;
      const k = epKey(p);          // the same episode is never recorded twice
      if (k && db.prepare(`SELECT 1 FROM dvr_jobs WHERE title = ? AND ekey = ? AND status IN ('scheduled','recording','saving','done'${r.mode === 'all' ? '' : ",'gone'"})`).get(p.title, k)) continue;
      db.prepare('INSERT OR IGNORE INTO dvr_jobs(channel_id, channel, title, sub, ekey, start, stop, user_id, rule_id, created) VALUES(?,?,?,?,?,?,?,?,?,?)').run(ch.id, ch.name, p.title, p.sub || null, k, p.start, p.stop, r.user_id, r.id, now);
    }
  }
}
let busy = false;
async function tick() {
  if (busy) return;
  busy = true;
  try {
    await checkDisk();
    const s = settings(), now = Date.now();
    for (const id of [...running.keys()]) { const j = getJob(id); if (!j || now > j.stop + (j.open ? 0 : s.padAfter * 60e3)) stopJob(id); }
    if (running.size) {
      const sp = space().full ? makeRoom(0.5 * GB) : null;
      if (!disk.online) for (const id of [...running.keys()]) stopJob(id, 'Cut short: the recording drive was disconnected');
      else if (sp?.full) for (const id of [...running.keys()]) stopJob(id, `Cut short. ${fullText(sp)}`);
    }
    applyRules();
    const due = db.prepare("SELECT * FROM dvr_jobs WHERE status = 'scheduled' AND start - ? <= ? ORDER BY start").all(s.padBefore * 60e3, now);
    for (const j of due) {
      if (j.stop < now) { db.prepare("UPDATE dvr_jobs SET status = 'failed', error = COALESCE(error, 'Missed (the server was off)') WHERE id = ?").run(j.id); continue; }
      const no = blocked(j.stop - now);
      // it stays on the list: make room, or stop another one, and the rest of the show still gets recorded
      if (no) { if (j.error !== no) { db.prepare('UPDATE dvr_jobs SET error = ? WHERE id = ?').run(no, j.id); console.warn(`[dvr] can't record ${j.title}: ${no}`); } continue; }
      startJob(j);
    }
  } catch (e) { console.error('[dvr]', e.message); } finally { busy = false; }
}
// Why a recording can't start right now (null = it can)
function blocked(ms) {
  const s = settings();
  if (running.size >= s.maxAtOnce) return `Already recording ${running.size} channel${running.size === 1 ? '' : 's'} (the limit in DVR settings)`;
  if (!disk.online) return fullText({ online: false });
  const sp = makeRoom(Math.min(ms, 3 * 3600e3) / 3600e3 * perHour());
  return sp.full ? fullText(sp) : null;
}
// After a restart (an update, a power cut), a show that is still on carries on recording; one that's over is saved with what it has
for (const j of db.prepare("SELECT * FROM dvr_jobs WHERE status IN ('recording','saving','cancelled')").all()) {
  const base = j.file && j.file.replace(/(\.part\d+)?\.ts$/, '');
  if (j.status === 'recording' && j.stop > Date.now() + 30e3) db.prepare("UPDATE dvr_jobs SET status = 'scheduled' WHERE id = ?").run(j.id);
  else if (!base || base === j.file) db.prepare("UPDATE dvr_jobs SET status = 'failed', error = 'The server restarted while recording' WHERE id = ?").run(j.id);
  else { running.set(j.id, { base, strikes: 0, err: '' }); setTimeout(() => finalize(j.id), 8000).unref(); }
}
// pieces someone was still watching when the server stopped
for (const j of db.prepare("SELECT file FROM dvr_jobs WHERE status = 'done' AND file LIKE '%.mp4' ORDER BY id DESC LIMIT 100").all()) { try { if (sizeOf(j.file) > 0) for (const f of partsOf(j.file.slice(0, -4))) fs.rmSync(f, { force: true }); } catch {} }
// Recordings from before 0.28 can have a broken clock (see CLOCK): put those right, one at a time. The old file goes only once the new one is good.
async function shown(f) {                 // the length players show: it's written at the front of the file
  const h = await fs.promises.open(f, 'r');
  try {
    const { buffer: b, bytesRead } = await h.read(Buffer.alloc(65536), 0, 65536, 0), i = b.subarray(0, bytesRead).indexOf('mvhd');
    if (i < 0 || i > 65000) return 0;
    return b[i + 4] ? Number(b.readBigUInt64BE(i + 28)) / b.readUInt32BE(i + 24) : b.readUInt32BE(i + 20) / b.readUInt32BE(i + 16);
  } finally { await h.close(); }
}
async function repair() {
  for (const j of db.prepare("SELECT * FROM dvr_jobs WHERE status = 'done' AND fixed = 0 AND file LIKE '%.mp4' ORDER BY start DESC").all()) {
    if (!sizeOf(j.file)) continue;                                        // its drive isn't there now: next time
    const was = await probe(j.file); let good = !!was.h;
    was.secs = Math.max(was.secs || 0, await shown(j.file).catch(() => 0));
    if (was.secs && j.secs > 30 && was.secs > j.secs * 1.25 + 120) {
      const out = j.file.slice(0, -4) + '.repair.mp4', st = await fs.promises.statfs(path.dirname(j.file)).catch(() => null);
      if (!st || st.bavail * st.bsize < sizeOf(j.file) * 1.1 + GB) continue;
      const code = await new Promise((d) => { const p = spawn('ffmpeg', ['-v', 'error', '-nostdin', '-y', '-i', j.file, '-map', '0:v:0', '-map', '0:a:0?', '-c', 'copy', ...CLOCK, '-movflags', '+faststart', out], { stdio: 'ignore' }); p.on('error', () => d(1)); p.on('close', d); });
      const now = code === 0 ? await probe(out) : {};
      if (now.h) now.secs = Math.max(now.secs, await shown(out).catch(() => 0));
      if (now.h && now.secs > j.secs * 0.5 && now.secs < was.secs * 0.9 && sizeOf(out) > sizeOf(j.file) * 0.5 && getJob(j.id)) { fs.renameSync(out, j.file); db.prepare('UPDATE dvr_jobs SET size = ? WHERE id = ?').run(sizeOf(j.file), j.id); console.log(`[dvr] repaired the timeline of ${j.title}: ${Math.round(was.secs / 60)} -> ${Math.round(now.secs / 60)} min`); }
      else { fs.rmSync(out, { force: true }); good = true; }
    }
    if (good) db.prepare('UPDATE dvr_jobs SET fixed = 1, res = COALESCE(res, ?) WHERE id = ?').run(`${was.h}p`, j.id);
  }
}
setTimeout(() => repair().catch((e) => console.warn('[dvr] repair', e.message)), 25e3).unref();
setInterval(tick, 20e3).unref();
setTimeout(tick, 5000).unref();

// ---------- API ----------
const r = express.Router();
const json = express.json();
const row = (j, u) => ({ ...j, file: undefined, hasFile: !!(j.file && j.status === 'done'), watch: j.status === 'recording' || j.status === 'saving' ? recorded(j.id) : 0, mine: j.user_id === u.id || u.role === 'admin' });
r.get('/', (req, res) => {
  const jobs = db.prepare("SELECT * FROM dvr_jobs WHERE status NOT IN ('cancelled','gone','skipped') ORDER BY CASE status WHEN 'recording' THEN 0 WHEN 'scheduled' THEN 1 ELSE 2 END, CASE WHEN status = 'scheduled' THEN start ELSE -start END LIMIT 500").all();
  const rules = db.prepare('SELECT r.*, c.name channel FROM dvr_rules r LEFT JOIN tv_channels c ON c.id = r.channel_id ORDER BY r.title').all();
  res.json({ jobs: jobs.map((j) => row(j, req.user)), rules, space: space(), recording: running.size, settings: req.user.role === 'admin' ? settings() : undefined });
});
// ---- while watching: what's on this channel, and is it being recorded? ----
const onNow = (ch) => (ch.tvg_id && db.prepare('SELECT title, sub, ep, start, stop FROM tv_epg WHERE tvg_id = ? AND start <= ? AND stop > ? ORDER BY start DESC LIMIT 1').get(ch.tvg_id, Date.now(), Date.now())) || null;
const recNow = (ch) => db.prepare("SELECT * FROM dvr_jobs WHERE channel_id = ? AND status = 'recording' ORDER BY id DESC LIMIT 1").get(ch.id);
const recRow = (j, u) => j && { id: j.id, title: j.title, stop: j.stop, open: !!j.open, status: j.status, error: j.error, mine: j.user_id === u.id || u.role === 'admin' };
r.get('/now', (req, res) => {
  const ch = channel(Number(req.query.channel));
  if (!ch) return res.status(404).json({ error: 'No such channel' });
  const asked = Number(req.query.job) && db.prepare('SELECT * FROM dvr_jobs WHERE id = ?').get(Number(req.query.job));
  res.json({ program: onNow(ch), recording: recRow(recNow(ch), req.user) || null, job: recRow(asked, req.user) || undefined });
});
// {channelId, until: 'show' | 'stop' | minutes}: start now. If the channel is already being recorded, only its end moves.
r.post('/now', json, (req, res) => {
  const b = req.body || {}, ch = channel(Number(b.channelId)), now = Date.now();
  if (!ch) return res.status(400).json({ error: 'Pick a channel' });
  const p = onNow(ch), open = b.until === 'stop' ? 1 : 0, mins = Number(b.until);
  if (b.until === 'show' && !p) return res.status(400).json({ error: 'The guide doesn’t say when this show ends' });
  if (!open && b.until !== 'show' && !(mins >= 1 && mins <= 480)) return res.status(400).json({ error: 'How long should it record?' });
  const stop = open ? now + MAX : Math.min(now + MAX, b.until === 'show' ? p.stop : now + mins * 60e3);
  const cur = recNow(ch);
  if (cur) {
    if (cur.user_id !== req.user.id && req.user.role !== 'admin') return res.status(403).json({ error: 'Someone else is already recording this channel' });
    db.prepare('UPDATE dvr_jobs SET stop = ?, open = ? WHERE id = ?').run(stop, open, cur.id);
    return res.json(recRow({ ...cur, stop, open }, req.user));
  }
  const no = blocked(open ? 3600e3 : stop - now);
  if (no) return res.status(409).json({ error: no });
  const id = Number(db.prepare('INSERT INTO dvr_jobs(channel_id, channel, title, sub, ekey, start, stop, open, user_id, created) VALUES(?,?,?,?,?,?,?,?,?,?)').run(ch.id, ch.name, b.until === 'show' ? p.title : ch.name, b.until === 'show' ? p.sub || null : null, b.until === 'show' ? epKey(p) : null, now, stop, open, req.user.id, now).lastInsertRowid);
  startJob(db.prepare('SELECT * FROM dvr_jobs WHERE id = ?').get(id));
  const j = db.prepare('SELECT * FROM dvr_jobs WHERE id = ?').get(id);
  if (j.status === 'failed') return res.status(500).json({ error: j.error });
  res.json(recRow(j, req.user));
});
// Look through the guide: ?q=words -> shows with every time they're on
r.get('/find', (req, res) => {
  const q = String(req.query.q || '').trim().toLowerCase(), now = Date.now();
  if (q.length < 2) return res.json({ shows: [] });
  const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
  const hits = db.prepare("SELECT tvg_id, start, stop, title, sub, descr, cat, ep, isnew FROM tv_epg WHERE stop > ? AND title LIKE ? ESCAPE '\\' ORDER BY start LIMIT 6000").all(now, like);
  const getCh = db.prepare('SELECT c.id, c.name, c.number, c.logo FROM tv_channels c JOIN tv_sources s ON s.id = c.source_id AND s.enabled = 1 WHERE c.tvg_id = ? AND c.hidden = 0 AND COALESCE(c.dead, 0) = 0 ORDER BY (c.id IN (SELECT channel_id FROM user_tv WHERE user_id = ? AND favorite = 1)) DESC, c.id LIMIT 1');
  const chans = new Map(), shows = new Map();
  const jobs = new Map(db.prepare("SELECT id, channel_id, start, status FROM dvr_jobs WHERE stop > ? AND status IN ('scheduled','recording')").all(now).map((j) => [`${j.channel_id}/${j.start}`, j]));
  const rules = db.prepare('SELECT id, channel_id, title, mode FROM dvr_rules').all();
  for (const p of hits) {
    if (!chans.has(p.tvg_id)) chans.set(p.tvg_id, getCh.get(p.tvg_id, req.user.id) || null);
    const ch = chans.get(p.tvg_id); if (!ch) continue;
    const k = p.title.toLowerCase();
    if (!shows.has(k)) shows.set(k, { title: p.title, cat: p.cat || '', descr: '', total: 0, airings: [], rules: rules.filter((x) => x.title === p.title) });
    const sh = shows.get(k), j = jobs.get(`${ch.id}/${p.start}`);
    sh.total++; if (!sh.descr && p.descr) sh.descr = p.descr;
    if (sh.airings.length < 80) sh.airings.push({ channelId: ch.id, channel: ch.name, number: ch.number, logo: ch.logo, title: p.title, start: p.start, stop: p.stop, sub: p.sub, ep: p.ep, isnew: p.isnew, job: j ? { id: j.id, status: j.status } : null });
  }
  const rank = (t) => (t === q ? 0 : t.startsWith(q) ? 1 : new RegExp(`(^|[^a-z0-9])${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`).test(t) ? 2 : 3);
  res.json({ shows: [...shows.entries()].sort((a, b) => rank(a[0]) - rank(b[0]) || a[1].airings[0].start - b[1].airings[0].start).slice(0, 40).map(([, x]) => x), until: db.prepare('SELECT MAX(start) m FROM tv_epg').get().m });
});
// Record one airing ({channelId, start, stop, title}) or a series ({channelId, title, series: true, mode: 'new' | 'all', keep})
r.post('/', json, async (req, res) => {
  const b = req.body || {}, ch = channel(Number(b.channelId));
  if (!ch) return res.status(400).json({ error: 'Pick a channel' });
  const title = String(b.title || ch.name).slice(0, 200);
  if (b.series) {
    const mode = b.mode === 'all' ? 'all' : 'new', keep = Math.max(0, Math.min(100, Math.round(Number(b.keep) || 0)));
    const old = db.prepare('SELECT * FROM dvr_rules WHERE channel_id = ? AND title = ?').get(ch.id, title);
    if (old && old.user_id !== req.user.id && req.user.role !== 'admin') return res.status(403).json({ error: 'Someone else already records this series' });
    if (old) setRule(old, mode, b.keep === undefined ? old.keep : keep);
    else db.prepare('INSERT INTO dvr_rules(channel_id, title, user_id, keep, mode, created) VALUES(?,?,?,?,?,?)').run(ch.id, title, req.user.id, keep, mode, Date.now());
    applyRules(); await tick();
    const id = db.prepare('SELECT id FROM dvr_rules WHERE channel_id = ? AND title = ?').get(ch.id, title).id;
    return res.json({ ok: true, series: true, mode, coming: db.prepare("SELECT COUNT(*) n FROM dvr_jobs WHERE rule_id = ? AND status IN ('scheduled','recording')").get(id).n });
  }
  const start = Number(b.start) || Date.now(), stop = Number(b.stop) || start + 60 * 60e3;
  if (stop <= Date.now()) return res.status(400).json({ error: 'That show has already ended' });
  if (stop - start > 8 * 3600e3) return res.status(400).json({ error: 'Recordings are limited to 8 hours' });
  const p = ch.tvg_id && db.prepare('SELECT title, sub, ep FROM tv_epg WHERE tvg_id = ? AND start = ?').get(ch.tvg_id, start);
  db.prepare("INSERT INTO dvr_jobs(channel_id, channel, title, sub, ekey, start, stop, user_id, created) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(channel_id, start) DO UPDATE SET status = 'scheduled', error = NULL, file = NULL, stop = excluded.stop, user_id = excluded.user_id WHERE status IN ('failed','skipped','gone')")
    .run(ch.id, ch.name, title, b.sub ? String(b.sub).slice(0, 200) : null, p && p.title === title ? epKey(p) : null, start, stop, req.user.id, Date.now());
  await tick();
  const j = db.prepare('SELECT * FROM dvr_jobs WHERE channel_id = ? AND start = ?').get(ch.id, start);
  res.json({ ok: true, status: j?.status, note: j?.error || undefined });
});
function setRule(rule, mode, keep) {
  db.prepare('UPDATE dvr_rules SET mode = ?, keep = ? WHERE id = ?').run(mode, keep, rule.id);
  if (mode !== rule.mode) db.prepare("DELETE FROM dvr_jobs WHERE rule_id = ? AND status = 'scheduled'").run(rule.id);       // worked out again
}
r.put('/rules/:id', json, async (req, res) => {
  const rule = db.prepare('SELECT * FROM dvr_rules WHERE id = ?').get(Number(req.params.id)), b = req.body || {};
  if (!rule) return res.status(404).json({ error: 'That series is gone' });
  if (rule.user_id !== req.user.id && req.user.role !== 'admin') return res.status(403).json({ error: 'Not yours' });
  setRule(rule, b.mode === undefined ? rule.mode : b.mode === 'all' ? 'all' : 'new', b.keep === undefined ? rule.keep : Math.max(0, Math.min(100, Math.round(Number(b.keep) || 0))));
  applyRules(); await tick();
  res.json({ ok: true });
});
r.delete('/rules/:id', (req, res) => {
  const rule = db.prepare('SELECT * FROM dvr_rules WHERE id = ?').get(Number(req.params.id));
  if (!rule) return res.json({ ok: true });
  if (rule.user_id !== req.user.id && req.user.role !== 'admin') return res.status(403).json({ error: 'Not yours' });
  db.prepare('DELETE FROM dvr_rules WHERE id = ?').run(rule.id);
  db.prepare("DELETE FROM dvr_jobs WHERE rule_id = ? AND status IN ('scheduled','skipped','gone')").run(rule.id);
  res.json({ ok: true });
});
// Cancel a scheduled one, stop a recording, or delete a finished one (and its file)
r.delete('/:id', (req, res) => {
  const j = db.prepare('SELECT * FROM dvr_jobs WHERE id = ?').get(Number(req.params.id));
  if (!j) return res.json({ ok: true });
  if (j.user_id !== req.user.id && req.user.role !== 'admin') return res.status(403).json({ error: 'Only who set it up (or an admin) can remove it' });
  if (running.has(j.id)) { stopJob(j.id); return res.json({ ok: true, stopped: true }); }
  if (j.status === 'saving') return res.status(409).json({ error: 'It’s still being saved. Try again in a minute' });
  // one airing of a series: remember that it isn't wanted
  if (j.status === 'scheduled' && j.rule_id) { db.prepare("UPDATE dvr_jobs SET status = 'skipped' WHERE id = ?").run(j.id); return res.json({ ok: true }); }
  try { removeJob(j); } catch (e) { return res.status(500).json({ error: `Couldn’t delete the file: ${e.message}` }); }
  checkDisk().then(tick);
  res.json({ ok: true });
});
// "Keep": never deleted automatically
r.post('/:id/lock', (req, res) => {
  const j = getJob(Number(req.params.id));
  if (!j) return res.status(404).json({ error: 'That recording is gone' });
  if (j.user_id !== req.user.id && req.user.role !== 'admin') return res.status(403).json({ error: 'Not yours' });
  db.prepare('UPDATE dvr_jobs SET locked = ? WHERE id = ?').run(j.locked ? 0 : 1, j.id);
  res.json({ locked: !j.locked });
});
// A recording that's still being made, as a stream you can skip through from the first minute to right now
r.get('/:id/watch.m3u8', async (req, res) => {
  const id = Number(req.params.id), w = watch.get(id);
  if (!w || (!w.over && !['recording', 'saving'].includes(getJob(id)?.status))) return res.status(404).end();
  w.seen = Date.now();
  const x = w.parts[w.parts.length - 1]; if (x) await x.read().catch(() => {});
  res.setHeader('Cache-Control', 'no-store');
  res.type('application/vnd.apple.mpegurl').send(playlist(w.parts, w.over));
});
r.get('/:id/seg/:part/:n.ts', (req, res) => {
  const w = watch.get(Number(req.params.id)), x = w && w.parts[Number(req.params.part)], s = x && x.segs[Number(req.params.n)];
  if (!s || !x.pat || !x.pmt || !fs.existsSync(x.file)) return res.status(404).end();
  w.seen = Date.now();
  res.writeHead(200, { 'Content-Type': 'video/mp2t', 'Content-Length': s.len + x.pat.length + x.pmt.length, 'Cache-Control': 'private, max-age=3600' });
  res.write(x.pat); res.write(x.pmt);
  const f = fs.createReadStream(x.file, { start: s.off, end: s.off + s.len - 1 });
  f.on('error', () => res.destroy()); res.on('close', () => f.destroy()); f.pipe(res);
});
r.get('/:id/file', (req, res) => {
  const j = db.prepare('SELECT * FROM dvr_jobs WHERE id = ?').get(Number(req.params.id));
  if (!j?.file || !fs.existsSync(j.file)) return res.status(404).end();
  res.sendFile(j.file, { dotfiles: 'allow', headers: { 'Content-Type': j.file.endsWith('.mp4') ? 'video/mp4' : 'video/mp2t' } });
});
r.get('/settings', async (req, res) => { if (!disk.known) await checkDisk(); res.json({ ...settings(), space: space() }); });
// Drives JD may record to, with how much room each has
r.get('/drives', auth.requireAdmin, async (req, res) => {
  const { folder } = settings(), out = [];
  await Promise.all(require('../../core/drives').drives(require('../../core/config').BROWSE_ROOTS).map(async (d) => {
    try { await within(fs.promises.access(d.path, fs.constants.W_OK), 2500); if (d.network) { const f = await within(fs.promises.statfs(d.path), 2500); d.size = f.blocks * f.bsize; d.free = f.bavail * f.bsize; } } catch { return; }
    let dev = d.path; try { dev = (await within(fs.promises.stat(d.path), 2500)).dev; } catch {}
    if (d.size) out.push({ name: d.name, path: d.path, dev, size: d.size, free: d.free, network: d.network, on: folder === d.path || folder.startsWith(d.path + '/') });
  }));
  // a drive inside another one: only the closest is the one in use
  const best = out.filter((d) => d.on).sort((a, b) => b.path.length - a.path.length)[0];
  for (const d of out) d.on = d === best;
  // the same disk seen through several folders (/home, /media, /mnt are often all the main drive): show it once
  const one = new Map();
  for (const d of out.sort((a, b) => b.on - a.on || a.path.localeCompare(b.path))) { const k = d.network ? d.path : `${d.dev}`; if (one.has(k)) one.get(k).main = true; else one.set(k, d); }
  for (const d of one.values()) { d.inside = d.on ? folder.slice(d.path.replace(/\/$/, '').length + 1) : ''; delete d.dev; }
  res.json([...one.values()].sort((a, b) => b.on - a.on || a.name.localeCompare(b.name)));
});
r.put('/settings', auth.requireAdmin, json, async (req, res) => {
  const b = req.body || {};
  if (b.folder !== undefined) {
    const f = path.resolve(String(b.folder)), roots = [...require('../../core/config').BROWSE_ROOTS, U.mediaFolder()];
    if (!roots.some((x) => f === path.resolve(x) || f.startsWith(path.resolve(x) + path.sep))) return res.status(400).json({ error: 'That folder is outside the places JD can see' });
    try { await within(fs.promises.mkdir(f, { recursive: true })); await within(fs.promises.writeFile(path.join(f, MARK), 'JD Media Server keeps its recordings here. This file tells JD the drive is connected.\n')); } catch (e) { return res.status(400).json({ error: `Can't write to that folder: ${e.message}` }); }
    setSetting('dvrFolder', f); setSetting('dvrMark', f);
  }
  const num = (v, hi) => Math.round(Math.max(0, Math.min(hi, Number(v) || 0)) * 100) / 100;
  if (b.limitGB !== undefined) setSetting('dvrLimitGB', num(b.limitGB, 1e6));
  if (b.reserveGB !== undefined) setSetting('dvrReserveGB', num(b.reserveGB, 1e5));
  if (b.whenFull !== undefined) setSetting('dvrWhenFull', b.whenFull === 'oldest' ? 'oldest' : 'stop');
  for (const [k, key, lo, hi] of [['padBefore', 'dvrPadBefore', 0, 30], ['padAfter', 'dvrPadAfter', 0, 60], ['maxAtOnce', 'dvrMax', 1, 6]]) if (b[k] !== undefined) setSetting(key, Math.max(lo, Math.min(hi, Math.round(Number(b[k]) || 0))));
  await checkDisk();
  res.json({ ...settings(), space: space() });
});

const stats = () => ({ recording: [...running.keys()].map((id) => db.prepare('SELECT title, channel, stop FROM dvr_jobs WHERE id = ?').get(id)).filter(Boolean), scheduled: db.prepare("SELECT COUNT(*) n FROM dvr_jobs WHERE status = 'scheduled'").get().n, folder: settings().folder });
module.exports = { router: r, stats, settings };
