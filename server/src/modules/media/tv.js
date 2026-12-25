// Live TV: M3U playlists + XMLTV guide. Streams go through the hub so they work over HTTPS,
// on any device, and the TV boxes never need to know the original addresses.
const crypto = require('crypto');
const zlib = require('zlib');
const { spawn } = require('child_process');
const express = require('express');
const { db } = require('./db');
const { getSetting, setSetting, tx, db: coreDb } = require('../../core/db');
const auth = require('../../core/auth');

(() => { const have = new Set(coreDb.prepare('PRAGMA table_info(tv_channels)').all().map((c) => c.name)); if (!have.has('opts')) coreDb.exec('ALTER TABLE tv_channels ADD COLUMN opts TEXT'); if (!have.has('hls')) coreDb.exec('ALTER TABLE tv_channels ADD COLUMN hls INTEGER'); })();

const PRESETS = [
  { id: 'pluto-us', name: 'Pluto TV · USA', url: 'https://raw.githubusercontent.com/BuddyChewChew/app-m3u-generator/main/playlists/plutotv_us.m3u', epg: 'https://raw.githubusercontent.com/matthuisman/i.mjh.nz/master/PlutoTV/us.xml.gz', note: 'Recommended: 400+ free channels with a full guide. The list is kept by a public project, not by Pluto.', official: false, recommended: true },
  { id: 'samsung-us', name: 'Samsung TV Plus · USA', url: 'https://raw.githubusercontent.com/BuddyChewChew/app-m3u-generator/main/playlists/samsungtvplus_us.m3u', epg: 'https://raw.githubusercontent.com/matthuisman/i.mjh.nz/master/SamsungTVPlus/us.xml.gz', note: 'Recommended: 500+ free channels with a full guide. The list is kept by a public project, not by Samsung.', official: false, recommended: true },
  { id: 'plex-us', name: 'Plex Live TV · USA', url: 'https://raw.githubusercontent.com/BuddyChewChew/app-m3u-generator/main/playlists/plex_us.m3u', epg: 'https://raw.githubusercontent.com/matthuisman/i.mjh.nz/master/Plex/us.xml.gz', note: 'Free channels with a full guide. The list is kept by a public project, not by Plex.', official: false, recommended: true },
  { id: 'roku-us', name: 'The Roku Channel', url: 'https://raw.githubusercontent.com/BuddyChewChew/app-m3u-generator/main/playlists/roku_all.m3u', epg: 'https://raw.githubusercontent.com/matthuisman/i.mjh.nz/master/Roku/all.xml.gz', note: 'Free channels with a full guide. The list is kept by a public project, not by Roku.', official: false, recommended: true },
  { id: 'freetv-us', name: 'Free-TV · USA', url: 'https://raw.githubusercontent.com/Free-TV/IPTV/master/playlists/playlist_usa.m3u8', note: 'Mixed list kept by the Free-TV project; many channels are region-locked or YouTube-only, and its guide rarely matches.', official: true },
  { id: 'freetv-all', name: 'Free-TV · All countries', url: 'https://raw.githubusercontent.com/Free-TV/IPTV/master/playlist.m3u8', note: 'Free-to-watch channels from around the world.', official: true },
  { id: 'iptvorg-us', name: 'iptv-org · USA', url: 'https://iptv-org.github.io/iptv/countries/us.m3u', note: 'Big public list, many local and news channels. Some links break often.', official: true },
  { id: 'iptvorg-news', name: 'iptv-org · News', url: 'https://iptv-org.github.io/iptv/categories/news.m3u', note: 'News channels from everywhere.', official: true },
  { id: 'iptvorg-movies', name: 'iptv-org · Movies', url: 'https://iptv-org.github.io/iptv/categories/movies.m3u', note: 'Free movie channels.', official: true },
];

const secret = () => { let s = getSetting('tvSecret', null); if (!s) { s = crypto.randomBytes(24).toString('hex'); setSetting('tvSecret', s); } return s; };
const b64 = (s) => Buffer.from(s).toString('base64url');
const sign = (cid, url) => `${cid}.${b64(url)}.${crypto.createHmac('sha256', secret()).update(cid + '|' + url).digest('base64url').slice(0, 22)}`;
function unsign(tok) {
  const [cid, u, sig] = String(tok).split('.');
  const url = Buffer.from(u || '', 'base64url').toString();
  const want = Buffer.from(crypto.createHmac('sha256', secret()).update(cid + '|' + url).digest('base64url').slice(0, 22));
  const got = Buffer.from(String(sig || ''));
  const ok = got.length === want.length && crypto.timingSafeEqual(got, want);
  return ok ? { cid: Number(cid), url } : null;
}

