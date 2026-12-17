// Artwork beyond the front cover: back cover, disc, logo, background art — plus where every picture came from.
// Sources, all free and key-less:
//   1. your own scraped media next to the games (Batocera/RetroPie gamelist.xml, ES-DE downloaded_media,
//      Skraper "media" folders, Batocera "images" folders) — used in place, never copied
//   2. libretro-thumbnails (per console): logos (Named_Logos) — box art / screenshots / title screens are done in scraper.js
//   3. Wikipedia: the game's article picture (front cover), only when the article title matches the game
//      AND the article mentions the console
//   4. Wikidata → Wikimedia Commons: the game's logo (free licence; author and licence are saved)
//   5. IGDB, only if you've added its keys: promotional art / background
// Artwork the user picks (Edit info → Artwork) lives in art_user and is never replaced.
const fs = require('fs');
const path = require('path');
const config = require('../../core/config');
const { db } = require('../../core/db');

const KINDS = ['box', 'back', 'disc', 'logo', 'fanart', 'snap', 'title'];
const COL = { box: 'art_box', back: 'art_back', disc: 'art_disc', logo: 'art_logo', fanart: 'art_fanart', snap: 'art_snap', title: 'art_title' };
const IMG = ['png', 'jpg', 'jpeg', 'webp'];
const UA = { 'User-Agent': 'JD-Media-Server/1.0 (https://github.com/valusoft2026/jd-media-server)' };
const json = (s, d) => { try { return s ? JSON.parse(s) : d; } catch { return d; } };

// ---------- 1. your own media folders ----------
const exists = (f) => { try { return fs.statSync(f).isFile(); } catch { return false; } };
const firstImage = (dir, names) => { for (const n of names) for (const e of IMG) { const f = path.join(dir, `${n}.${e}`); if (exists(f)) return f; } return null; };
function localMedia(g) {
  let real; try { real = fs.realpathSync(g.path); } catch { return {}; }
  // a PS3 disc folder: the game is the folder above PS3_GAME, named like "<Game> (USA)"
  const ps3 = real.match(/^(.*)[\\/]PS3_GAME[\\/]USRDIR[\\/]EBOOT\.BIN$/i);
  if (ps3) real = ps3[1];
  const out = {};
  const put = (k, f) => { if (f && !out[k]) out[k] = f; };
  const romDir = path.dirname(real), base = path.basename(real).replace(/\.[^.]+$/, ''), sysName = path.basename(romDir);
  const names = [base, g.title].filter(Boolean);
  // Batocera / RetroPie gamelist.xml
  const es = require('./es').info(g);
  if (es) {
    put('box', es.boxart || es.thumbnail || es.image); put('back', es.boxback); put('disc', es.cartridge);
    put('logo', es.wheel || es.marquee); put('fanart', es.fanart); put('title', es.titleshot);
    if (es.image && es.image !== (es.boxart || es.thumbnail)) put('snap', es.image);
  }
  // Batocera "images" folder: <rom>-image.png, -thumb, -boxback, -fanart, -marquee, -cartridge, -wheel, -titleshot
  const bimg = path.join(romDir, 'images');
  const bat = { box: ['thumb', 'boxart'], back: ['boxback'], disc: ['cartridge'], logo: ['wheel', 'marquee'], fanart: ['fanart'], title: ['titleshot'], snap: ['image'] };
  for (const [k, sfx] of Object.entries(bat)) put(k, firstImage(bimg, names.flatMap((n) => sfx.map((s) => `${n}-${s}`))));
  // Skraper "media" folder next to the games
  const sk = { box: ['box2dfront'], back: ['box2dback'], disc: ['support'], logo: ['wheel', 'wheel-hd', 'marquee'], fanart: ['fanart'], snap: ['screenshot', 'images'], title: ['screenshottitle'] };
  for (const [k, dirs] of Object.entries(sk)) for (const d of dirs) put(k, firstImage(path.join(romDir, 'media', d), names));
  // ES-DE downloaded_media/<system>/<kind>/<rom>.png — look a few folders up
  const de = { box: 'covers', back: 'backcovers', disc: 'physicalmedia', logo: 'marquees', fanart: 'fanart', snap: 'screenshots', title: 'titlescreens' };
  let d = romDir;
  for (let i = 0; i < 5; i++) {
    for (const top of [path.join(d, 'downloaded_media'), path.join(d, 'ES-DE', 'downloaded_media'), path.join(d, '.emulationstation', 'downloaded_media')]) {
      if (!fs.existsSync(top)) continue;
      for (const [k, sub] of Object.entries(de)) put(k, firstImage(path.join(top, sysName, sub), names));
    }
    const up = path.dirname(d); if (up === d) break; d = up;
  }
  return out;
}

