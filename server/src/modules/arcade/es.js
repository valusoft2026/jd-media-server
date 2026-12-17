// Use what's already inside Raspberry Pi images and EmulationStation setups (RetroPie, Batocera,
// Recalbox, ArkOS…): gamelist.xml names, descriptions, years, genres, players and the box art /
// screenshots their scrapers downloaded. Works offline; the internet only fills the gaps.
const fs = require('fs');
const path = require('path');

const cache = new Map(); // gamelist path -> Map(rom basename lower -> entry)
const un = (s) => String(s || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&').trim();
function parse(file) {
  let st; try { st = fs.statSync(file); } catch { return null; }
  const c = cache.get(file);
  if (c && c.mtime === st.mtimeMs) return c.map;
  const xml = fs.readFileSync(file, 'utf8');
  const map = new Map();
  for (const m of xml.matchAll(/<game\b[^>]*>([\s\S]*?)<\/game>/g)) {
    const tag = (t) => un((m[1].match(new RegExp(`<${t}>([\\s\\S]*?)</${t}>`)) || [])[1]);
    const p = tag('path');
    if (!p) continue;
    const players = tag('players').match(/(\d+)\s*$/);
    map.set(path.basename(p).toLowerCase(), {
      name: tag('name'), desc: tag('desc'), year: Number(tag('releasedate').slice(0, 4)) || null,
      developer: tag('developer') || null, publisher: tag('publisher') || null, genre: tag('genre') || null,
      players: players ? Number(players[1]) : null,
      image: tag('image'), thumbnail: tag('thumbnail'), marquee: tag('marquee'),
      // Batocera / Skraper extras
      boxback: tag('boxback'), fanart: tag('fanart'), cartridge: tag('cartridge'), wheel: tag('wheel'), titleshot: tag('titleshot'), boxart: tag('boxart'),
      base: path.dirname(file)
    });
  }
  cache.set(file, { mtime: st.mtimeMs, map });
  return map;
}
// gamelist.xml next to the ROMs (Batocera, Recalbox, Skyscraper), or in ~/.emulationstation/gamelists/<system>/ (RetroPie)
function gamelistsFor(romReal) {
  const out = [];
  const sysDir = path.dirname(romReal);
  for (const d of [sysDir, path.dirname(sysDir)]) out.push(path.join(d, 'gamelist.xml'));
  const sysName = path.basename(sysDir);
  let d = sysDir;
  for (let i = 0; i < 6; i++) {
    d = path.dirname(d);
    out.push(path.join(d, '.emulationstation', 'gamelists', sysName, 'gamelist.xml'));
    out.push(path.join(d, 'configs', 'all', 'emulationstation', 'gamelists', sysName, 'gamelist.xml'));
    if (d === path.dirname(d)) break;
  }
  return out;
}
const resolveMedia = (base, p) => {
  if (!p) return null;
  const f = p.startsWith('~') ? null : path.isAbsolute(p) ? p : path.resolve(base, p);
  if (f && fs.existsSync(f)) return f;
  // absolute paths from inside the Pi (/home/pi/...) — look under the mounted image instead
  const m = p.match(/\/(?:home\/pi|userdata|recalbox\/share)\/(.*)$/);
  if (m) { let d = base; for (let i = 0; i < 8; i++) { const c = path.join(d, m[1]); if (fs.existsSync(c)) return c; const up = path.dirname(d); if (up === d) break; d = up; } }
  return null;
};
function info(g) {
  let real; try { real = fs.realpathSync(g.path); } catch { return null; }
  for (const gl of gamelistsFor(real)) {
    const map = parse(gl);
    const e = map && map.get(path.basename(real).toLowerCase());
    if (e) { const out = { ...e }; for (const k of ['image', 'thumbnail', 'marquee', 'boxback', 'fanart', 'cartridge', 'wheel', 'titleshot', 'boxart']) out[k] = resolveMedia(e.base, e[k]); return out; }
  }
  return null;
}
module.exports = { info };
