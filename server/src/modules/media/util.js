// Shared helpers for Videos / Photos
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const config = require('../../core/config');

const VIDEO_EXT = new Set('mp4 m4v mkv mov avi wmv webm mpg mpeg ts m2ts mts flv 3gp ogv vob divx'.split(' '));
const PHOTO_EXT = new Set('jpg jpeg png gif webp heic heif avif tif tiff bmp'.split(' '));
const SUB_EXT = new Set(['srt', 'vtt', 'ass', 'ssa']);
const ext = (f) => path.extname(f).slice(1).toLowerCase();
const isVideo = (f) => VIDEO_EXT.has(ext(f));
const isPhoto = (f) => PHOTO_EXT.has(ext(f));
const wants = (libKind) => (libKind === 'photos' ? isPhoto : isVideo);

// Cache: thumbnails, posters, subtitles (kept with the app data so nothing is written next to your media)
const CACHE = path.join(config.DATA, 'cache');
for (const d of ['thumbs', 'art', 'photos', 'subs', 'tv']) fs.mkdirSync(path.join(CACHE, d), { recursive: true });
const cacheFile = (kind, name) => path.join(CACHE, kind, name);

// ---- where copied media goes ----
const { getSetting, setSetting } = require('../../core/db');
const DEFAULT_MEDIA = process.env.MEDIA_FOLDER_IN || (fs.existsSync('/jdmedia') ? '/jdmedia' : path.join(config.DATA, 'media'));
const mediaFolder = () => getSetting('mediaFolder', DEFAULT_MEDIA);
const setMediaFolder = (p) => { fs.mkdirSync(p, { recursive: true }); setSetting('mediaFolder', p); };

// ---- names ----
const sortTitle = (t) => String(t || '').replace(/^(the|a|an)\s+/i, '').toLowerCase();
const JUNK = /\b(2160p|1080p|720p|480p|4k|uhd|hdr|hdr10|dv|bluray|blu-ray|brrip|bdrip|web-?dl|webrip|web|hdtv|dvdrip|dvd|x264|x265|h\.?264|h\.?265|hevc|avc|aac|ac3|dts|ddp?5\.1|atmos|10bit|remux|proper|repack|extended|unrated|imax|multi|subs?)\b.*$/i;
function cleanName(n) {
  return n.replace(/\[[^\]]*\]/g, ' ').replace(/[._]+/g, ' ').replace(JUNK, '').replace(/\s+-\s*$/, '').replace(/\s+/g, ' ').trim();
}
// "Movie Name (2010)", "Movie.Name.2010.1080p…"
function parseMovie(file) {
  const base = path.basename(file, path.extname(file));
  const parent = path.basename(path.dirname(file));
  const tryOne = (s) => {
    const m = s.match(/^(.*?)[\s._(\[]+((?:19|20)\d\d)(?:[\s._)\]]|$)/);
    if (m && m[1].trim()) return { title: cleanName(m[1]), year: Number(m[2]) };
    return null;
  };
  let r = tryOne(base);
  // generic file names inside a named folder ("movie.mkv", "VIDEO_TS")
  if ((!r || /^(movie|video|feature|main)$/i.test(r.title)) && parent && !/^(movies?|videos?|films?)$/i.test(parent)) r = tryOne(parent) || r;
  return r || { title: cleanName(base) || base, year: null };
}
// "Show - S01E02 - Title", "Show.1x02", "Season 1/02 - Title"
function parseEpisode(file, showRoot) {
  const base = path.basename(file, path.extname(file));
  let m = base.match(/^(.*?)[\s._-]*[Ss](\d{1,2})[\s._-]*[Ee](\d{1,3})(?:[-Ee]+(\d{1,3}))?(.*)$/) || base.match(/^(.*?)[\s._-]+(\d{1,2})x(\d{2,3})()(.*)$/);
  let season, episode, episode_end, show, rest;
  if (m) { [, show, season, episode, episode_end, rest] = m; }
  else {
    const sm = path.basename(path.dirname(file)).match(/^(?:season|series|s)\s*(\d{1,2})$/i);
    const em = base.match(/^(?:e|ep|episode)?\s*(\d{1,3})\b[\s._-]*(.*)$/i);
    if (!sm || !em) return null;
    season = sm[1]; episode = em[1]; rest = em[2];
  }
  // show = top folder under the library root, else from file name
  const rel = showRoot === '' ? file.split(/[\\/]/) : showRoot ? path.relative(showRoot, file).split(path.sep) : [];
  const folderShow = rel.length > 1 ? rel[0] : null;
  const showName = cleanName(folderShow || show || '').replace(/\s*\((?:19|20)\d\d\)$/, '') || 'Unknown show';
  const yr = (folderShow || '').match(/\(((?:19|20)\d\d)\)/);
  const title = cleanName(String(rest || '').replace(/^[\s._-]+/, ''));
  return { show: showName, showFolder: folderShow || showName, showYear: yr ? Number(yr[1]) : null, season: Number(season), episode: Number(episode), episode_end: episode_end ? Number(episode_end) : null, title };
}