// ---------- downloads ----------
async function get(url, ms = 20000) {
  const r = await fetch(url, { signal: AbortSignal.timeout(ms), headers: UA });
  return r.ok ? Buffer.from(await r.arrayBuffer()) : null;
}
async function save(url, dest) {
  if (exists(dest)) return dest;                      // already downloaded — never twice
  const b = await get(url);
  if (!b || b.length < 500) return null;
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  await require('sharp')(b).png().toFile(dest);
  return dest;
}

// ---------- 3/4. Wikipedia + Wikidata/Commons ----------
const words = (t) => t.toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter((w) => w.length > 1 && !['the', 'of', 'and', 'video', 'game'].includes(w));
const titleMatches = (want, pageTitle) => {
  const w = words(want), have = new Set(words(pageTitle.replace(/\s*\(.*?\)\s*/g, ' ')));
  const hit = w.filter((x) => have.has(x)).length;
  return w.length && hit >= (w.length <= 3 ? w.length : Math.ceil(w.length * 0.8));
};
// Console names as Wikipedia writes them (the article must mention one)
const CONSOLE = { segaMD: 'Genesis', segaMS: 'Master System', segaGG: 'Game Gear', segaCD: 'Sega CD', segaSaturn: 'Saturn', sega32x: '32X', psx: 'PlayStation', ps2: 'PlayStation 2', ps3: 'PlayStation 3', ps4: 'PlayStation 4',
  nes: 'Nintendo Entertainment System', snes: 'Super NES', n64: 'Nintendo 64', gc: 'GameCube', wii: 'Wii', gb: 'Game Boy', gbc: 'Game Boy Color', gba: 'Game Boy Advance', nds: 'Nintendo DS',
  psp: 'PlayStation Portable', xbox: 'Xbox', x360: 'Xbox 360', dc: 'Dreamcast', pce: 'TurboGrafx-16', atari2600: 'Atari 2600', atari7800: 'Atari 7800', lynx: 'Lynx', jaguar: 'Jaguar', '3do': '3DO',
  c64: 'Commodore 64', amiga: 'Amiga', dos: 'MS-DOS', ngp: 'Neo Geo Pocket', ws: 'WonderSwan', vb: 'Virtual Boy', coleco: 'ColecoVision', fds: 'Famicom Disk System', atari5200: 'Atari 5200', pcfx: 'PC-FX' };
async function wiki(g, sysName) {
  const t = String(g.title || '').replace(/\s+-\s+/g, ': ').trim();
  if (!t) return null;
  const consoleName = CONSOLE[g.system] || sysName;
  const q = new URLSearchParams({ action: 'query', format: 'json', generator: 'search', gsrsearch: `${t} "${consoleName}" video game`, gsrlimit: '5',
    prop: 'pageimages|pageprops|info', piprop: 'thumbnail|name', pithumbsize: '600', pilicense: 'any', ppprop: 'wikibase_item', inprop: 'url', origin: '*' });
  const r = await fetch('https://en.wikipedia.org/w/api.php?' + q, { signal: AbortSignal.timeout(15000), headers: UA });
  if (!r.ok) return null;
  const pages = Object.values((await r.json())?.query?.pages || {}).sort((a, b) => (a.index || 0) - (b.index || 0));
  const p = pages.find((x) => titleMatches(t, x.title));   // the quoted console name in the search makes sure the article mentions it
  return p ? { title: p.title, url: p.fullurl, image: p.thumbnail?.source || null, file: p.pageimage || null, qid: p.pageprops?.wikibase_item || null } : null;
}
async function commonsLogo(qid) {
  const r = await fetch('https://www.wikidata.org/w/api.php?' + new URLSearchParams({ action: 'wbgetclaims', format: 'json', entity: qid, property: 'P154', origin: '*' }), { signal: AbortSignal.timeout(15000), headers: UA });
  if (!r.ok) return null;
  const file = (await r.json())?.claims?.P154?.[0]?.mainsnak?.datavalue?.value;
  if (!file) return null;
  const i = await fetch('https://commons.wikimedia.org/w/api.php?' + new URLSearchParams({ action: 'query', format: 'json', titles: 'File:' + file, prop: 'imageinfo', iiprop: 'url|extmetadata', iiurlwidth: '800', origin: '*' }), { signal: AbortSignal.timeout(15000), headers: UA });
  const info = Object.values((await i.json())?.query?.pages || {})[0]?.imageinfo?.[0];
  if (!info) return null;
  const m = info.extmetadata || {}, strip = (x) => String(x?.value || '').replace(/<[^>]+>/g, '').trim();
  return { url: info.thumburl || info.url, page: info.descriptionurl, license: strip(m.LicenseShortName) || null, author: strip(m.Artist) || null };
}

