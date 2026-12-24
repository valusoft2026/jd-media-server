// Streaming services: tiles for the services you pay for, one search across everything,
// trending / coming soon rows, "where to watch" (TMDB, data by JustWatch), and a watchlist.
// The services themselves open on the device (their app on Fire TV, the browser elsewhere);
// their copy protection means they can never be played through the hub.
const fs = require('fs');
const path = require('path');
const express = require('express');
const { db } = require('./db');
const { getSetting, setSetting } = require('../../core/db');
const auth = require('../../core/auth');
const meta = require('./meta');
const U = require('./util');

const q = (s) => encodeURIComponent(s);
const SERVICES = [
  // subscription
  { id: 'netflix', name: 'Netflix', kind: 'sub', color: '#E50914', web: 'https://www.netflix.com/', search: (t) => `https://www.netflix.com/search?q=${q(t)}`, android: 'com.netflix.ninja', match: ['netflix'] },
  { id: 'prime', name: 'Prime Video', kind: 'sub', color: '#1A98FF', web: 'https://www.amazon.com/gp/video/storefront', search: (t) => `https://www.amazon.com/s?k=${q(t)}&i=instant-video`, android: 'com.amazon.avod', match: ['amazon prime video', 'prime video', 'amazon video', 'amazon prime video with ads'] },
  { id: 'disney', name: 'Disney+', kind: 'sub', color: '#113CCF', web: 'https://www.disneyplus.com/', search: (t) => `https://www.disneyplus.com/search?q=${q(t)}`, android: 'com.disney.disneyplus', match: ['disney plus', 'disney+'] },
  { id: 'max', name: 'HBO Max', kind: 'sub', color: '#002BE7', web: 'https://play.hbomax.com/', search: (t) => `https://play.hbomax.com/search?q=${q(t)}`, android: 'com.wbd.stream', match: ['max', 'hbo max', 'max amazon channel'] },
  { id: 'hulu', name: 'Hulu', kind: 'sub', color: '#1CE783', web: 'https://www.hulu.com/', search: (t) => `https://www.hulu.com/search?q=${q(t)}`, android: 'com.hulu.plus', match: ['hulu'] },
  { id: 'appletv', name: 'Apple TV', kind: 'sub', color: '#111111', web: 'https://tv.apple.com/', search: (t) => `https://tv.apple.com/search?term=${q(t)}`, android: 'com.apple.atve.amazon.appletv', match: ['apple tv plus', 'apple tv+', 'apple tv'] },
  { id: 'paramount', name: 'Paramount+', kind: 'sub', color: '#0064FF', web: 'https://www.paramountplus.com/', search: (t) => `https://www.paramountplus.com/search/?q=${q(t)}`, android: 'com.cbs.ott', match: ['paramount plus', 'paramount+', 'paramount plus essential', 'paramount plus premium'] },
  { id: 'peacock', name: 'Peacock', kind: 'sub', color: '#000000', web: 'https://www.peacocktv.com/', search: (t) => `https://www.peacocktv.com/watch/search?q=${q(t)}`, android: 'com.peacocktv.peacockandroid', match: ['peacock', 'peacock premium', 'peacock premium plus'] },
  { id: 'starz', name: 'Starz', kind: 'sub', color: '#000000', web: 'https://www.starz.com/', search: (t) => `https://www.starz.com/us/en/search?q=${q(t)}`, android: 'com.bydeluxe.d3.android.program.starz', match: ['starz'] },
  { id: 'amcplus', name: 'AMC+', kind: 'sub', color: '#000000', web: 'https://www.amcplus.com/', search: (t) => `https://www.amcplus.com/search?q=${q(t)}`, android: null, match: ['amc plus', 'amc+'] },
  { id: 'mgmplus', name: 'MGM+', kind: 'sub', color: '#C9A227', web: 'https://www.mgmplus.com/', search: null, android: null, match: ['mgm plus', 'mgm+'] },
  { id: 'discovery', name: 'Discovery+', kind: 'sub', color: '#0A5CFF', web: 'https://www.discoveryplus.com/', search: null, android: 'com.discovery.discoveryplus.firetv', match: ['discovery+', 'discovery plus'] },
  { id: 'crunchyroll', name: 'Crunchyroll', kind: 'sub', color: '#F47521', web: 'https://www.crunchyroll.com/', search: (t) => `https://www.crunchyroll.com/search?q=${q(t)}`, android: 'com.crunchyroll.crunchyroid', match: ['crunchyroll'] },
  { id: 'britbox', name: 'BritBox', kind: 'sub', color: '#1D3C6E', web: 'https://www.britbox.com/', search: null, android: null, match: ['britbox', 'britbox amazon channel'] },
  { id: 'acorn', name: 'Acorn TV', kind: 'sub', color: '#2E7D32', web: 'https://acorn.tv/', search: null, android: null, match: ['acorn tv', 'acorntv'] },
  { id: 'shudder', name: 'Shudder', kind: 'sub', color: '#C8102E', web: 'https://www.shudder.com/', search: null, android: null, match: ['shudder'] },
  { id: 'betplus', name: 'BET+', kind: 'sub', color: '#6B2C91', web: 'https://www.betplus.com/', search: null, android: null, match: ['bet+', 'bet plus'] },
  { id: 'hallmark', name: 'Hallmark+', kind: 'sub', color: '#5B2A86', web: 'https://www.hallmarkplus.com/', search: null, android: null, match: ['hallmark+', 'hallmark plus', 'hallmark movies now'] },
  { id: 'fandango', name: 'Fandango at Home (rent/buy)', kind: 'sub', color: '#3399FF', web: 'https://athome.fandango.com/', search: (t) => `https://athome.fandango.com/content/browse/search?searchString=${q(t)}`, android: null, match: ['fandango at home', 'vudu'] },
  { id: 'moviesanywhere', name: 'Movies Anywhere (movies you own)', kind: 'sub', color: '#1F2A44', web: 'https://moviesanywhere.com/', search: null, android: 'com.moviesanywhere.ama', match: ['movies anywhere'] },
  // live TV
  { id: 'youtubetv', name: 'YouTube TV', kind: 'live', color: '#FF0000', web: 'https://tv.youtube.com/', search: null, android: 'com.google.android.youtube.tvunplugged', match: ['youtube tv'] },
  { id: 'sling', name: 'Sling TV', kind: 'live', color: '#0072CE', web: 'https://watch.sling.com/', search: null, android: 'com.sling', match: ['sling tv'] },
  { id: 'fubo', name: 'Fubo', kind: 'live', color: '#FA4616', web: 'https://www.fubo.tv/', search: null, android: 'com.fubo.firetv.screen', match: ['fubotv', 'fubo'] },
  { id: 'directv', name: 'DirecTV Stream', kind: 'live', color: '#00A6D6', web: 'https://stream.directv.com/', search: null, android: null, match: ['directv', 'directv stream'] },
  { id: 'philo', name: 'Philo', kind: 'live', color: '#6C3BFF', web: 'https://www.philo.com/', search: null, android: 'com.philo.philo', match: ['philo'] },
  { id: 'frndly', name: 'Frndly TV', kind: 'live', color: '#1A8CFF', web: 'https://watch.frndlytv.com/', search: null, android: null, match: ['frndly tv'] },
  // sports
  { id: 'espn', name: 'ESPN', kind: 'sports', color: '#D50A0A', web: 'https://www.espn.com/watch/', search: null, android: 'com.espn.gtv', match: ['espn+', 'espn plus', 'espn'] },
  { id: 'nflplus', name: 'NFL+', kind: 'sports', color: '#013369', web: 'https://www.nfl.com/plus/', search: null, android: null, match: ['nfl+', 'nfl plus'] },
  { id: 'mlbtv', name: 'MLB.TV', kind: 'sports', color: '#041E42', web: 'https://www.mlb.com/tv', search: null, android: null, match: ['mlb tv', 'mlb.tv'] },
  { id: 'nba', name: 'NBA League Pass', kind: 'sports', color: '#1D428A', web: 'https://www.nba.com/watch', search: null, android: null, match: ['nba league pass'] },
  // free
  { id: 'youtube', name: 'YouTube', kind: 'free', color: '#FF0000', web: 'https://www.youtube.com/', search: (t) => `https://www.youtube.com/results?search_query=${q(t)}`, android: 'com.amazon.firetv.youtube', match: ['youtube', 'youtube premium'] },
  { id: 'tubi', name: 'Tubi', kind: 'free', color: '#7408FF', web: 'https://tubitv.com/', search: (t) => `https://tubitv.com/search/${q(t)}`, android: 'com.tubitv', match: ['tubi', 'tubi tv'] },
  { id: 'pluto', name: 'Pluto TV', kind: 'free', color: '#E3C600', web: 'https://pluto.tv/', search: (t) => `https://pluto.tv/search/details?query=${q(t)}`, android: 'tv.pluto.android', match: ['pluto tv'] },
  { id: 'roku', name: 'The Roku Channel', kind: 'free', color: '#6C3C97', web: 'https://therokuchannel.roku.com/', search: (t) => `https://therokuchannel.roku.com/search/${q(t)}`, android: null, match: ['the roku channel', 'roku channel'] },
  { id: 'plex', name: 'Plex', kind: 'free', color: '#E5A00D', web: 'https://watch.plex.tv/', search: (t) => `https://watch.plex.tv/search?q=${q(t)}`, android: 'com.plexapp.android', match: ['plex', 'plex channel'] },
  { id: 'xumo', name: 'Xumo Play', kind: 'free', color: '#7B2CBF', web: 'https://play.xumo.com/', search: null, android: null, match: ['xumo play'] },
  { id: 'pbs', name: 'PBS', kind: 'free', color: '#2638C4', web: 'https://www.pbs.org/video/', search: (t) => `https://www.pbs.org/search/?q=${q(t)}`, android: null, match: ['pbs', 'pbs video'] },
  { id: 'pbskids', name: 'PBS Kids', kind: 'free', color: '#2E9E44', web: 'https://pbskids.org/video/', search: null, android: null, match: ['pbs kids'] },
  { id: 'kanopy', name: 'Kanopy (library card)', kind: 'free', color: '#E3483A', web: 'https://www.kanopy.com/', search: (t) => `https://www.kanopy.com/search?query=${q(t)}`, android: null, match: ['kanopy'] },
  { id: 'hoopla', name: 'Hoopla (library card)', kind: 'free', color: '#1B75BC', web: 'https://www.hoopladigital.com/', search: (t) => `https://www.hoopladigital.com/search?q=${q(t)}`, android: null, match: ['hoopla'] },
  // music (the Music section; Spotify, Apple Music and YouTube Music also play inside JD once set up)
  { id: 'spotify', name: 'Spotify', kind: 'music', color: '#1DB954', web: 'https://open.spotify.com/', search: (t) => `https://open.spotify.com/search/${q(t)}`, android: 'com.spotify.tv.android', match: [] },
  { id: 'applemusic', name: 'Apple Music', kind: 'music', color: '#FA243C', web: 'https://music.apple.com/', search: (t) => `https://music.apple.com/search?term=${q(t)}`, android: 'com.apple.android.music', match: [] },
  { id: 'ytmusic', name: 'YouTube Music', kind: 'music', color: '#FF0000', web: 'https://music.youtube.com/', search: (t) => `https://music.youtube.com/search?q=${q(t)}`, android: null, match: [] },
  { id: 'amazonmusic', name: 'Amazon Music', kind: 'music', color: '#25D1DA', web: 'https://music.amazon.com/', search: (t) => `https://music.amazon.com/search/${q(t)}`, android: 'com.amazon.bueller.music', match: [] },
  { id: 'pandora', name: 'Pandora', kind: 'music', color: '#224099', web: 'https://www.pandora.com/', search: (t) => `https://www.pandora.com/search/${q(t)}/all`, android: 'com.pandora.android.gtv', match: [] },
  { id: 'tidal', name: 'TIDAL', kind: 'music', color: '#111111', web: 'https://listen.tidal.com/', search: (t) => `https://listen.tidal.com/search?q=${q(t)}`, android: 'com.aspiro.tidal', match: [] },
  { id: 'siriusxm', name: 'SiriusXM', kind: 'music', color: '#0000EB', web: 'https://www.siriusxm.com/player', search: null, android: 'com.sirius', match: [] },
  { id: 'deezer', name: 'Deezer', kind: 'music', color: '#A238FF', web: 'https://www.deezer.com/', search: (t) => `https://www.deezer.com/search/${q(t)}`, android: 'deezer.android.tv', match: [] },
  { id: 'iheart', name: 'iHeartRadio', kind: 'music', color: '#C6002B', web: 'https://www.iheart.com/', search: null, android: 'com.clearchannel.iheartradio.controller', match: [] },
  { id: 'soundcloud', name: 'SoundCloud', kind: 'music', color: '#FF5500', web: 'https://soundcloud.com/', search: (t) => `https://soundcloud.com/search?q=${q(t)}`, android: null, match: [] },
];
const norm = (s) => String(s || '').toLowerCase().replace(/\s+(with ads|standard with ads|basic with ads|premium|amazon channel|apple tv channel|roku premium channel)$/g, '').replace(/\s+/g, ' ').trim();
const serviceFor = (providerName) => { const n = norm(providerName); return SERVICES.find((s) => s.match.includes(n)) || null; };
const mine = () => getSetting('streamingServices', ['netflix', 'prime', 'disney', 'youtube', 'tubi', 'pluto']);
const region = () => getSetting('streamingRegion', 'US');

