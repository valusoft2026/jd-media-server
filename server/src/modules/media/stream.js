// Playback. MP4s (H.264/AAC) play as they are. Anything the device can't play is converted while
// you watch: audio-only conversion when just the sound is the problem (cheap), full video conversion
// on the GPU (Radeon/Intel via VAAPI) when /dev/dri is available, otherwise on the CPU.
const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const U = require('./util');
const meta = require('./meta');

const MP4ISH = /(^|,)(mov|mp4|m4a|3gp|3g2|mj2)(,|$)/;
const AUDIO_OK = new Set(['aac', 'mp3', 'opus', 'vorbis', 'flac', '']);
const active = new Map(); // id -> { proc, user, item, started, mode }

function plan(it, can = {}) {
  const v = it.vcodec, a = it.acodec;
  const p = JSON.parse(it.probe || '{}');
  const vOk = (v === 'h264' && (!p.pix || /yuv420p$|yuvj420p/.test(p.pix))) || (v === 'hevc' && can.hevc) || (v === 'vp9' && can.vp9) || (v === 'av1' && can.av1);
  const aOk = AUDIO_OK.has(a) || ((a === 'ac3' || a === 'eac3') && can.ac3);
  const containerOk = MP4ISH.test(it.container || '') || (/webm/.test(it.container || '') && ['vp8', 'vp9', 'av1'].includes(v));
  if (vOk && aOk && containerOk) return { mode: 'direct' };
  if (vOk) return { mode: 'remux', video: 'copy', audio: aOk ? 'copy' : 'aac' };
  return { mode: 'transcode', video: 'encode', audio: aOk && a !== 'flac' && a !== 'vorbis' ? 'copy' : 'aac' };
}

// ---- send the original file (range requests for seeking) ----
async function sendFile(req, res, it) {
  if (it.opt_path && fs.existsSync(it.opt_path) && req.query.orig !== '1') return res.sendFile(it.opt_path, { dotfiles: 'allow', headers: { 'Cross-Origin-Resource-Policy': 'same-origin' } });
  if (!it.path.startsWith('cloud://')) {
    if (!fs.existsSync(it.path)) return res.status(404).json({ error: 'File is offline' });
    return res.sendFile(it.path, { dotfiles: 'allow', headers: { 'Cross-Origin-Resource-Policy': 'same-origin' } });
  }
  const url = await meta.inputFor(it);
  const up = http.get(url, { headers: req.headers.range ? { range: req.headers.range } : {} }, (r) => {
    res.status(r.statusCode);
    for (const h of ['content-type', 'content-length', 'content-range', 'accept-ranges', 'last-modified']) if (r.headers[h]) res.setHeader(h, r.headers[h]);
    r.pipe(res);
  });
  up.on('error', () => res.status(502).end());
  req.on('close', () => up.destroy());
}

// ---- converted stream (fragmented MP4, starts at ?t= seconds) ----
async function sendStream(req, res, it, user) {
  const t = Math.max(0, Number(req.query.t) || 0);
  const can = { hevc: req.query.hevc === '1', vp9: req.query.vp9 === '1', av1: req.query.av1 === '1', ac3: req.query.ac3 === '1' };
  // force=1: the screen played the sound but showed no picture, so re-encode the video to plain H.264 whatever it is
  const pl = req.query.force === '1' ? { mode: 'transcode', video: 'encode', audio: 'aac' } : plan(it, can);
  const maxH = Math.min(2160, Number(req.query.h) || 1080);
  const audioIdx = req.query.a !== undefined ? Number(req.query.a) : null;
  const input = await meta.inputFor(it);
  res.setHeader('Content-Type', 'video/mp4');
  res.setHeader('Cache-Control', 'no-store');
  let closed = false, cur = null;
  const key = `${user?.id || 0}:${it.id}:${Date.now()}`;
  req.on('close', () => { closed = true; if (cur) try { cur.kill('SIGKILL'); } catch {} active.delete(key); });
  // GPU first when there is one; if the GPU can't handle this file (old camera codecs, odd formats),
  // the same request quietly falls back to the processor before any video has been sent.
  const run = (gpu) => {
    const args = ['-v', 'error', '-nostdin'];
    if (gpu) args.push('-vaapi_device', U.VAAPI_DEV);
    if (t) args.push('-ss', String(t));
    args.push('-i', input, '-map', '0:v:0', '-map', audioIdx !== null && audioIdx >= 0 ? `0:${audioIdx}` : '0:a:0?', '-sn', '-dn');
    if (pl.video === 'copy') args.push('-c:v', 'copy');
    // decode on the processor (works for every codec), scale + encode on the graphics card
    else if (gpu) args.push('-vf', `format=nv12,hwupload,scale_vaapi=w=-2:h='min(ih,${maxH})':format=nv12`, '-c:v', 'h264_vaapi', '-qp', '23', '-g', '96');
    else args.push('-vf', `scale=-2:'min(ih,${maxH})',format=yuv420p`, '-c:v', 'libx264', '-preset', 'veryfast', '-tune', 'zerolatency', '-crf', '22', '-g', '96', '-profile:v', 'high');
    if (pl.audio === 'copy' && it.acodec) args.push('-c:a', 'copy');
    else args.push('-c:a', 'aac', '-ac', '2', '-b:a', '192k');
    args.push('-movflags', 'frag_keyframe+empty_moov+default_base_moof', '-f', 'mp4', 'pipe:1');
    const proc = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] });
    cur = proc;
    active.set(key, { proc, user: user?.name || '', item: it.title, started: Date.now(), mode: pl.mode + (gpu ? ' (GPU)' : pl.video === 'encode' ? ' (CPU)' : '') });
    let err = '', sent = 0;
    proc.stderr.on('data', (d) => { err += d; if (err.length > 4000) err = err.slice(-2000); });
    proc.stdout.on('data', (d) => { sent += d.length; if (!res.write(d)) { proc.stdout.pause(); res.once('drain', () => proc.stdout.resume()); } });
    proc.on('close', (code) => {
      if (closed) return;
      if (code && !sent && gpu) { console.warn('[stream] graphics card could not convert', it.file_name, '— using the processor:', err.slice(-200)); return run(false); }
      active.delete(key);
      if (code && code !== 255) console.warn('[stream]', it.file_name, err.slice(-300));
      res.end();
    });
  };
  // small/old videos convert easily on the processor (and that path plays everywhere); the graphics card is for HD and up
  run(pl.video === 'encode' && !!U.VAAPI_DEV && req.query.sw !== '1' && (Number(it.height) || 0) >= 700);
}

