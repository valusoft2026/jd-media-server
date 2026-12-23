// Photos of the real consoles for the Systems page, from each console's Wikipedia article
// (mostly public-domain photos on Wikimedia Commons). Downloaded once, then kept offline.
const fs = require('fs');
const path = require('path');
const config = require('../../core/config');
const { getSetting } = require('../../core/db');

const ARTICLE = {
  atari2600: 'Atari_2600', atari5200: 'Atari_5200', coleco: 'ColecoVision', nes: 'Nintendo_Entertainment_System', fds: 'Family_Computer_Disk_System',
  segaMS: 'Master_System', atari7800: 'Atari_7800', pce: 'TurboGrafx-16', segaMD: 'Sega_Genesis', gb: 'Game_Boy', lynx: 'Atari_Lynx', segaGG: 'Game_Gear',
  snes: 'Super_Nintendo_Entertainment_System', segaCD: 'Sega_CD', '3do': '3DO_Interactive_Multiplayer', jaguar: 'Atari_Jaguar', sega32x: '32X',
  segaSaturn: 'Sega_Saturn', psx: 'PlayStation_(console)', pcfx: 'PC-FX', vb: 'Virtual_Boy', n64: 'Nintendo_64', gbc: 'Game_Boy_Color', ngp: 'Neo_Geo_Pocket',
  dc: 'Dreamcast', ws: 'WonderSwan', ps2: 'PlayStation_2', xbox: 'Xbox_(console)', gba: 'Game_Boy_Advance', gc: 'GameCube', nds: 'Nintendo_DS',
  psp: 'PlayStation_Portable', x360: 'Xbox_360', wii: 'Wii', ps3: 'PlayStation_3', ps4: 'PlayStation_4', arcade: 'Neo_Geo_(system)', mame: 'Arcade_cabinet',
  c64: 'Commodore_64', amiga: 'Amiga_500', dos: 'IBM_Personal_Computer'
};
const dir = () => { const d = path.join(config.dirs.artwork, '_systems'); fs.mkdirSync(d, { recursive: true }); return d; };
const pending = new Map();
const UA = 'JD-Home-Media-Center/0.3 (https://github.com/valusoft2026; open-source home media center)';
let sharp = null; try { sharp = require('sharp'); } catch {}
// No photo (offline, or none on Wikipedia): fan out three of that system's box covers instead
async function collage(id) {
  const out = path.join(dir(), `${id}.collage2.png`);
  const { db } = require('../../core/db');
  const rows = db.prepare("SELECT COALESCE(art_box, art) a FROM games WHERE system = ? AND dup_of IS NULL AND COALESCE(art_box, art) IS NOT NULL AND COALESCE(art_box, art) NOT LIKE '%.svg' ORDER BY (players >= 2) DESC, year LIMIT 3").all(id).map((r) => r.a).filter((a) => fs.existsSync(a));
  if (!rows.length || !sharp) return null;
  try { if (fs.existsSync(out) && Date.now() - fs.statSync(out).mtimeMs < 864e5) return out; } catch {}
  const W = 900, H = 600, ch = 470, cw = 340;
  const layers = [];
  const pos = rows.length === 1 ? [[0, 0]] : rows.length === 2 ? [[-120, -6], [120, 6]] : [[-230, -8], [230, 8], [0, 0]];
  for (let i = 0; i < rows.length; i++) {
    const [dx, rot] = pos[i];
    const card = await sharp(rows[i]).resize(cw, ch, { fit: 'cover' }).png().toBuffer();
    const framed = await sharp(card).extend({ top: 6, bottom: 6, left: 6, right: 6, background: { r: 255, g: 255, b: 255, alpha: 0.9 } }).png().toBuffer();       // sharp turns the picture before it adds the frame, so they're separate steps
    const img = await sharp(framed).rotate(rot, { background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
    const m = await sharp(img).metadata();
    layers.push({ input: img, left: Math.round(W / 2 + dx - m.width / 2), top: Math.round(H / 2 - m.height / 2) });
  }
  await sharp({ create: { width: W, height: H, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite(layers).png().toFile(out);
  return out;
}
async function get(id) {
  const f = path.join(dir(), `${id}.png`), miss = path.join(dir(), `${id}.miss2`);
  if (fs.existsSync(f)) return f;
  if (!ARTICLE[id] || !getSetting('allowInternet', config.allowInternetDefault)) return collage(id);
  if (fs.existsSync(miss) && Date.now() - fs.statSync(miss).mtimeMs < 864e5) return collage(id);
  if (pending.has(id)) return pending.get(id);
  const p = (async () => {
    try {
      const s = await (await fetch(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(ARTICLE[id])}`, { headers: { 'user-agent': UA, accept: 'application/json' }, signal: AbortSignal.timeout(15000) })).json();
      // Wikimedia only serves its own standard sizes, so take the original and shrink it here
      const urls = [s.originalimage?.source, s.thumbnail?.source].filter(Boolean);
      if (!urls.length) throw new Error('no image');
      let buf = null;
      for (const url of urls) {
        const r = await fetch(url, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(30000) });
        if (r.ok) { buf = Buffer.from(await r.arrayBuffer()); break; }
      }
      if (!buf) throw new Error('download failed');
      await sharp(buf).resize(900, 600, { fit: 'inside', withoutEnlargement: true }).png().toFile(f);
      return f;
    } catch (e) { console.warn('[console photo]', id, e.message); fs.writeFileSync(miss, ''); return collage(id); } finally { pending.delete(id); }
  })();
  pending.set(id, p);
  return p;
}
const has = (id) => fs.existsSync(path.join(dir(), `${id}.png`));
module.exports = { get, has };