// ---------- M3U ----------
function parseM3U(text) {
  const lines = text.split(/\r?\n/);
  const head = lines[0] || '';
  const epg = (head.match(/(?:x-tvg-url|url-tvg)="([^"]+)"/i) || [])[1] || null;
  const out = [];
  let cur = null, opts = {};
  for (const raw of lines) {
    const l = raw.trim();
    if (!l) continue;
    if (l.startsWith('#EXTINF')) {
      const attr = (k) => (l.match(new RegExp(`${k}="([^"]*)"`, 'i')) || [])[1] || '';
      const name = l.slice(l.lastIndexOf(',') + 1).trim();
      cur = { name: name || attr('tvg-name') || 'Channel', logo: attr('tvg-logo'), grp: attr('group-title').split(';')[0] || 'Other', tvg_id: attr('tvg-id') || null, number: Number(attr('tvg-chno')) || null };
      opts = {};
    } else if (l.startsWith('#EXTVLCOPT:')) {
      const m = l.slice(11).match(/^http-(user-agent|referrer|referer|origin)=(.*)$/i);
      if (m) opts[m[1].toLowerCase().replace('referrer', 'referer')] = m[2];
    } else if (l.startsWith('#EXTGRP:')) { if (cur) cur.grp = l.slice(8).trim(); }
    else if (!l.startsWith('#') && cur) {
      // Free-TV marks YouTube-only channels Ⓨ (not a TV stream) and region-locked ones Ⓖ
      const yt = /Ⓨ/.test(cur.name) || /(^|\.)(youtube\.com|youtu\.be)\//i.test(l.replace(/^https?:\/\//, ''));
      cur.name = cur.name.replace(/\s*[ⒼⓎ]\s*/g, ' ').replace(/\s*\((\d{3,4}p|\d+K)\)/gi, '').replace(/\s*\[(not 24\/7|geo-blocked|offline)\]/gi, '').replace(/\s+/g, ' ').trim();
      if (!yt) out.push({ ...cur, url: l, opts: Object.keys(opts).length ? JSON.stringify(opts) : null });
      cur = null;
    }
  }
  return { epg, channels: out };
}
async function getText(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(60000), headers: { 'user-agent': 'JD-Home-Media-Center' } });
  if (!r.ok) throw new Error(`${r.status} ${r.statusText}`);
  let buf = Buffer.from(await r.arrayBuffer());
  if (buf[0] === 0x1f && buf[1] === 0x8b) buf = zlib.gunzipSync(buf);
  return buf.toString('utf8');
}
async function refreshSource(id) {
  const src = db.prepare('SELECT * FROM tv_sources WHERE id = ?').get(id);
  if (!src) return;
  try {
    const { epg, channels } = parseM3U(await getText(src.url));
    if (!channels.length) throw new Error('No channels in that list');
    const now = Date.now();
    tx(() => {
      const up = db.prepare(`INSERT INTO tv_channels(source_id, name, logo, grp, url, tvg_id, number, opts, seen) VALUES(?,?,?,?,?,?,?,?,?)
        ON CONFLICT(source_id, url) DO UPDATE SET name=excluded.name, logo=excluded.logo, grp=excluded.grp, tvg_id=excluded.tvg_id, number=COALESCE(tv_channels.number, excluded.number), opts=excluded.opts, seen=excluded.seen`);
      for (const c of channels) up.run(src.id, c.name, c.logo, c.grp, c.url, c.tvg_id, c.number, c.opts, now);
      db.prepare('DELETE FROM tv_channels WHERE source_id = ? AND seen != ?').run(src.id, now);
      db.prepare('UPDATE tv_sources SET channels = ?, error = NULL, updated_at = ?, epg_url = COALESCE(epg_url, ?) WHERE id = ?').run(channels.length, now, epg || autoGuide(channels), src.id);
    });
  } catch (e) { db.prepare('UPDATE tv_sources SET error = ?, updated_at = ? WHERE id = ?').run(e.message, Date.now(), src.id); }
  refreshEpg(id).catch(() => {});
  checkChannels(id).catch((e) => console.warn('[tv check]', e.message));
}