// ---- subtitles ----
function externalSubs(it) {
  if (it.path.startsWith('cloud://')) return [];
  const dir = path.dirname(it.path), base = path.basename(it.path, path.extname(it.path)).toLowerCase();
  let files; try { files = fs.readdirSync(dir); } catch { return []; }
  const subDirs = ['subs', 'subtitles'].map((d) => path.join(dir, d)).filter((d) => fs.existsSync(d));
  const all = files.map((f) => path.join(dir, f));
  for (const d of subDirs) try { for (const f of fs.readdirSync(d)) all.push(path.join(d, f)); } catch {}
  return all.filter((f) => U.SUB_EXT.has(U.ext(f)) && (path.basename(f).toLowerCase().startsWith(base) || path.dirname(f) !== dir || files.filter((x) => U.isVideo(x)).length === 1))
    .map((f) => { const tail = path.basename(f, path.extname(f)).slice(base.length).replace(/^[._ -]+/, ''); return { file: f, label: tail || 'Subtitles', lang: (tail.match(/\b([a-z]{2,3})\b/i) || [])[1] || '' }; });
}
function subList(it) {
  const p = JSON.parse(it.probe || '{}');
  const emb = (p.subs || []).filter((s) => /subrip|ass|ssa|mov_text|webvtt|text/.test(s.codec)).map((s) => ({ id: `e${s.index}`, label: [s.title, s.lang].filter(Boolean).join(' · ') || `Track ${s.index}`, lang: s.lang, forced: s.forced }));
  const ext = externalSubs(it).map((s, i) => ({ id: `x${i}`, label: s.label, lang: s.lang }));
  return [...ext, ...emb];
}
async function sendSub(req, res, it, id) {
  const f = U.cacheFile('subs', `${it.id}-${id.replace(/\W/g, '')}.vtt`);
  if (!fs.existsSync(f)) {
    let args;
    if (id[0] === 'x') { const s = externalSubs(it)[Number(id.slice(1))]; if (!s) return res.status(404).end(); args = ['-v', 'error', '-y', '-i', s.file, '-f', 'webvtt', f]; }
    else args = ['-v', 'error', '-y', '-i', await meta.inputFor(it), '-map', `0:${Number(id.slice(1))}`, '-f', 'webvtt', f];
    try { await U.run('ffmpeg', args, { timeout: 180000 }); } catch (e) { return res.status(500).json({ error: 'Could not read those subtitles' }); }
  }
  // ?t=: a converted stream starts part-way in, so move the subtitle times back by as much
  const t = Number(req.query.t) || 0;
  if (!t) return res.type('text/vtt').sendFile(f);
  const sec = (x) => x.split(':').reduce((n, v) => n * 60 + Number(v), 0), out = (n) => `${String(Math.floor(n / 3600)).padStart(2, '0')}:${String(Math.floor(n / 60) % 60).padStart(2, '0')}:${(n % 60).toFixed(3).padStart(6, '0')}`;
  const cues = fs.readFileSync(f, 'utf8').split(/\r?\n\r?\n/).map((c) => {
    const m = c.match(/((?:\d+:)?\d\d:\d\d\.\d+)(\s+-->\s+)((?:\d+:)?\d\d:\d\d\.\d+)/);
    if (!m) return c;
    const a = sec(m[1]) - t, b = sec(m[3]) - t;
    return b <= 0 ? null : c.replace(m[0], out(Math.max(0, a)) + m[2] + out(b));
  });
  res.type('text/vtt').send(cues.filter((c) => c !== null).join('\n\n'));
}

module.exports = { plan, sendFile, sendStream, subList, sendSub, active };