// ---- processes ----
function run(cmd, args, { timeout = 60000, input, maxBuffer = 64 << 20, env } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: ['pipe', 'pipe', 'pipe'], env: env || process.env });
    const out = [], err = [];
    let n = 0;
    const t = setTimeout(() => { p.kill('SIGKILL'); reject(new Error(`${cmd} timed out`)); }, timeout);
    p.stdout.on('data', (d) => { n += d.length; if (n <= maxBuffer) out.push(d); });
    p.stderr.on('data', (d) => err.push(d));
    p.on('error', (e) => { clearTimeout(t); reject(e); });
    p.on('close', (code) => {
      clearTimeout(t);
      if (code === 0) resolve(Buffer.concat(out));
      else reject(new Error(`${cmd} exited ${code}: ${Buffer.concat(err).toString().slice(-400)}`));
    });
    if (input) p.stdin.end(input); else p.stdin.end();
  });
}
const has = {};
async function haveCmd(cmd) {
  if (cmd in has) return has[cmd];
  try { await run(cmd, ['-version'], { timeout: 5000 }); has[cmd] = true; } catch (e) { has[cmd] = !/ENOENT/.test(e.message); }
  return has[cmd];
}

async function ffprobe(input) {
  const out = await run('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', input], { timeout: 45000 });
  const j = JSON.parse(out.toString());
  const v = (j.streams || []).find((s) => s.codec_type === 'video' && !(s.disposition && s.disposition.attached_pic));
  const a = (j.streams || []).find((s) => s.codec_type === 'audio');
  const subs = (j.streams || []).filter((s) => s.codec_type === 'subtitle').map((s) => ({ index: s.index, codec: s.codec_name, lang: s.tags?.language || '', title: s.tags?.title || '', forced: !!s.disposition?.forced }));
  const audios = (j.streams || []).filter((s) => s.codec_type === 'audio').map((s) => ({ index: s.index, codec: s.codec_name, lang: s.tags?.language || '', channels: s.channels, title: s.tags?.title || '' }));
  const ct = j.format?.tags?.creation_time || v?.tags?.creation_time;
  return {
    duration: Number(j.format?.duration) || 0,
    container: j.format?.format_name || '',
    vcodec: v?.codec_name || '', acodec: a?.codec_name || '',
    width: v?.width || 0, height: v?.height || 0,
    pix: v?.pix_fmt || '', profile: v?.profile || '',
    rotate: Number(v?.tags?.rotate || (v?.side_data_list || []).find((x) => x.rotation !== undefined)?.rotation || 0),
    created: ct ? Date.parse(ct) || null : null,
    bitrate: Number(j.format?.bit_rate) || 0,
    subs, audios
  };
}

// GPU (Radeon / Intel) for video conversion when /dev/dri is passed into the container
// with more than one graphics chip (e.g. a Radeon card plus the processor's built-in graphics), use the one with the most video memory
const VAAPI_DEV = (() => {
  const nodes = ['/dev/dri/renderD128', '/dev/dri/renderD129', '/dev/dri/renderD130'].filter((d) => { try { fs.accessSync(d); return true; } catch { return false; } });
  const vram = (d) => { try { return Number(fs.readFileSync(`/sys/class/drm/${path.basename(d)}/device/mem_info_vram_total`, 'utf8')) || 0; } catch { return 0; } };
  return nodes.sort((a, b) => vram(b) - vram(a))[0] || null;
})();

module.exports = { VIDEO_EXT, PHOTO_EXT, SUB_EXT, ext, isVideo, isPhoto, wants, CACHE, cacheFile, mediaFolder, setMediaFolder, sortTitle, cleanName, parseMovie, parseEpisode, run, haveCmd, ffprobe, VAAPI_DEV };
