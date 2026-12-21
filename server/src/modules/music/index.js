// Music: internet radio (free, Radio Browser directory), Spotify (Web Playback SDK), Apple Music (MusicKit),
// YouTube Music (YouTube player) — all playing inside JD — plus the other music services as shortcuts.
// Spotify and Apple Music need the user's own subscription; JD only holds the app keys the admin sets up.
const crypto = require('crypto');
const { Readable } = require('stream');
const express = require('express');
const { getSetting, setSetting } = require('../../core/db');
const auth = require('../../core/auth');

const r = express.Router();
const json = express.json({ limit: '64kb' });
const UA = 'JDMediaServer/1.0 (+https://github.com/valusoft2026)';
const fail = (res, code, error) => res.status(code).json({ error });
const online = () => getSetting('allowInternet', true) !== false;

// ---------- Spotify sign-in kept per JD user: connect once, every screen signed in as you gets it ----------
const spKey = (req) => 'spotify.user.' + req.user.id;
r.get('/spotify/session', (req, res) => res.json(getSetting(spKey(req), null)));
r.put('/spotify/session', json, (req, res) => {
  const b = req.body || {};
  if (typeof b.refresh !== 'string' || b.refresh.length > 2000 || typeof b.access !== 'string' || b.access.length > 4000) return fail(res, 400, 'bad token');
  setSetting(spKey(req), { access: b.access, refresh: b.refresh, exp: Number(b.exp) || 0 });
  res.json({ ok: true });
});
r.delete('/spotify/session', (req, res) => { setSetting(spKey(req), null); res.json({ ok: true }); });

// ---------- setup (admin) ----------
const conf = () => ({
  spotifyClientId: getSetting('spotifyClientId', ''),
  appleTeamId: getSetting('appleTeamId', ''), appleKeyId: getSetting('appleKeyId', ''), appleKey: getSetting('appleKey', ''),
  youtubeKey: getSetting('youtubeKey', ''), radioCountry: getSetting('radioCountry', 'US')
});
r.get('/config', (req, res) => {
  const c = conf();
  res.json({ spotify: c.spotifyClientId ? { clientId: c.spotifyClientId } : null, apple: !!(c.appleTeamId && c.appleKeyId && c.appleKey), youtube: !!c.youtubeKey, radioCountry: c.radioCountry,
    admin: req.user.role === 'admin' ? { spotifyClientId: c.spotifyClientId, appleTeamId: c.appleTeamId, appleKeyId: c.appleKeyId, appleKeySet: !!c.appleKey, youtubeKeySet: !!c.youtubeKey } : undefined });
});
r.put('/config', auth.requireAdmin, json, (req, res) => {
  const b = req.body || {};
  const str = (v, max = 200) => String(v ?? '').trim().slice(0, max);
  if ('spotifyClientId' in b) { const v = str(b.spotifyClientId, 64); if (v && !/^[0-9a-f]{32}$/i.test(v)) return fail(res, 400, 'A Spotify Client ID is 32 letters and numbers'); setSetting('spotifyClientId', v); }
  if ('appleTeamId' in b) setSetting('appleTeamId', str(b.appleTeamId, 20));
  if ('appleKeyId' in b) setSetting('appleKeyId', str(b.appleKeyId, 20));
  if ('appleKey' in b && b.appleKey) {
    const k = String(b.appleKey).trim();
    try { crypto.createPrivateKey(k); } catch { return fail(res, 400, 'That isn\'t a MusicKit key (.p8 file)'); }
    setSetting('appleKey', k); appleCache = null;
  }
  if ('youtubeKey' in b) setSetting('youtubeKey', str(b.youtubeKey, 80));
  if ('radioCountry' in b && /^[A-Z]{2}$/.test(b.radioCountry)) setSetting('radioCountry', b.radioCountry);
  res.json({ ok: true });
});

