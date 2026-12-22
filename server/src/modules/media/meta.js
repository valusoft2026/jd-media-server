// Info, artwork and thumbnails: local .nfo / poster files first, then TMDB (with the user's free key).
// Photos: date taken, camera, place from EXIF; thumbnails with sharp.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { db } = require('./db');
const { getSetting } = require('../../core/db');
const config = require('../../core/config');
const U = require('./util');

// ---------- TMDB ----------
const tmdbKey = () => String(getSetting('tmdbKey', process.env.TMDB_KEY || '') || '').trim();
const online = () => getSetting('allowInternet', config.allowInternetDefault);
const lang = () => getSetting('tmdbLang', 'en-US');
const TMDB_CACHE = path.join(U.CACHE, 'tmdb');
fs.mkdirSync(TMDB_CACHE, { recursive: true });

async function tmdb(p, params = {}, maxAgeH = 24 * 7) {
  const key = tmdbKey();
  if (!key) throw new Error('No TMDB key');
  if (!online()) throw new Error('Internet is off');
  const q = new URLSearchParams({ language: lang(), ...params });
  const bearer = key.startsWith('eyJ');
  if (!bearer) q.set('api_key', key);
  const url = `https://api.themoviedb.org/3${p}?${q}`;
  const cf = path.join(TMDB_CACHE, crypto.createHash('sha1').update(p + '?' + q.toString().replace(/api_key=\w+/, '')).digest('hex') + '.json');
  try { const st = fs.statSync(cf); if (Date.now() - st.mtimeMs < maxAgeH * 3600e3) return JSON.parse(fs.readFileSync(cf, 'utf8')); } catch {}
  const r = await fetch(url, { headers: bearer ? { Authorization: `Bearer ${key}`, accept: 'application/json' } : { accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
  if (r.status === 401) throw new Error('TMDB key was not accepted');
  if (r.status === 429) { await new Promise((x) => setTimeout(x, 1500)); return tmdb(p, params, maxAgeH); }
  if (!r.ok) throw new Error(`TMDB ${r.status}`);
  const j = await r.json();
  fs.writeFileSync(cf, JSON.stringify(j));
  return j;
}
async function testKey(key) {
  const bearer = key.startsWith('eyJ');
  const r = await fetch(`https://api.themoviedb.org/3/configuration${bearer ? '' : '?api_key=' + encodeURIComponent(key)}`, { headers: bearer ? { Authorization: `Bearer ${key}` } : {}, signal: AbortSignal.timeout(10000) });
  return r.ok;
}
// Download a TMDB image once into the cache; returns "cache:art/<file>"
async function tmdbImage(p, size = 'w500') {
  if (!p) return null;
  const name = `${size}${p.replace(/[^\w.]/g, '_')}`;
  const f = U.cacheFile('art', name);
  if (!fs.existsSync(f)) {
    const r = await fetch(`https://image.tmdb.org/t/p/${size}${p}`, { signal: AbortSignal.timeout(20000) });
    if (!r.ok) return null;
    fs.writeFileSync(f + '.part', Buffer.from(await r.arrayBuffer()));
    fs.renameSync(f + '.part', f);
  }
  return 'cache:art/' + name;
}

// ---------- local files: .nfo and poster/fanart images ----------
function readNfo(file) {
  const base = file.slice(0, -path.extname(file).length);
  const cands = [base + '.nfo', path.join(path.dirname(file), 'movie.nfo')];
  for (const c of cands) {
    let x; try { x = fs.readFileSync(c, 'utf8'); } catch { continue; }
    const tag = (t) => { const m = x.match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`, 'i')); return m ? m[1].replace(/<!\[CDATA\[|\]\]>/g, '').trim() : null; };
    const tm = x.match(/<uniqueid[^>]*type="tmdb"[^>]*>(\d+)</i) || x.match(/<tmdbid>(\d+)</i);
    return { title: tag('title'), year: Number(tag('year')) || null, plot: tag('plot') || tag('outline'), tmdb: tm ? Number(tm[1]) : null, genres: [...x.matchAll(/<genre>([^<]+)<\/genre>/gi)].map((m) => m[1].trim()), rating: Number(tag('rating')) || null };
  }
  // a link file from TMDB/IMDb is common too
  return null;
}
const IMG = ['jpg', 'jpeg', 'png', 'webp'];
function findImage(dir, names) {
  let files;
  try { files = fs.readdirSync(dir); } catch { return null; }
  const lower = new Map(files.map((f) => [f.toLowerCase(), f]));
  for (const n of names) for (const e of IMG) { const hit = lower.get(`${n}.${e}`.toLowerCase()); if (hit) return path.join(dir, hit); }
  return null;
}
function localArt(file, kind) {
  const dir = path.dirname(file), base = path.basename(file, path.extname(file));
  if (kind === 'show') return { poster: findImage(file, ['poster', 'folder', 'cover', 'show']), backdrop: findImage(file, ['fanart', 'backdrop', 'background', 'art']) };
  return {
    poster: findImage(dir, [`${base}-poster`, `${base}`, 'poster', 'folder', 'cover', 'movie']),
    backdrop: findImage(dir, [`${base}-fanart`, `${base}-backdrop`, 'fanart', 'backdrop', 'background'])
  };
}

// ---------- scraping ----------
const set = (table, id, o) => {
  const keys = Object.keys(o).filter((k) => o[k] !== undefined);
  if (keys.length) db.prepare(`UPDATE ${table} SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...keys.map((k) => o[k]), id);
};
const keepEdited = (row, o) => { const ed = JSON.parse(row.edited || '{}'); for (const k of Object.keys(ed)) delete o[k]; return o; };

async function scrapeMovie(it) {
  const o = {};
  const art = localArt(it.path, 'movie');
  if (!it.path.startsWith('cloud://')) { if (art.poster) o.poster = art.poster; if (art.backdrop) o.backdrop = art.backdrop; }
  const nfo = it.path.startsWith('cloud://') ? null : readNfo(it.path);
  if (nfo) Object.assign(o, { title: nfo.title || undefined, year: nfo.year || undefined, overview: nfo.plot || undefined, genres: nfo.genres.length ? nfo.genres.join(', ') : undefined, rating: nfo.rating || undefined });
  let id = it.tmdb_id || nfo?.tmdb;
  if (tmdbKey() && online()) {
    try {
      if (!id) {
        const title = o.title || it.title;
        let r = await tmdb('/search/movie', { query: title, ...(it.year ? { year: it.year } : {}) });
        if (!r.results?.length && it.year) r = await tmdb('/search/movie', { query: title });
        id = r.results?.[0]?.id;
      }
      if (id) {
        const m = await tmdb(`/movie/${id}`, { append_to_response: 'credits,release_dates,videos' });
        const cert = (m.release_dates?.results || []).find((x) => x.iso_3166_1 === 'US')?.release_dates?.find((d) => d.certification)?.certification || '';
        const trailer = (m.videos?.results || []).find((v) => v.site === 'YouTube' && v.type === 'Trailer');
        Object.assign(o, {
          tmdb_id: m.id, title: nfo?.title || m.title, year: m.release_date ? Number(m.release_date.slice(0, 4)) : o.year,
          overview: nfo?.plot || m.overview, genres: (m.genres || []).map((g) => g.name).join(', '), rating: m.vote_average || null, runtime: m.runtime || null,
          poster: o.poster || (await tmdbImage(m.poster_path, 'w500').catch(() => null)) || undefined,
          backdrop: o.backdrop || (await tmdbImage(m.backdrop_path, 'w1280').catch(() => null)) || undefined,
          extra: JSON.stringify({ tagline: m.tagline || '', cert, cast: (m.credits?.cast || []).slice(0, 12).map((c) => ({ name: c.name, role: c.character })), director: (m.credits?.crew || []).filter((c) => c.job === 'Director').map((c) => c.name).join(', '), trailer: trailer ? trailer.key : null, original: m.original_title })
        });
      }
    } catch (e) { if (!/No TMDB key|Internet is off/.test(e.message)) console.warn('[tmdb]', it.title, e.message); }
  }
  if (o.title) o.sort_title = U.sortTitle(o.title);
  set('media_items', it.id, { ...keepEdited(it, o), scraped_at: Date.now() });
}

async function scrapeShow(sh) {
  const o = {};
  const libRoots = db.prepare('SELECT path FROM media_sources WHERE library_id = ? AND mode != ?').all(sh.library_id, 'cloud').map((r) => r.path);
  const dir = libRoots.map((r) => path.join(r, sh.folder)).find((d) => { try { return fs.statSync(d).isDirectory(); } catch { return false; } });
  if (dir) { const a = localArt(dir, 'show'); if (a.poster) o.poster = a.poster; if (a.backdrop) o.backdrop = a.backdrop; }
  let id = sh.tmdb_id;
  if (tmdbKey() && online()) {
    try {
      if (!id) { const r = await tmdb('/search/tv', { query: sh.title, ...(sh.year ? { first_air_date_year: sh.year } : {}) }); id = r.results?.[0]?.id; }
      if (id) {
        const t = await tmdb(`/tv/${id}`, { append_to_response: 'credits,content_ratings' });
        Object.assign(o, {
          tmdb_id: t.id, title: t.name, year: t.first_air_date ? Number(t.first_air_date.slice(0, 4)) : null, overview: t.overview,
          genres: (t.genres || []).map((g) => g.name).join(', '), rating: t.vote_average || null,
          poster: o.poster || (await tmdbImage(t.poster_path, 'w500').catch(() => null)) || undefined,
          backdrop: o.backdrop || (await tmdbImage(t.backdrop_path, 'w1280').catch(() => null)) || undefined,
          extra: JSON.stringify({ network: (t.networks || []).map((n) => n.name).join(', '), status: t.status, cert: (t.content_ratings?.results || []).find((x) => x.iso_3166_1 === 'US')?.rating || '', cast: (t.credits?.cast || []).slice(0, 12).map((c) => ({ name: c.name, role: c.character })), seasons: t.number_of_seasons })
        });
        // episode names, plots and stills
        const eps = db.prepare('SELECT * FROM media_items WHERE show_id = ?').all(sh.id);
        const seasons = [...new Set(eps.map((e) => e.season))];
        for (const s of seasons) {
          let sd; try { sd = await tmdb(`/tv/${id}/season/${s}`); } catch { continue; }
          for (const e of eps.filter((x) => x.season === s)) {
            const te = (sd.episodes || []).find((x) => x.episode_number === e.episode);
            if (!te) continue;
            set('media_items', e.id, keepEdited(e, { title: te.name, overview: te.overview, rating: te.vote_average || null, runtime: te.runtime || null, poster: (await tmdbImage(te.still_path, 'w300').catch(() => null)) || undefined, year: te.air_date ? Number(te.air_date.slice(0, 4)) : undefined, scraped_at: Date.now() }));
          }
        }
      }
    } catch (e) { if (!/No TMDB key|Internet is off/.test(e.message)) console.warn('[tmdb]', sh.title, e.message); }
  }
  if (o.title) o.sort_title = U.sortTitle(o.title);
  set('media_shows', sh.id, { ...keepEdited(sh, o), scraped_at: Date.now() });
}

// ---------- video: probe + thumbnail ----------
async function inputFor(it) {
  if (!it.path.startsWith('cloud://')) return it.path;
  const m = it.path.match(/^cloud:\/\/([^/]+)\/(.*)$/);
  return require('./cloud').serveUrl(m[1], m[2]);
}
async function probeVideo(it) {
  const input = await inputFor(it);
  const p = await U.ffprobe(input);
  const o = { duration: p.duration, width: p.width, height: p.height, vcodec: p.vcodec, acodec: p.acodec, container: p.container, probe: JSON.stringify({ subs: p.subs, audios: p.audios, pix: p.pix, profile: p.profile, rotate: p.rotate, bitrate: p.bitrate }), probed_at: Date.now() };
  if (it.kind === 'video') o.taken_at = p.created || dateFromName(it.file_name) || it.mtime;
  const thumb = U.cacheFile('thumbs', `${it.id}.jpg`);
  const at = Math.max(1, Math.min(p.duration * (it.kind === 'video' ? 0.1 : 0.25), 600));
  try {
    await U.run('ffmpeg', ['-v', 'error', '-y', '-ss', String(at), '-i', input, '-frames:v', '1', '-vf', 'scale=640:-2', '-q:v', '4', thumb], { timeout: 90000 });
    o.thumb = `cache:thumbs/${it.id}.jpg`;
  } catch (e) { console.warn('[thumb]', it.file_name, e.message.slice(0, 160)); }
  set('media_items', it.id, o);
}

// ---------- photos ----------
let sharp = null; try { sharp = require('sharp'); sharp.concurrency(1); } catch {}   // one core per picture, so indexing never starves the rest of the server
let exifr = null; try { exifr = require('exifr'); } catch {}
const HEIC = new Set(['heic', 'heif']);
async function photoInput(it) {
  let input = it.path;
  if (it.path.startsWith('cloud://')) {
    const r = await fetch(await inputFor(it));
    input = Buffer.from(await r.arrayBuffer());
  }
  if (HEIC.has(U.ext(it.file_name))) {
    // sharp's bundled build can't read HEIC: convert with heif-convert (libheif) or ffmpeg
    const tmp = U.cacheFile('photos', `${it.id}-src.jpg`);
    if (!fs.existsSync(tmp)) {
      let src = input;
      if (Buffer.isBuffer(input)) { src = U.cacheFile('photos', `${it.id}-src.heic`); fs.writeFileSync(src, input); }
      try { await U.run('heif-convert', ['-q', '90', src, tmp], { timeout: 60000 }); }
      catch { await U.run('ffmpeg', ['-v', 'error', '-y', '-i', src, '-frames:v', '1', tmp], { timeout: 60000 }); }
      if (Buffer.isBuffer(input)) fs.rmSync(src, { force: true });
    }
    return tmp;
  }
  return input;
}
async function processPhoto(it) {
  const o = { probed_at: Date.now() };
  const input = await photoInput(it);
  if (exifr) {
    try {
      const x = await exifr.parse(Buffer.isBuffer(input) ? input : it.path.startsWith('cloud://') ? input : it.path, { tiff: true, exif: true, gps: true, xmp: false, icc: false, iptc: false, pick: undefined });
      if (x) {
        const d = x.DateTimeOriginal || x.CreateDate || x.ModifyDate;
        if (d instanceof Date && !isNaN(d)) o.taken_at = d.getTime();
        if (x.Make || x.Model) o.camera = [x.Make, x.Model].filter(Boolean).join(' ').replace(/^(\w+) \1 /i, '$1 ');
        if (typeof x.latitude === 'number' && typeof x.longitude === 'number') { o.lat = x.latitude; o.lon = x.longitude; }
        if (x.Orientation) o.orientation = typeof x.Orientation === 'number' ? x.Orientation : null;
      }
    } catch {}
  }
  if (!o.taken_at) o.taken_at = dateFromName(it.file_name) || it.mtime;
  if (sharp) {
    const img = sharp(input, { failOn: 'none' }).rotate();
    const meta = await img.metadata();
    const swap = (meta.orientation || 1) >= 5;
    o.width = swap ? meta.height : meta.width; o.height = swap ? meta.width : meta.height;
    await img.resize(520, 520, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 72 }).toFile(U.cacheFile('photos', `${it.id}-s.webp`));
    o.thumb = `cache:photos/${it.id}-s.webp`;
  }
  set('media_items', it.id, o);
}
// big screen version, made when first opened
async function photoPreview(it) {
  const f = U.cacheFile('photos', `${it.id}-l.webp`);
  if (fs.existsSync(f)) return f;
  if (!sharp) return null;
  const input = await photoInput(it);
  await sharp(input, { failOn: 'none' }).rotate().resize(2560, 2560, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 84 }).toFile(f);
  return f;
}
// IMG_20230704_181502.jpg, PXL_20230704…, 2023-07-04 18.15.02.jpg, WhatsApp "IMG-20230704-WA0001"
function dateFromName(n) {
  const m = n.match(/((?:19|20)\d\d)[-_.]?(\d\d)[-_.]?(\d\d)(?:[-_ T.]?(\d\d)[-_.:]?(\d\d)[-_.:]?(\d\d))?/);
  if (!m) return null;
  const [y, mo, d, h = 12, mi = 0, s = 0] = m.slice(1).map((x) => (x === undefined ? undefined : Number(x)));
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return new Date(y, mo - 1, d, h, mi, s).getTime();
}

// ---------- fingerprints (duplicates) ----------
async function fingerprint(it) {
  if (it.path.startsWith('cloud://')) return `${it.kind === 'photo' ? 'p' : 'v'}:${it.size}:${path.basename(it.path).toLowerCase()}`;
  const fd = await fs.promises.open(it.path, 'r');
  try {
    const h = crypto.createHash('sha1');
    const head = Buffer.alloc(Math.min(it.size, 1 << 20));
    await fd.read(head, 0, head.length, 0); h.update(head);
    if (it.size > (1 << 20) + 65536) { const tail = Buffer.alloc(65536); await fd.read(tail, 0, 65536, it.size - 65536); h.update(tail); }
    return `${it.kind === 'photo' ? 'p' : 'v'}:${it.size}:${h.digest('hex').slice(0, 20)}`;
  } finally { await fd.close(); }
}

module.exports = { tmdb, tmdbKey, testKey, tmdbImage, online, scrapeMovie, scrapeShow, probeVideo, processPhoto, photoPreview, inputFor, fingerprint, readNfo };
