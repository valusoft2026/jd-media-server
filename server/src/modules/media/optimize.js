// Browser-ready copies: any video a browser can't play as-is (old camera formats, MKV, AVI, HEVC…)
// gets an MP4 (H.264 + AAC) copy made in the background, one at a time at low priority. Playback then
// streams the copy straight from disk — nothing converts while you watch. Originals are never touched.
// Settings → Videos: Anytime (default) · Overnight only (1–7 am) · Off.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { db, getSetting } = require('../../core/db');
const U = require('./util');
const meta = require('./meta');
const { plan } = require('./stream');

const DIR = path.join(U.CACHE, 'optimized');
fs.mkdirSync(DIR, { recursive: true });

const state = { running: false, current: null, done: 0, todo: 0, failed: 0 };
let proc = null, timer = null;

const mode = () => getSetting('optimizeMode', 'anytime');
const allowedNow = () => { const m = mode(); if (m === 'off') return false; if (m === 'night') { const h = new Date().getHours(); return h >= 1 && h < 7; } return true; };
const pathFor = (it) => path.join(DIR, `${it.id}.mp4`);
const ready = (it) => !!(it && it.opt_path && fs.existsSync(it.opt_path));

function nextItem() {
  const rows = db.prepare(`SELECT * FROM media_items WHERE kind IN ('movie','video','episode') AND dup_of IS NULL AND opt_path IS NULL AND (opt_state IS NULL) AND vcodec IS NOT NULL ORDER BY added_at DESC LIMIT 200`).all();
  for (const it of rows) {
    const pl = plan(it, {});
    if (pl.mode === 'direct') { db.prepare("UPDATE media_items SET opt_state = 'native' WHERE id = ?").run(it.id); continue; }
    return { it, pl };
  }
  return null;
}
function countTodo() {
  return db.prepare(`SELECT COUNT(*) n FROM media_items WHERE kind IN ('movie','video','episode') AND dup_of IS NULL AND opt_path IS NULL AND opt_state IS NULL AND vcodec IS NOT NULL`).get().n;
}

async function convert(it, pl) {
  const input = await meta.inputFor(it);
  const out = pathFor(it), tmp = out + '.part';
  const big = (Number(it.height) || 0) >= 700;
  const gpu = pl.video === 'encode' && big && !!U.VAAPI_DEV;
  const attempt = (useGpu) => new Promise((resolve) => {
    const a = ['-v', 'error', '-nostdin', '-y'];
    if (useGpu) a.push('-vaapi_device', U.VAAPI_DEV);
    a.push('-i', input, '-map', '0:v:0', '-map', '0:a?', '-sn', '-dn', '-map_metadata', '0');
    if (pl.video === 'copy') a.push('-c:v', 'copy');
    else if (useGpu) a.push('-vf', "format=nv12,hwupload,scale_vaapi=w=-2:h='min(ih,2160)':format=nv12", '-c:v', 'h264_vaapi', '-qp', '21');
    else a.push('-vf', 'format=yuv420p', '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-profile:v', 'high');
    a.push('-c:a', 'aac', '-ac', '2', '-b:a', '192k', '-movflags', '+faststart', '-f', 'mp4', tmp);
    proc = spawn('nice', ['-n', '19', 'ffmpeg', ...a], { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    proc.stderr.on('data', (d) => { err += d; if (err.length > 3000) err = err.slice(-1500); });
    proc.on('close', (code) => { proc = null; resolve({ ok: code === 0, err }); });
  });
  let r = await attempt(gpu);
  if (!r.ok && gpu && !state.stop) r = await attempt(false);
  if (r.ok && fs.existsSync(tmp) && fs.statSync(tmp).size > 1000) {
    fs.renameSync(tmp, out);
    db.prepare("UPDATE media_items SET opt_path = ?, opt_state = 'ready' WHERE id = ?").run(out, it.id);
    return true;
  }
  try { fs.unlinkSync(tmp); } catch {}
  if (!state.stop) { db.prepare("UPDATE media_items SET opt_state = 'failed' WHERE id = ?").run(it.id); console.warn('[optimize] could not make a copy of', it.file_name, r.err.slice(-200)); }
  return false;
}

async function loop() {
  clearTimeout(timer);
  if (state.running) return;
  if (!allowedNow()) { timer = setTimeout(loop, 10 * 60e3); return; }
  const n = nextItem();
  if (!n) { state.todo = 0; timer = setTimeout(loop, 10 * 60e3); return; }
  state.running = true; state.stop = false; state.current = n.it.title; state.todo = countTodo();
  try { if (await convert(n.it, n.pl)) state.done++; else state.failed++; } catch (e) { console.warn('[optimize]', e.message); }
  state.running = false; state.current = null;
  timer = setTimeout(loop, state.stop ? 60e3 : 2000);
}
function kick() { if (!state.running) { clearTimeout(timer); timer = setTimeout(loop, 3000); } }
function pause() { state.stop = true; if (proc) try { proc.kill('SIGKILL'); } catch {} }

// copies whose video is gone from the library are removed
function cleanup() {
  const keep = new Set(db.prepare('SELECT id FROM media_items WHERE opt_path IS NOT NULL').all().map((r) => `${r.id}.mp4`));
  for (const f of fs.readdirSync(DIR)) if (!keep.has(f)) try { fs.unlinkSync(path.join(DIR, f)); } catch {}
}
function usage() {
  let bytes = 0, files = 0;
  for (const f of fs.readdirSync(DIR)) { try { bytes += fs.statSync(path.join(DIR, f)).size; files++; } catch {} }
  return { bytes, files };
}
function clearAll() {
  pause();
  for (const f of fs.readdirSync(DIR)) try { fs.unlinkSync(path.join(DIR, f)); } catch {}
  db.exec('UPDATE media_items SET opt_path = NULL, opt_state = NULL');
}
function retryFailed() { db.exec("UPDATE media_items SET opt_state = NULL WHERE opt_state = 'failed'"); kick(); }

function start() { try { cleanup(); } catch {} timer = setTimeout(loop, Number(process.env.JD_OPT_DELAY) || 60e3); }
module.exports = { start, kick, pause, ready, state, mode, usage, clearAll, retryFailed, countTodo, DIR };