// ---------- internet radio (radio-browser.info, free and open) ----------
const RB = ['https://de1.api.radio-browser.info', 'https://nl1.api.radio-browser.info', 'https://at1.api.radio-browser.info'];
let rbGood = 0;
async function rb(p) {
  if (!online()) throw new Error('Internet is off in Settings');
  let last;
  for (let i = 0; i < RB.length; i++) {
    const host = RB[(rbGood + i) % RB.length];
    try {
      const x = await fetch(host + p, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(8000) });
      if (!x.ok) throw new Error(`Radio directory answered ${x.status}`);
      rbGood = (rbGood + i) % RB.length;
      return await x.json();
    } catch (e) { last = e; }
  }
  throw last;
}
const station = (s) => ({ id: s.stationuuid, name: (s.name || '').trim(), logo: s.favicon || null, tags: (s.tags || '').split(',').filter(Boolean).slice(0, 4), country: s.countrycode, codec: s.codec, bitrate: s.bitrate, hls: !!s.hls, votes: s.votes });
r.get('/radio', async (req, res) => {
  try {
    const q = new URLSearchParams({ limit: String(Math.min(Number(req.query.limit) || 60, 200)), hidebroken: 'true', order: 'clickcount', reverse: 'true' });
    if (req.query.q) q.set('name', String(req.query.q).slice(0, 80));
    if (req.query.tag) q.set('tag', String(req.query.tag).slice(0, 40));
    const cc = req.query.country === 'all' ? '' : String(req.query.country || conf().radioCountry);
    if (cc) q.set('countrycode', cc);
    res.json((await rb(`/json/stations/search?${q}`)).map(station));
  } catch (e) { fail(res, 502, e.message); }
});
r.get('/radio/tags', async (req, res) => {
  try { res.json((await rb('/json/tags?order=stationcount&reverse=true&limit=36&hidebroken=true')).map((t) => t.name).filter((t) => /^[a-z0-9 &'-]{2,20}$/i.test(t))); } catch (e) { fail(res, 502, e.message); }
});
// Favorites are per person
const favKey = (req) => `radioFavs:${req.user.id}`;
r.get('/radio/favs', (req, res) => res.json(getSetting(favKey(req), [])));
r.post('/radio/favs', json, (req, res) => {
  const s = req.body || {};
  if (!/^[0-9a-f-]{36}$/i.test(String(s.id))) return fail(res, 400, 'Bad station');
  const favs = getSetting(favKey(req), []).filter((x) => x.id !== s.id);
  if (!s.remove) favs.unshift({ id: s.id, name: String(s.name || '').slice(0, 120), logo: s.logo ? String(s.logo).slice(0, 400) : null, tags: Array.isArray(s.tags) ? s.tags.slice(0, 4).map(String) : [], country: String(s.country || '').slice(0, 2) });
  setSetting(favKey(req), favs.slice(0, 200));
  res.json({ ok: true, fav: !s.remove });
});
// The stream itself goes through JD: most stations are plain http (which an https page can't play) and many lack CORS
r.get('/radio/:id/play', async (req, res) => {
  try {
    const [s] = await rb(`/json/stations/byuuid/${encodeURIComponent(req.params.id)}`);
    if (!s) return fail(res, 404, 'Station not found');
    rb(`/json/url/${encodeURIComponent(s.stationuuid)}`).catch(() => {}); // counts the listen in the directory, as it asks
    const url = s.url_resolved || s.url;
    if (s.hls || /\.m3u8(\?|$)/i.test(url)) return res.redirect(url.replace(/^http:/, 'https:')); // HLS: played directly by hls.js
    const ac = new AbortController();
    req.on('close', () => ac.abort());
    const up = await fetch(url, { headers: { 'User-Agent': UA, 'Icy-MetaData': '0' }, signal: ac.signal, redirect: 'follow' });
    if (!up.ok || !up.body) return fail(res, 502, `The station isn't answering (${up.status})`);
    res.setHeader('Content-Type', up.headers.get('content-type') || 'audio/mpeg');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    Readable.fromWeb(up.body).on('error', () => res.end()).pipe(res);
  } catch (e) { if (!res.headersSent) fail(res, 502, e.name === 'AbortError' ? 'stopped' : e.message); else res.end(); }
});

// ---------- Apple Music: a developer token signed with the admin's MusicKit key ----------
let appleCache = null;
r.get('/apple/token', (req, res) => {
  const c = conf();
  if (!(c.appleTeamId && c.appleKeyId && c.appleKey)) return fail(res, 404, 'Apple Music isn\'t set up');
  const now = Math.floor(Date.now() / 1000);
  if (!appleCache || appleCache.exp - now < 86400) {
    const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const exp = now + 60 * 86400;
    const data = `${b64({ alg: 'ES256', kid: c.appleKeyId })}.${b64({ iss: c.appleTeamId, iat: now, exp })}`;
    const sig = crypto.sign('sha256', Buffer.from(data), { key: crypto.createPrivateKey(c.appleKey), dsaEncoding: 'ieee-p1363' }).toString('base64url');
    appleCache = { token: `${data}.${sig}`, exp };
  }
  res.setHeader('Cache-Control', 'no-store');
  res.json({ token: appleCache.token });
});

// ---------- YouTube Music: search through YouTube's API (the key stays on the server) ----------
r.get('/youtube', async (req, res) => {
  const key = conf().youtubeKey;
  if (!key) return fail(res, 404, 'YouTube isn\'t set up');
  if (!online()) return fail(res, 503, 'Internet is off in Settings');
  const q = String(req.query.q || '').slice(0, 100);
  if (!q) return res.json([]);
  try {
    const u = new URLSearchParams({ part: 'snippet', type: 'video', videoCategoryId: '10', videoEmbeddable: 'true', maxResults: '25', q, key });
    const x = await fetch(`https://www.googleapis.com/youtube/v3/search?${u}`, { signal: AbortSignal.timeout(8000) });
    const j = await x.json();
    if (!x.ok) return fail(res, 502, j.error?.message || `YouTube answered ${x.status}`);
    res.json((j.items || []).map((i) => ({ id: i.id.videoId, title: i.snippet.title.replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"'), channel: i.snippet.channelTitle, thumb: i.snippet.thumbnails?.medium?.url || i.snippet.thumbnails?.default?.url })));
  } catch (e) { fail(res, 502, e.message); }
});

module.exports = { router: r };