const img = (p, size = 'w342') => (p ? `/api/watch/img/${size}${p}` : null);
const card = (x, type) => {
  const t = x.media_type || type;
  return { type: t, id: x.id, title: x.title || x.name, year: Number((x.release_date || x.first_air_date || '').slice(0, 4)) || null, date: x.release_date || x.first_air_date || null, poster: img(x.poster_path), backdrop: img(x.backdrop_path, 'w780'), overview: x.overview, rating: x.vote_average || null };
};
const localMatch = (type, id) => type === 'movie'
  ? db.prepare("SELECT id FROM media_items WHERE kind = 'movie' AND tmdb_id = ? AND dup_of IS NULL LIMIT 1").get(id)
  : db.prepare('SELECT id FROM media_shows WHERE tmdb_id = ? LIMIT 1').get(id);

const r = express.Router();
const json = express.json();
const need = (res, e) => res.status(e.message === 'No TMDB key' ? 409 : 502).json({ error: e.message === 'No TMDB key' ? 'Add your free TMDB key in Settings → Videos to turn this on.' : e.message });

r.get('/services', (req, res) => res.json({ region: region(), enabled: mine(), hidden: getSetting('streamingHidden', []), all: SERVICES.map(({ search, match, ...s }) => ({ ...s, canSearch: !!search })) }));
r.put('/services', auth.requireAdmin, json, (req, res) => {
  const b = req.body || {};
  if (Array.isArray(b.enabled)) setSetting('streamingServices', b.enabled.filter((id) => SERVICES.some((s) => s.id === id)));
  if (Array.isArray(b.hidden)) setSetting('streamingHidden', b.hidden.filter((id) => SERVICES.some((s) => s.id === id)));
  if (typeof b.region === 'string' && /^[A-Z]{2}$/.test(b.region)) setSetting('streamingRegion', b.region);
  res.json({ ok: true });
});
// Opening a service: where to send this device (the app on Fire TV, the site everywhere else)
r.get('/open/:service', (req, res) => {
  const s = SERVICES.find((x) => x.id === req.params.service);
  if (!s) return res.status(404).end();
  const t = String(req.query.title || '');
  res.json({ url: t && s.search ? s.search(t) : s.web, android: s.android, name: s.name });
});

