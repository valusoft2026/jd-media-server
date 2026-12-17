// Pi images and RetroPie/Batocera folders usually carry the owner's BIOS files (RetroPie/BIOS,
// userdata/bios, recalbox/share/bios). Copy any JD needs into _JD/bios so those systems just work.
const fs = require('fs');
const path = require('path');
const config = require('../../core/config');
const { SYSTEMS } = require('./systems');

function findBiosDirs(root, depth = 0, out = []) {
  if (depth > 6 || out.length > 5) return out;
  let ents; try { ents = fs.readdirSync(root, { withFileTypes: true }); } catch { return out; }
  for (const e of ents) {
    if (!e.isDirectory() || /^(proc|sys|dev|usr|lib|bin|sbin|etc|var|tmp|run|snap)$/.test(e.name)) continue;
    const p = path.join(root, e.name);
    if (/^bios$/i.test(e.name)) out.push(p); else findBiosDirs(p, depth + 1, out);
  }
  return out;
}
// A PS2 BIOS has no fixed name: recognise it by size (4 MB) and the version record inside it
function isPs2Bios(p, size) {
  if (size !== 4194304) return false;
  try { return !!require('../streamer').ps2BiosInfo(fs.readFileSync(p)); } catch { return false; }
}
// Sony's PS3 system software: any *.PUP update file (header "SCEUF")
function isPs3Pup(p) {
  try { const fd = fs.openSync(p, 'r'), b = Buffer.alloc(5); fs.readSync(fd, b, 0, 5, 0); fs.closeSync(fd); return b.toString('latin1') === 'SCEUF'; } catch { return false; }
}
// direct: also look through the chosen folder itself (and a few levels down), not only in folders named "bios"
function importFrom(root, { direct = false } = {}) {
  const want = new Map();
  for (const s of SYSTEMS) for (const b of s.bios || []) want.set(b.file.toLowerCase(), b.file);
  const dest = config.dirs.bios;
  fs.mkdirSync(dest, { recursive: true });
  const got = [], skipped = [];
  let looked = 0;
  const dirs = findBiosDirs(root);
  if (direct) dirs.unshift(root);
  const seen = new Set();
  for (const dir of dirs) {
    const walk = (d, lvl) => {
      if (seen.has(d) || looked > 20000) return; seen.add(d);
      let ents; try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
      for (const e of ents) {
        const p = path.join(d, e.name);
        if (e.isDirectory() && !e.name.startsWith('.') && e.name !== '_JD' && lvl < (direct ? 4 : 2)) { walk(p, lvl + 1); continue; }
        if (!e.isFile()) continue;
        looked++;
        let name = want.get(e.name.toLowerCase());
        if (!name && /\.(bin|rom0)$/i.test(e.name)) { let st; try { st = fs.statSync(p); } catch { continue; } if (isPs2Bios(p, st.size)) name = e.name.replace(/\.rom0$/i, '.bin'); }
        if (!name && /\.pup$/i.test(e.name) && isPs3Pup(p)) name = 'PS3UPDAT.PUP';
        if (!name) continue;
        const to = path.join(dest, name);
        if (fs.existsSync(to)) { skipped.push(name); continue; }
        try { fs.copyFileSync(p, to); got.push(name); } catch {}
      }
    };
    walk(dir, 0);
  }
  if (got.length) console.log(`[bios] imported ${got.join(', ')} from ${root}`);
  return Object.assign(got, { skipped: [...new Set(skipped)], looked });
}
module.exports = { importFrom };