// ---------- fill in a game's missing pictures ----------
// ctx: { dir, key, thumbs (libretro system name), names (names to try), fetchArt (libretro helper), igdb (details or null), online, force }
async function fill(g, ctx) {
  const fresh = db.prepare('SELECT * FROM games WHERE id = ?').get(g.id) || g;
  const user = json(fresh.art_user, {}), src = json(fresh.art_src, {});
  const have = (k) => user[k] || (k === 'box' ? fresh.art || fresh.art_box : fresh[COL[k]]);
  const set = {};
  const take = (k, file, from) => { if (!file || user[k] || set[k] || (have(k) && !ctx.force)) return; set[k] = file; src[k] = from; };

  // 1. your own media (beats anything downloaded)
  const local = localMedia(fresh);
  for (const k of KINDS) if (local[k] && !(user[k])) { if (!have(k) || ctx.force) { set[k] = local[k]; src[k] = { source: 'Your media folder', file: local[k] }; } }
  // where the box/snap/title from the libretro sets came from (scraper.js already saved them)
  for (const k of ['box', 'snap', 'title']) if (fresh[COL[k]] && !src[k] && !set[k] && String(fresh[COL[k]]).startsWith(config.dirs.artwork)) src[k] = { source: 'libretro-thumbnails', url: 'https://github.com/libretro-thumbnails' };

  if (ctx.online) {
    // 2. libretro logo
    if (!have('logo') && !set.logo && ctx.thumbs) {
      const f = await ctx.fetchArt(ctx.thumbs, 'Named_Logos', ctx.names, path.join(ctx.dir, `${ctx.key}.logo.png`)).catch(() => null);
      take('logo', f, { source: 'libretro-thumbnails', url: 'https://github.com/libretro-thumbnails' });
    }
    // a Wikipedia cover is replaced on Refresh if a better one turns up (it may show another console's box)
    if (ctx.force && src.box?.source === 'Wikipedia' && !set.box && fresh.art_box) { try { fs.rmSync(fresh.art_box, { force: true }); } catch {} fresh.art_box = null; delete src.box; db.prepare('UPDATE games SET art_box = NULL WHERE id = ?').run(g.id); }
    // 3/4. Wikipedia cover, Commons logo
    const needWiki = (!have('box') && !set.box) || (!have('logo') && !set.logo);
    if (needWiki && !['arcade', 'mame'].includes(g.system)) {
      const w = await wiki(fresh, ctx.sysName).catch(() => null);
      if (w?.image && !have('box') && !set.box) {
        const f = await save(w.image, path.join(ctx.dir, `${ctx.key}.box.png`)).catch(() => null);
        take('box', f, { source: 'Wikipedia', page: w.url, file: w.file ? `File:${w.file}` : null, license: 'Cover art (non-free, shown as identification)' });
      }
      if (w?.qid && !have('logo') && !set.logo) {
        const l = await commonsLogo(w.qid).catch(() => null);
        if (l) { const f = await save(l.url, path.join(ctx.dir, `${ctx.key}.logo.png`)).catch(() => null); take('logo', f, { source: 'Wikimedia Commons', page: l.page, license: l.license, author: l.author }); }
      }
    }
    // 5. IGDB extras (only with keys)
    if (ctx.igdb?.art && !have('fanart') && !set.fanart) {
      const f = await save(ctx.igdb.art, path.join(ctx.dir, `${ctx.key}.fanart.png`)).catch(() => null);
      take('fanart', f, { source: 'IGDB', url: 'https://www.igdb.com' });
    }
  }
  const cols = Object.keys(set).map((k) => `${COL[k]} = ?`);
  const gotBox = !!(have('box') || set.box);
  db.prepare(`UPDATE games SET ${cols.length ? cols.join(', ') + ', ' : ''}art_src = ?, art_checked = ?, art_tries = ? WHERE id = ?`)
    .run(...Object.values(set), JSON.stringify(src), Date.now(), gotBox ? 0 : (fresh.art_tries || 0) + 1, g.id);
  return { box: gotBox, added: Object.keys(set) };
}