r.get('/home', async (req, res) => {
  try {
    const reg = region();
    const ids = [];
    const [trend, upMovies, upTv, popMine] = await Promise.all([
      meta.tmdb('/trending/all/week', {}, 6),
      meta.tmdb('/movie/upcoming', { region: reg }, 12),
      meta.tmdb('/tv/on_the_air', {}, 12),
      meta.tmdb('/discover/tv', { watch_region: reg, sort_by: 'popularity.desc', with_watch_monetization_types: 'flatrate|free|ads' }, 12)
    ]);
    const today = new Date().toISOString().slice(0, 10);
    res.json({
      rows: [
        { title: 'Trending this week', items: (trend.results || []).filter((x) => x.media_type !== 'person').map((x) => card(x)) },
        { title: 'Coming soon to theaters', items: (upMovies.results || []).filter((x) => (x.release_date || '') >= today).sort((a, b) => a.release_date.localeCompare(b.release_date)).map((x) => card(x, 'movie')) },
        { title: 'New episodes this week', items: (upTv.results || []).map((x) => card(x, 'tv')) },
        { title: 'Popular shows to stream', items: (popMine.results || []).map((x) => card(x, 'tv')) }
      ].filter((r) => r.items.length)
    });
  } catch (e) { need(res, e); }
});

