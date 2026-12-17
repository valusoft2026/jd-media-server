// IGDB (igdb.com, run by Twitch): covers and game details for every console, free with a Twitch developer app.
// The admin pastes the app's Client ID and Client Secret in Settings → Games; JD gets its own access token from Twitch.
const { getSetting } = require('../../core/db');

// JD system → IGDB platform id
const PLATFORM = { atari2600: 59, atari5200: 66, coleco: 68, nes: 18, fds: 51, segaMS: 64, atari7800: 60, pce: 86, segaMD: 29, gb: 33, lynx: 61,
  segaGG: 35, snes: 19, segaCD: 78, '3do': 50, jaguar: 62, sega32x: 30, segaSaturn: 32, psx: 7, pcfx: 274, vb: 87, n64: 4, gbc: 22, ngp: 119, dc: 23,
  ws: 57, ps2: 8, xbox: 11, gba: 24, gc: 21, nds: 20, psp: 38, x360: 12, wii: 5, ps3: 9, ps4: 48, c64: 15, amiga: 16, dos: 13 };

let tok = { value: null, exp: 0, for: '' };
const keys = () => { const k = getSetting('igdb', null); return k && k.clientId && k.clientSecret ? k : null; };
const enabled = () => !!keys();

async function token(k) {
  if (tok.value && tok.for === k.clientId && Date.now() < tok.exp - 60e3) return tok.value;
  const r = await fetch('https://id.twitch.tv/oauth2/token?' + new URLSearchParams({ client_id: k.clientId, client_secret: k.clientSecret, grant_type: 'client_credentials' }), { method: 'POST', signal: AbortSignal.timeout(15000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new Error(j.message || 'Twitch didn\'t accept the IGDB Client ID / Secret');
  tok = { value: j.access_token, exp: Date.now() + (j.expires_in || 3600) * 1000, for: k.clientId };
  return tok.value;
}
let last = 0;
async function query(endpoint, body) {
  const k = keys(); if (!k) return null;
  const wait = last + 260 - Date.now(); if (wait > 0) await new Promise((r) => setTimeout(r, wait)); // IGDB allows 4 requests a second
  last = Date.now();
  const r = await fetch('https://api.igdb.com/v4/' + endpoint, { method: 'POST', body, signal: AbortSignal.timeout(15000),
    headers: { 'Client-ID': k.clientId, Authorization: 'Bearer ' + (await token(k)), Accept: 'application/json' } });
  if (r.status === 401) { tok.value = null; }
  if (!r.ok) throw new Error('IGDB ' + r.status);
  return r.json();
}

const norm = (t) => String(t || '').toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, ' ').trim();
// Best match for a title on a system: exact name first, then IGDB's own search ranking
async function find(title, system) {
  const plat = PLATFORM[system];
  const t = String(title || '').replace(/\s+-\s+/g, ': ').replace(/"/g, '').trim();
  if (!t) return null;
  const fields = 'fields name, first_release_date, summary, genres.name, cover.image_id, screenshots.image_id, artworks.image_id, involved_companies.company.name, involved_companies.developer, involved_companies.publisher, game_modes.name, multiplayer_modes.offlinemax, platforms;';
  const where = plat ? ` where platforms = (${plat});` : '';
  let list = await query('games', `search "${t}"; ${fields}${where} limit 8;`);
  if ((!list || !list.length) && plat) list = await query('games', `search "${t}"; ${fields} limit 8;`);
  if (!list || !list.length) return null;
  const n = norm(t);
  return list.find((g) => norm(g.name) === n) || list.find((g) => norm(g.name).startsWith(n) || n.startsWith(norm(g.name))) || list[0];
}
const img = (id, size = 't_cover_big_2x') => (id ? `https://images.igdb.com/igdb/image/upload/${size}/${id}.jpg` : null);
// JD's fields from an IGDB game
function details(g) {
  if (!g) return null;
  const co = g.involved_companies || [];
  return {
    name: g.name,
    year: g.first_release_date ? new Date(g.first_release_date * 1000).getUTCFullYear() : null,
    summary: g.summary || null,
    genre: (g.genres || []).map((x) => x.name).slice(0, 2).join(', ') || null,
    developer: co.filter((c) => c.developer).map((c) => c.company?.name).filter(Boolean)[0] || null,
    publisher: co.filter((c) => c.publisher).map((c) => c.company?.name).filter(Boolean)[0] || null,
    players: Math.max(1, ...(g.multiplayer_modes || []).map((m) => m.offlinemax || 0)) || null,
    cover: img(g.cover?.image_id),
    snap: img(g.screenshots?.[0]?.image_id, 't_screenshot_big'),
    art: img(g.artworks?.[0]?.image_id, 't_1080p')
  };
}
// Check the keys work (Settings → Games "Save & test")
async function test() { const g = await find('Super Mario World', 'snes'); return g ? g.name : null; }

module.exports = { enabled, find, details, test, PLATFORM };