// ---------- your own pictures ----------
const CUSTOM = () => path.join(config.dirs.artwork, '_custom');
async function setUser(id, kind, buf) {
  if (!KINDS.includes(kind)) throw new Error('Unknown kind of artwork');
  const g = db.prepare('SELECT art_user, art_src FROM games WHERE id = ?').get(id);
  if (!g) throw new Error('No such game');
  const f = path.join(CUSTOM(), `${id}.${kind}.png`);
  fs.mkdirSync(CUSTOM(), { recursive: true });
  await require('sharp')(buf).rotate().png().toFile(f);
  const user = json(g.art_user, {}), src = json(g.art_src, {});
  user[kind] = f; src[kind] = { source: 'You' };
  db.prepare('UPDATE games SET art_user = ?, art_src = ? WHERE id = ?').run(JSON.stringify(user), JSON.stringify(src), id);
  return f;
}
function clearUser(id, kind) {
  const g = db.prepare('SELECT art_user, art_src FROM games WHERE id = ?').get(id);
  if (!g) return;
  const user = json(g.art_user, {}), src = json(g.art_src, {});
  if (user[kind]) { try { fs.rmSync(user[kind], { force: true }); } catch {} }
  delete user[kind]; delete src[kind];
  db.prepare('UPDATE games SET art_user = ?, art_src = ? WHERE id = ?').run(JSON.stringify(user), JSON.stringify(src), id);
}
// the file to show for a kind (yours first)
function fileFor(g, kind) {
  const user = json(g.art_user, {});
  if (user[kind] && exists(user[kind])) return user[kind];
  const f = kind === 'box' ? g.art || g.art_box : g[COL[kind]];
  return f && exists(f) ? f : null;
}
const flags = (g) => { const user = json(g.art_user, {}); return Object.fromEntries(KINDS.map((k) => [k, !!(user[k] || (k === 'box' ? g.art || g.art_box : g[COL[k]]))])); };

// ---------- numbers for the Artwork Manager ----------
function stats() {
  const r = db.prepare(`SELECT COUNT(*) total,
      SUM(CASE WHEN scraped_at IS NOT NULL THEN 1 ELSE 0 END) scanned,
      SUM(CASE WHEN COALESCE(art, art_box) IS NOT NULL OR art_user LIKE '%"box"%' THEN 1 ELSE 0 END) withCover,
      SUM(CASE WHEN art_back IS NOT NULL OR art_user LIKE '%"back"%' THEN 1 ELSE 0 END) back,
      SUM(CASE WHEN art_disc IS NOT NULL OR art_user LIKE '%"disc"%' THEN 1 ELSE 0 END) disc,
      SUM(CASE WHEN art_logo IS NOT NULL OR art_user LIKE '%"logo"%' THEN 1 ELSE 0 END) logo,
      SUM(CASE WHEN art_snap IS NOT NULL THEN 1 ELSE 0 END) snap,
      SUM(CASE WHEN art_fanart IS NOT NULL OR art_user LIKE '%"fanart"%' THEN 1 ELSE 0 END) fanart,
      SUM(CASE WHEN scraped_at IS NOT NULL AND COALESCE(art, art_box) IS NULL AND COALESCE(art_user, '') NOT LIKE '%"box"%' AND COALESCE(art_tries, 0) > 0 THEN 1 ELSE 0 END) failed
    FROM games WHERE COALESCE(offline, 0) = 0 AND dup_of IS NULL`).get();
  r.missing = r.total - r.withCover;
  r.missingList = db.prepare(`SELECT id, system, title, art_tries tries, art_checked checked FROM games WHERE COALESCE(offline,0) = 0 AND dup_of IS NULL
      AND COALESCE(art, art_box) IS NULL AND COALESCE(art_user, '') NOT LIKE '%"box"%' ORDER BY system, sort_title LIMIT 200`).all();
  return r;
}

// One-time: covers fetched from Wikipedia by 0.13.7–0.14 (before the console check) have no source recorded —
// drop them so the next scan looks again with the console check
(function recheckOldWikiCovers() {
  try {
    const { getSetting, setSetting } = require('../../core/db');
    if (getSetting('artFix015', false)) return;
    const since = Date.parse('2026-12-17T15:00:00Z');
    const rows = db.prepare('SELECT id, art_box FROM games WHERE art_box IS NOT NULL AND art_src IS NULL AND scraped_at >= ?').all(since);
    for (const r of rows) { try { fs.rmSync(r.art_box, { force: true }); } catch {} }
    db.prepare('UPDATE games SET art_box = NULL, art_checked = NULL, art_tries = 0, scraped_at = NULL WHERE art_box IS NOT NULL AND art_src IS NULL AND scraped_at >= ?').run(since);
    setSetting('artFix015', true);
    if (rows.length) console.log(`[art] ${rows.length} covers from the old Wikipedia lookup will be checked again (now matched by console too)`);
  } catch (e) { console.warn('[art] recheck:', e.message); }
})();

module.exports = { KINDS, COL, fill, localMedia, setUser, clearUser, fileFor, flags, stats };