function whereFrom(d) {
  const wp = d['watch/providers']?.results?.[region()] || {};
  const seen = new Set(), where = [];
  for (const [kind, label] of [['flatrate', 'Included'], ['free', 'Free'], ['ads', 'Free with ads'], ['rent', 'Rent'], ['buy', 'Buy']]) {
    for (const p of wp[kind] || []) {
      const s = serviceFor(p.provider_name);
      const key = (s?.id || p.provider_name) + kind;
      if (seen.has(key)) continue; seen.add(key);
      where.push({ kind, label, name: s?.name || p.provider_name, service: s?.id || null, mine: !!s && mine().includes(s.id), logo: img(p.logo_path, 'w92') });
    }
  }
  return where.sort((a, b) => (b.mine - a.mine) || 0);
}
const trailerOf = (d) => { const v = d.videos?.results || []; const t = v.find((x) => x.site === 'YouTube' && x.type === 'Trailer') || v.find((x) => x.site === 'YouTube' && x.type === 'Teaser') || v.find((x) => x.site === 'YouTube'); return t ? t.key : null; };
r.get('/title/:type/:id', async (req, res) => {
  const type = req.params.type === 'tv' ? 'tv' : 'movie', id = Number(req.params.id);
  try {
    const d = await meta.tmdb(`/${type}/${id}`, { append_to_response: 'videos,watch/providers,credits' + (type === 'tv' ? ',content_ratings' : ',release_dates') }, 24);
    const wp = d['watch/providers']?.results?.[region()] || {};
    const seen = new Set();
    const where = [];
    for (const [kind, label] of [['flatrate', 'Included'], ['free', 'Free'], ['ads', 'Free with ads'], ['rent', 'Rent'], ['buy', 'Buy']]) {
      for (const p of wp[kind] || []) {
        const s = serviceFor(p.provider_name);
        const key = (s?.id || p.provider_name) + kind;
        if (seen.has(key)) continue; seen.add(key);
        where.push({ kind, label, name: s?.name || p.provider_name, service: s?.id || null, mine: !!s && mine().includes(s.id), logo: img(p.logo_path, 'w92') });
      }
    }
    where.sort((a, b) => (b.mine - a.mine) || 0);
    const trailer = (d.videos?.results || []).find((v) => v.site === 'YouTube' && v.type === 'Trailer') || (d.videos?.results || []).find((v) => v.site === 'YouTube');
    const local = localMatch(type, id);
    const wl = db.prepare('SELECT 1 FROM watchlist WHERE user_id = ? AND tmdb_type = ? AND tmdb_id = ?').get(req.user.id, type, id);
    res.json({
      ...card(d, type), tagline: d.tagline || '', genres: (d.genres || []).map((g) => g.name), runtime: d.runtime || d.episode_run_time?.[0] || null,
      seasons: d.number_of_seasons || null, next: d.next_episode_to_air ? { date: d.next_episode_to_air.air_date, s: d.next_episode_to_air.season_number, e: d.next_episode_to_air.episode_number, name: d.next_episode_to_air.name } : null,
      cast: (d.credits?.cast || []).slice(0, 10).map((c) => ({ name: c.name, role: c.character })), trailer: trailer?.key || null,
      where, justwatch: wp.link || null, local: local ? { type: type === 'movie' ? 'item' : 'show', id: local.id } : null, watchlist: !!wl
    });
  } catch (e) { need(res, e); }
});