// ---------- which channels actually play ----------
// Each channel's stream is asked for its first bytes; the ones that don't answer are hidden from the
// guide (Settings shows them, and they come back by themselves when they work again).
const checkState = {};
async function probe(c) {
  const o = c.opts ? JSON.parse(c.opts) : {};
  const headers = { 'user-agent': o['user-agent'] || 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36' };
  if (o.referer) headers.referer = o.referer;
  if (o.origin) headers.origin = o.origin;
  try {
    const r = await fetch(c.url, { headers, redirect: 'follow', signal: AbortSignal.timeout(10000) });
    if (!r.ok) return false;
    const reader = r.body.getReader();
    const { value } = await reader.read();
    reader.cancel().catch(() => {});
    if (!value || !value.length) return false;
    const head = Buffer.from(value.slice(0, 512)).toString('latin1');
    if (head.includes('#EXTM3U')) return 'hls';
    return value[0] === 0x47 || /video|mpegurl|octet-stream|mp2t/i.test(r.headers.get('content-type') || '');
  } catch { return false; }
}
async function checkChannels(sourceId) {
  if (checkState[sourceId] === 'checking') return;
  checkState[sourceId] = 'checking';
  const chans = db.prepare('SELECT id, url, opts FROM tv_channels WHERE source_id = ?').all(sourceId);
  const up = db.prepare('UPDATE tv_channels SET dead = ?, checked = ?, hls = COALESCE(?, hls) WHERE id = ?');
  let i = 0, ok = 0;
  const worker = async () => { while (i < chans.length) { const c = chans[i++]; const good = await probe(c); if (good) ok++; up.run(good ? 0 : 1, Date.now(), good ? (good === 'hls' ? 1 : 0) : null, c.id); } };
  await Promise.all(Array.from({ length: 8 }, worker));
  checkState[sourceId] = `${ok} of ${chans.length} working`;
  console.log(`[tv] source ${sourceId}: ${checkState[sourceId]}`);
}


// ---------- XMLTV guide ----------
const xmlUn = (s) => String(s || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (m, n) => String.fromCharCode(n)).replace(/&amp;/g, '&').trim();
function xmlTime(s) {
  const m = String(s).match(/^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)?\s*([+-]\d{4})?/);
  if (!m) return null;
  const t = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0));
  const z = m[7] ? (m[7][0] === '-' ? -1 : 1) * (Number(m[7].slice(1, 3)) * 60 + Number(m[7].slice(3))) : 0;
  return t - z * 60000;
}
const epgState = {};
// Lists without a guide (iptv-org's): use the free epgshare01 country guides for the countries most
// of the channels come from (tvg-id ends in .us, .ca, .mx …); channels are matched by id or name.
function autoGuide(channels) {
  const n = {};
  for (const c of channels) { const m = String(c.tvg_id || '').match(/\.([a-z]{2})(@|$)/i); if (m) n[m[1].toUpperCase()] = (n[m[1].toUpperCase()] || 0) + 1; }
  const top = Object.entries(n).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([cc]) => cc);
  if (!top.length) return null;
  const files = top.flatMap((cc) => cc === 'US' ? ['US1', 'US_LOCALS2'] : [cc + '1']).slice(0, 5);
  return files.map((f) => `https://epgshare01.online/epgshare01/epg_ripper_${f}.xml.gz`).join(',');
}
const normName = (x) => String(x || '').toLowerCase().replace(/\((\d{3,4}p|\d+k)\)|\[[^\]]*\]|@.*$/g, '').replace(/\b(hd|sd|uhd|east|tv)\b/g, '').replace(/[^a-z0-9]/g, '');
// A playlist can name several guide files (Free-TV lists dozens, one per country). Use the ones
// for this list's country, skip the giant "all sources" file, and cap how many are fetched.
const EPG_PICK = { 'freetv-us': /_US(\d|_|\.)/i };
function epgUrls(src) {
  let l = String(src.epg_url || '').split(/[,\s]+/).filter((u) => /^https?:\/\//i.test(u));
  if (l.length > 1) {
    const pick = EPG_PICK[src.preset];
    const m = pick ? l.filter((u) => pick.test(u)) : [];
    l = m.length ? m : l.filter((u) => !/ALL_SOURCES/i.test(u)).slice(0, 6);
  }
  return l;
}
async function refreshEpg(sourceId) {
  const src = db.prepare('SELECT * FROM tv_sources WHERE id = ?').get(sourceId);
  if (!src?.epg_url) return;
  epgState[sourceId] = 'loading';
  let n = 0;
  for (const u of epgUrls(src)) { try { n += await loadEpg(sourceId, u); } catch (e) { console.warn('[epg]', u, e.message); } }
  epgState[sourceId] = `${n} shows`;
}
// One channel shows one thing at a time: when a schedule has shows on top of each other, the next one ends the one before
function oneAtATime(list) {
  const out = [];
  for (const p of [...list].sort((a, b) => a.start - b.start || b.stop - a.stop)) {
    if (!(p.stop > p.start)) continue;
    const last = out[out.length - 1];
    if (last && p.start < last.stop) {
      if (p.start - last.start < 5 * 60e3 || (p.title === last.title && p.stop <= last.stop)) continue;   // the same slot listed twice
      last.stop = p.start;
    }
    out.push({ ...p });
  }
  return out;
}
// "S2E5" from either way guides write it: onscreen "S02E05", or xmltv_ns "1.4.0/1" (counted from 0)
function episode(blk) {
  const on = blk.match(/<episode-num[^>]*>\s*S(\d+)\s*E(\d+)/i); if (on) return `S${+on[1]}E${+on[2]}`;
  const ns = blk.match(/<episode-num[^>]*xmltv_ns[^>]*>\s*(\d+)[^.<]*\.\s*(\d+)/i); return ns ? `S${+ns[1] + 1}E${+ns[2] + 1}` : null;
}
const epgOwner = new Map(); // our tvg_id -> which guide file its schedule came from, and how sure the match was
async function loadEpg(sourceId, url) {
  const chans = db.prepare('SELECT DISTINCT tvg_id, name FROM tv_channels WHERE source_id = ?').all(sourceId);
  const want = new Set(chans.map((c) => c.tvg_id).filter(Boolean));
  const byName = new Map(chans.map((c) => [c.name.toLowerCase(), c.tvg_id || c.name]));
  for (const c of chans) { const k = normName(c.name); if (k && !byName.has(k)) byName.set(k, c.tvg_id || c.name); }
  const byBase = new Map(chans.filter((c) => c.tvg_id).map((c) => [c.tvg_id.replace(/@.*$/, '').toLowerCase(), c.tvg_id]));
  const r = await fetch(url, { signal: AbortSignal.timeout(300000) });
  if (!r.ok) throw new Error(`guide ${r.status}`);
  let stream = require('stream').Readable.fromWeb(r.body);
  const first = await new Promise((res) => stream.once('readable', () => { const c = stream.read(2); if (c) stream.unshift(c); res(c); }));
  if (first && first[0] === 0x1f && first[1] === 0x8b) stream = stream.pipe(zlib.createGunzip());
  stream.setEncoding('utf8');
  const lo = Date.now() - 3 * 3600e3, hi = Date.now() + 5 * 24 * 3600e3;      // far enough ahead to find a show and record its series
  const how = new Map(want.size ? [...want].map((x) => [x, 0]) : []); // xmltv id -> 0 same id, 1 same id without @feed, 2 same name, 3 nearly the same name
  const alias = new Map(); // xmltv channel id -> our tvg_id (by display name when ids don't match)
  const found = new Map(); // our tvg_id -> Map(xmltv id -> shows)
  let buf = '';
  for await (const chunk of stream) {
    buf += chunk;
    let k;
    while ((k = buf.indexOf('</channel>')) >= 0) {
      const s = buf.lastIndexOf('<channel', k);
      if (s < 0) { buf = buf.slice(k + 10); continue; }
      const blk = buf.slice(s, k);
      const id = xmlUn((blk.match(/id="([^"]+)"/) || [])[1]);
      if (id && !want.has(id) && byBase.has(id.toLowerCase())) { alias.set(id, byBase.get(id.toLowerCase())); how.set(id, 1); }
      for (const dn of blk.matchAll(/<display-name[^>]*>([^<]+)</g)) {
        if (!id || want.has(id) || alias.has(id)) break;
        const n = xmlUn(dn[1]).toLowerCase(), k = normName(n);
        if (byName.has(n)) { alias.set(id, byName.get(n)); how.set(id, 2); } else if (k.length > 2 && byName.has(k)) { alias.set(id, byName.get(k)); how.set(id, 3); }
      }
      buf = buf.slice(0, s) + buf.slice(k + 10);
    }
    while ((k = buf.indexOf('</programme>')) >= 0) {
      const s = buf.lastIndexOf('<programme', k);
      const blk = buf.slice(s, k);
      buf = buf.slice(k + 12);
      const ch = xmlUn((blk.match(/channel="([^"]+)"/) || [])[1]);
      const tid = want.has(ch) ? ch : alias.get(ch);
      if (!tid) continue;
      const start = xmlTime((blk.match(/start="([^"]+)"/) || [])[1]), stop = xmlTime((blk.match(/stop="([^"]+)"/) || [])[1]);
      if (!start || !stop || stop < lo || start > hi) continue;
      const tag = (t) => xmlUn((blk.match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`)) || [])[1]);
      if (!found.has(tid)) found.set(tid, new Map());
      const by = found.get(tid); if (!by.has(ch)) by.set(ch, []);
      // new or a repeat? Guides say <new/>, <previously-shown/>, or put a small raised "New" behind the title
      const raw = tag('title'), title = raw.replace(/\s*(ᴺᵉʷ|ᴸᶦᵛᵉ|ᴸⁱᵛᵉ)/g, '').trim();
      const isnew = /<new\b/.test(blk) || /<premiere\b/.test(blk) || /ᴺᵉʷ/.test(raw) ? 1 : /<previously-shown\b/.test(blk) ? 0 : null;
      by.get(ch).push({ start, stop, title, sub: tag('sub-title'), descr: tag('desc').slice(0, 400), cat: tag('category'), ep: episode(blk), isnew });
    }
    if (buf.length > 4e6) buf = buf.slice(-1e6);
  }
  // channels named in the guide but with no tvg-id in the playlist
  for (const c of chans) if (!c.tvg_id) { const hit = [...alias.entries()].find(([, v]) => v === c.name); if (hit) db.prepare('UPDATE tv_channels SET tvg_id = ? WHERE source_id = ? AND name = ?').run(c.name, sourceId, c.name); }
  // A guide file often lists several feeds of one channel (East, West, HD, other countries). Mixing them puts
  // shows on top of each other, so each channel takes exactly one: the closest match, then the fullest.
  let count = 0;
  tx(() => {
    const wipe = db.prepare('DELETE FROM tv_epg WHERE tvg_id = ?');
    const ins = db.prepare('INSERT OR REPLACE INTO tv_epg(tvg_id, start, stop, title, sub, descr, cat, ep, isnew) VALUES(?,?,?,?,?,?,?,?,?)');
    for (const [tid, by] of found) {
      const [id, list] = [...by].sort((a, b) => (how.get(a[0]) ?? 9) - (how.get(b[0]) ?? 9) || b[1].length - a[1].length)[0];
      const rank = how.get(id) ?? 9, had = epgOwner.get(tid);
      if (had && had.url !== url && had.rank <= rank && Date.now() - had.at < 20 * 3600e3) continue;      // another guide file already covers it, at least as well
      epgOwner.set(tid, { url, rank, at: Date.now() });
      wipe.run(tid);                                                     // the old schedule goes: a show that moved must not stay behind
      for (const p of oneAtATime(list)) { ins.run(tid, p.start, p.stop, p.title, p.sub, p.descr, p.cat, p.ep, p.isnew); count++; }
    }
    db.prepare('DELETE FROM tv_epg WHERE stop < ?').run(Date.now() - 6 * 3600e3);
  });
  return count;
}
function refreshAll() {
  for (const s of db.prepare('SELECT id FROM tv_sources WHERE enabled = 1').all()) refreshSource(s.id);
}

// ---------- stream proxy ----------
const HLS_TYPES = /mpegurl|m3u/i;
function upstreamHeaders(cid) {
  const c = db.prepare('SELECT opts FROM tv_channels WHERE id = ?').get(cid);
  const o = c?.opts ? JSON.parse(c.opts) : {};
  const h = { 'user-agent': o['user-agent'] || 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36' };
  if (o.referer) h.referer = o.referer;
  if (o.origin) h.origin = o.origin;
  return h;
}
async function proxy(req, res) {
  const t = unsign(req.params.tok);
  if (!t) return res.status(403).end();
  const ac = new AbortController();
  req.on('close', () => ac.abort());
  let r;
  try { r = await fetch(t.url, { headers: { ...upstreamHeaders(t.cid), ...(req.headers.range ? { range: req.headers.range } : {}) }, signal: ac.signal, redirect: 'follow' }); }
  catch { return res.status(502).end(); }
  const ct = r.headers.get('content-type') || '';
  const isList = HLS_TYPES.test(ct) || /\.m3u8?(\?|$)/i.test(new URL(r.url).pathname);
  res.setHeader('Cache-Control', 'no-store');
  if (isList) {
    const text = await r.text();
    const base = r.url;
    const wrap = (u) => `/api/tv/p/${sign(t.cid, new URL(u, base).href)}`;
    const out = text.split(/\r?\n/).map((l) => {
      if (!l.trim()) return l;
      if (l.startsWith('#')) return l.replace(/URI="([^"]+)"/g, (m, u) => `URI="${wrap(u)}"`);
      return wrap(l.trim());
    }).join('\n');
    res.status(r.status).type('application/vnd.apple.mpegurl').send(out);
    return;
  }
  res.status(r.status);
  for (const h of ['content-type', 'content-length', 'content-range', 'accept-ranges']) { const v = r.headers.get(h); if (v) res.setHeader(h, v); }
  if (!r.body) return res.end();
  const { Readable } = require('stream');
  Readable.fromWeb(r.body).on('error', () => res.end()).pipe(res);
}
// Plain MPEG-TS / other streams: repackage for the browser (video untouched)
function remux(req, res) {
  const ch = db.prepare('SELECT * FROM tv_channels WHERE id = ?').get(Number(req.params.id));
  if (!ch) return res.status(404).end();
  const h = upstreamHeaders(ch.id);
  const args = ['-v', 'error', '-nostdin', '-user_agent', h['user-agent']];
  if (h.referer) args.push('-referer', h.referer);
  args.push('-i', ch.url, '-map', '0:v:0?', '-map', '0:a:0?', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '160k', '-movflags', 'frag_keyframe+empty_moov+default_base_moof', '-f', 'mp4', 'pipe:1');
  const p = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'ignore'] });
  res.setHeader('Content-Type', 'video/mp4'); res.setHeader('Cache-Control', 'no-store');
  p.stdout.pipe(res);
  req.on('close', () => p.kill('SIGKILL'));
  p.on('close', () => res.end());
}

// ---------- API ----------
const r = express.Router();
const json = express.json();
const chanRow = (c, uid) => {
  const u = db.prepare('SELECT favorite, last_watched FROM user_tv WHERE user_id = ? AND channel_id = ?').get(uid, c.id) || {};
  return { id: c.id, name: c.name, logo: c.logo ? `/api/tv/logo/${c.id}` : null, group: c.grp, number: c.number, tvg: c.tvg_id, favorite: !!u.favorite, hidden: !!c.hidden, source: c.source_id };
};
const visible = `FROM tv_channels c JOIN tv_sources s ON s.id = c.source_id AND s.enabled = 1`;
const alive = `COALESCE(c.dead, 0) = 0`;
r.get('/presets', (req, res) => res.json(PRESETS.map((p) => ({ ...p, added: !!db.prepare('SELECT 1 FROM tv_sources WHERE url = ?').get(p.url) }))));
r.get('/sources', (req, res) => res.json(db.prepare('SELECT s.*, (SELECT COUNT(*) FROM tv_channels c WHERE c.source_id = s.id AND COALESCE(c.dead,0) = 0) working, (SELECT COUNT(*) FROM tv_channels c WHERE c.source_id = s.id AND c.checked IS NOT NULL) checkedn FROM tv_sources s ORDER BY id').all().map((s) => ({ ...s, epg: epgState[s.id] || null, check: checkState[s.id] || null }))));
r.post('/sources/:id/check', auth.requireAdmin, (req, res) => { checkChannels(Number(req.params.id)).catch(() => {}); res.json({ ok: true }); });
r.post('/sources', auth.requireAdmin, json, (req, res) => {
  const b = req.body || {};
  const pre = PRESETS.find((p) => p.id === b.preset);
  const url = pre ? pre.url : String(b.url || '').trim();
  if (!/^https?:\/\//i.test(url)) return res.status(400).json({ error: 'Enter a playlist address starting with http:// or https://' });
  const name = String(b.name || pre?.name || new URL(url).hostname).slice(0, 80);
  const epg = String(b.epg || pre?.epg || '').trim() || null;
  try {
    const id = Number(db.prepare('INSERT INTO tv_sources(name, url, epg_url, preset, updated_at) VALUES(?,?,?,?,?)').run(name, url, epg, pre?.id || null, Date.now()).lastInsertRowid);
    refreshSource(id).then(() => {});
    res.json({ id });
  } catch { res.status(400).json({ error: 'That list is already added' }); }
});
r.put('/sources/:id', auth.requireAdmin, json, (req, res) => {
  const b = req.body || {};
  const s = db.prepare('SELECT * FROM tv_sources WHERE id = ?').get(Number(req.params.id));
  if (!s) return res.status(404).end();
  db.prepare('UPDATE tv_sources SET name = ?, epg_url = ?, enabled = ? WHERE id = ?').run(b.name ?? s.name, b.epg === undefined ? s.epg_url : (b.epg || null), b.enabled === undefined ? s.enabled : (b.enabled ? 1 : 0), s.id);
  if (b.refresh || b.epg !== undefined) refreshSource(s.id);
  res.json({ ok: true });
});
r.delete('/sources/:id', auth.requireAdmin, (req, res) => { db.prepare('DELETE FROM tv_sources WHERE id = ?').run(Number(req.params.id)); res.json({ ok: true }); });
r.get('/groups', (req, res) => res.json(db.prepare(`SELECT c.grp name, COUNT(*) n ${visible} WHERE c.hidden = 0 AND ${alive} GROUP BY c.grp ORDER BY c.grp`).all()));
// Guide: channels + what's on between start and start+hours
r.get('/guide', (req, res) => {
  const start = Number(req.query.start) || Date.now() - 30 * 60e3, hours = Math.min(12, Number(req.query.hours) || 4);
  const where = [`c.hidden = 0 AND ${alive}`], args = [];
  if (req.query.group) { where.push('c.grp = ?'); args.push(String(req.query.group)); }
  if (req.query.q) { where.push('c.name LIKE ?'); args.push(`%${req.query.q}%`); }
  if (req.query.fav === '1') { where.push('c.id IN (SELECT channel_id FROM user_tv WHERE user_id = ? AND favorite = 1)'); args.push(req.user.id); }
  if (req.query.hidden === '1' && req.user.role === 'admin') where[0] = '1';
  if (req.query.names === '1') return res.json({ channels: db.prepare(`SELECT c.* ${visible} WHERE ${where.join(' AND ')} ORDER BY (c.id IN (SELECT channel_id FROM user_tv WHERE user_id = ${Number(req.user.id)} AND favorite = 1)) DESC, COALESCE(c.number, 99999), c.name, c.id`).all(...args).map((c) => chanRow(c, req.user.id)) });      // every channel, without what's on
  const limit = Math.min(500, Number(req.query.limit) || 150), offset = Number(req.query.offset) || 0;
  const chans = db.prepare(`SELECT c.* ${visible} WHERE ${where.join(' AND ')} ORDER BY (c.id IN (SELECT channel_id FROM user_tv WHERE user_id = ${Number(req.user.id)} AND favorite = 1)) DESC, COALESCE(c.number, 99999), c.name, c.id LIMIT ${limit} OFFSET ${offset}`).all(...args);
  const total = db.prepare(`SELECT COUNT(*) n ${visible} WHERE ${where.join(' AND ')}`).get(...args).n;
  const progs = db.prepare('SELECT start, stop, title, sub, descr, cat, ep, isnew FROM tv_epg WHERE tvg_id = ? AND stop > ? AND start < ? ORDER BY start');
  const end = start + hours * 3600e3;
  res.json({ start, end, total, channels: chans.map((c) => ({ ...chanRow(c, req.user.id), programs: c.tvg_id ? oneAtATime(progs.all(c.tvg_id, start, end)) : [] })) });
});
// What's on, for the channels asked for: {ids, start, hours} -> {programs: {id: [...]}}
r.post('/guide/programs', json, (req, res) => {
  const b = req.body || {}, start = Number(b.start) || Date.now(), end = start + Math.min(12, Number(b.hours) || 3) * 3600e3, out = {};
  const tvg = db.prepare('SELECT tvg_id FROM tv_channels WHERE id = ?'), progs = db.prepare('SELECT start, stop, title, sub, descr, cat, ep, isnew FROM tv_epg WHERE tvg_id = ? AND stop > ? AND start < ? ORDER BY start');
  for (const id of (Array.isArray(b.ids) ? b.ids : []).slice(0, 500).map(Number)) { const c = tvg.get(id); out[id] = c?.tvg_id ? oneAtATime(progs.all(c.tvg_id, start, end)) : []; }
  res.json({ programs: out });
});
r.get('/now', (req, res) => {
  const now = Date.now();
  const recent = db.prepare(`SELECT c.* ${visible} JOIN user_tv u ON u.channel_id = c.id AND u.user_id = ? WHERE c.hidden = 0 AND ${alive} AND (u.favorite = 1 OR u.last_watched IS NOT NULL) ORDER BY u.favorite DESC, u.last_watched DESC LIMIT 20`).all(req.user.id);
  const on = db.prepare('SELECT title, start, stop FROM tv_epg WHERE tvg_id = ? AND start <= ? AND stop > ? LIMIT 1');
  res.json(recent.map((c) => ({ ...chanRow(c, req.user.id), now: c.tvg_id ? on.get(c.tvg_id, now, now) || null : null })));
});
r.get('/channels/:id/play', (req, res) => {
  const c = db.prepare('SELECT * FROM tv_channels WHERE id = ?').get(Number(req.params.id));
  if (!c) return res.status(404).end();
  db.prepare('INSERT INTO user_tv(user_id, channel_id, last_watched) VALUES(?,?,?) ON CONFLICT DO UPDATE SET last_watched = excluded.last_watched').run(req.user.id, c.id, Date.now());
  const path_ = new URL(c.url).pathname;
  const hls = c.hls === 1 || /\.m3u8?$/i.test(path_) || /m3u8|\/hls\/|jmp2\.uk\/|provider\.plex\.tv\//i.test(c.url);      // (some links hide what they are: the check above looked)
  res.json({ ...chanRow(c, req.user.id), type: hls ? 'hls' : 'mp4', url: hls ? `/api/tv/p/${sign(c.id, c.url)}` : `/api/tv/channels/${c.id}/remux`, fallback: `/api/tv/channels/${c.id}/remux` });
});
r.get('/channels/:id/remux', remux);
r.get('/p/:tok', proxy);
r.post('/channels/:id/favorite', (req, res) => {
  const id = Number(req.params.id);
  const cur = db.prepare('SELECT favorite FROM user_tv WHERE user_id = ? AND channel_id = ?').get(req.user.id, id);
  db.prepare('INSERT INTO user_tv(user_id, channel_id, favorite) VALUES(?,?,?) ON CONFLICT DO UPDATE SET favorite = excluded.favorite').run(req.user.id, id, cur?.favorite ? 0 : 1);
  res.json({ favorite: !cur?.favorite });
});
r.put('/channels/:id', auth.requireAdmin, json, (req, res) => {
  const b = req.body || {};
  if (b.hidden !== undefined) db.prepare('UPDATE tv_channels SET hidden = ? WHERE id = ?').run(b.hidden ? 1 : 0, Number(req.params.id));
  if (b.number !== undefined) db.prepare('UPDATE tv_channels SET number = ? WHERE id = ?').run(Number(b.number) || null, Number(req.params.id));
  res.json({ ok: true });
});
// Channel logos are cached through the hub (works offline after the first look, and over HTTPS)
const fs = require('fs');
const U = require('./util');
r.get('/logo/:id', async (req, res) => {
  const c = db.prepare('SELECT logo FROM tv_channels WHERE id = ?').get(Number(req.params.id));
  if (!c?.logo) return res.status(404).end();
  const f = U.cacheFile('tv', crypto.createHash('sha1').update(c.logo).digest('hex'));
  if (!fs.existsSync(f)) {
    try {
      const up = await fetch(c.logo, { signal: AbortSignal.timeout(10000) });
      if (!up.ok) return res.status(404).end();
      fs.writeFileSync(f, Buffer.from(await up.arrayBuffer()));
    } catch { return res.status(404).end(); }
  }
  res.setHeader('Cache-Control', 'max-age=86400');
  res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'");
  const head = Buffer.alloc(12); const fd = fs.openSync(f, 'r'); fs.readSync(fd, head, 0, 12, 0); fs.closeSync(fd);
  const type = head[0] === 0xff ? 'image/jpeg' : head[0] === 0x89 ? 'image/png' : head.toString('latin1', 0, 4) === 'RIFF' ? 'image/webp' : head.toString('latin1', 0, 3) === 'GIF' ? 'image/gif' : /^\s*</.test(head.toString()) ? 'image/svg+xml' : 'application/octet-stream';
  res.sendFile(f, { headers: { 'Content-Type': type } });
});

// The site that used to publish the Pluto, Samsung and Plex lists (i.mjh.nz) stopped: lists added from it move to the new address by themselves
function moveOldLists() {
  for (const s of db.prepare("SELECT * FROM tv_sources WHERE url LIKE 'https://i.mjh.nz/%'").all()) {
    const m = s.url.match(/i\.mjh\.nz\/(PlutoTV|SamsungTVPlus|Plex|Roku)\//i), id = m && { plutotv: 'pluto-us', samsungtvplus: 'samsung-us', plex: 'plex-us', roku: 'roku-us' }[m[1].toLowerCase()];
    const p = PRESETS.find((x) => x.id === id); if (!p) continue;
    if (db.prepare('SELECT 1 FROM tv_sources WHERE url = ?').get(p.url)) db.prepare('DELETE FROM tv_sources WHERE id = ?').run(s.id);
    else db.prepare('UPDATE tv_sources SET url = ?, epg_url = ?, preset = ?, error = NULL WHERE id = ?').run(p.url, !s.epg_url || /i\.mjh\.nz\//.test(s.epg_url) ? p.epg : s.epg_url, p.id, s.id);
    console.log(`[tv] ${s.name}: moved to the new list address`);
  }
}
function start() {
  moveOldLists();
  setTimeout(refreshAll, 5000);
  setInterval(refreshAll, 12 * 3600e3);
  // some guides (Samsung, Pluto) only look a few hours ahead: fetch the guides more often than the channel lists
  setInterval(() => { for (const s of db.prepare('SELECT id FROM tv_sources WHERE enabled = 1 AND epg_url IS NOT NULL').all()) refreshEpg(s.id).catch(() => {}); }, 3 * 3600e3);
}
module.exports = { router: r, start, parseM3U, PRESETS, refreshSource, refreshEpg, upstreamHeaders };