// One search box: your movies & shows, Live TV channels, games, and everything on streaming services
r.get('/search', async (req, res) => {
  const s = String(req.query.q || '').trim();
  if (!s) return res.json({ library: [], shows: [], channels: [], games: [], streaming: [] });
  const like = `%${s}%`;
  const library = db.prepare("SELECT id, kind, title, year, show_id FROM media_items WHERE kind IN ('movie','video') AND dup_of IS NULL AND title LIKE ? ORDER BY sort_title LIMIT 30").all(like);
  const shows = db.prepare('SELECT id, title, year FROM media_shows WHERE title LIKE ? ORDER BY sort_title LIMIT 20').all(like);
  const channels = db.prepare('SELECT c.id, c.name, c.grp FROM tv_channels c JOIN tv_sources t ON t.id = c.source_id AND t.enabled = 1 WHERE c.hidden = 0 AND c.name LIKE ? ORDER BY c.name LIMIT 20').all(like);
  const games = db.prepare('SELECT id, title, system FROM games WHERE dup_of IS NULL AND COALESCE(offline, 0) = 0 AND title LIKE ? ORDER BY sort_title LIMIT 20').all(like);
  let streaming = [];
  if (meta.tmdbKey() && meta.online()) {
    try {
      const m = await meta.tmdb('/search/multi', { query: s, include_adult: 'false' }, 24);
      streaming = (m.results || []).filter((x) => x.media_type === 'movie' || x.media_type === 'tv').slice(0, 20).map((x) => ({ ...card(x), local: !!localMatch(x.media_type, x.id) }));
      // where to watch + trailer for the top results (one cached call each)
      await Promise.all(streaming.slice(0, 12).map(async (x) => {
        try { const d = await meta.tmdb(`/${x.type}/${x.id}`, { append_to_response: 'videos,watch/providers' }, 24); x.where = whereFrom(d).filter((w) => w.kind !== 'buy'); x.trailer = trailerOf(d); } catch {}
      }));
    } catch {}
  }
  res.json({ library, shows, channels, games, streaming, tmdb: !!meta.tmdbKey() });
});

r.get('/watchlist', (req, res) => res.json(db.prepare('SELECT tmdb_type type, tmdb_id id, title, poster, year FROM watchlist WHERE user_id = ? ORDER BY added_at DESC').all(req.user.id)));
r.post('/watchlist', json, (req, res) => {
  const b = req.body || {};
  const type = b.type === 'tv' ? 'tv' : 'movie', id = Number(b.id);
  if (!id) return res.status(400).end();
  const has = db.prepare('SELECT 1 FROM watchlist WHERE user_id = ? AND tmdb_type = ? AND tmdb_id = ?').get(req.user.id, type, id);
  if (has) db.prepare('DELETE FROM watchlist WHERE user_id = ? AND tmdb_type = ? AND tmdb_id = ?').run(req.user.id, type, id);
  else db.prepare('INSERT INTO watchlist(user_id, tmdb_type, tmdb_id, title, poster, year, added_at) VALUES(?,?,?,?,?,?,?)').run(req.user.id, type, id, String(b.title || '').slice(0, 200), b.poster || null, Number(b.year) || null, Date.now());
  res.json({ watchlist: !has });
});
// Service logos: each service's own logo from TMDB's provider list (falls back to its site icon),
// saved on the server so tiles keep their logos with the internet off
const LOGOS = path.join(U.CACHE, 'logos');
fs.mkdirSync(LOGOS, { recursive: true });
let provList = null;
async function providerLogos() {
  if (provList) return provList;
  const reg = region();
  const [m, t] = await Promise.all([meta.tmdb('/watch/providers/movie', { watch_region: reg }, 24 * 30), meta.tmdb('/watch/providers/tv', { watch_region: reg }, 24 * 30)]);
  provList = [...(m.results || []), ...(t.results || [])];
  return provList;
}
async function fetchImage(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(8000), headers: { 'user-agent': 'Mozilla/5.0 (JD Media Server)' } });
  if (!r.ok || !/^image\//.test(r.headers.get('content-type') || '')) return null;
  const b = Buffer.from(await r.arrayBuffer());
  return b.length > 300 ? b : null;
}
const logoJobs = new Map();
function getLogo(s) {
  if (!logoJobs.has(s.id)) {
    logoJobs.set(s.id, (async () => {
      let b = null;
      try { const p = (await providerLogos()).find((x) => s.match.includes(norm(x.provider_name)) || norm(x.provider_name) === norm(s.name)); if (p?.logo_path) b = await fetchImage(`https://image.tmdb.org/t/p/w300${p.logo_path}`); } catch {}
      if (!b) b = await fetchImage(new URL(s.web).origin + '/apple-touch-icon.png').catch(() => null);
      if (!b) b = await fetchImage(`https://www.google.com/s2/favicons?domain=${new URL(s.web).hostname}&sz=256`).catch(() => null);
      if (!b) return false;
      try { b = await require('sharp')(b).resize(256, 256, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer(); } catch {}
      fs.writeFileSync(path.join(LOGOS, `${s.id}.png`), b);
      return true;
    })().finally(() => setTimeout(() => logoJobs.delete(s.id), 10 * 60e3)));
  }
  return logoJobs.get(s.id);
}
r.get('/logo/:id', async (req, res) => {
  const s = SERVICES.find((x) => x.id === req.params.id);
  if (!s) return res.status(404).end();
  const f = path.join(LOGOS, `${s.id}.png`);
  if (!fs.existsSync(f) && meta.online()) await getLogo(s).catch(() => false);
  if (!fs.existsSync(f)) { res.setHeader('Cache-Control', 'no-store'); return res.status(404).end(); }
  res.setHeader('Cache-Control', 'max-age=2592000');
  res.sendFile(f);
});

r.get('/img/:size/:file', async (req, res) => {
  if (!/^w\d{2,4}$|^original$/.test(req.params.size) || !/^[\w.-]+$/.test(req.params.file)) return res.status(400).end();
  try {
    const ref = await meta.tmdbImage('/' + req.params.file, req.params.size);
    if (!ref) return res.status(404).end();
    res.setHeader('Cache-Control', 'max-age=604800');
    res.sendFile(U.cacheFile('art', ref.slice('cache:art/'.length)));
  } catch { res.status(404).end(); }
});
module.exports = { router: r, SERVICES };
