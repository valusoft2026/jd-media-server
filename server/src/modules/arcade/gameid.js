// What a disc game calls itself: the serial / title id printed inside the image. Cheat lists for the streamed
// consoles are kept by that id (and, on PS2, by the fingerprint of the game's program), not by file name.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const open = (f, fn) => { let fd; try { fd = fs.openSync(f, 'r'); return fn(fd); } catch { return null; } finally { if (fd !== undefined) fs.closeSync(fd); } };
const read = (fd, pos, len) => { const b = Buffer.alloc(len), n = fs.readSync(fd, b, 0, len, pos); return n === len ? b : b.subarray(0, n); };

// ---- CD/DVD images (ISO 9660), plain 2048-byte sectors or raw 2352-byte ones ----
function iso(fd) {
  for (const [size, off] of [[2048, 0], [2352, 24], [2352, 16]]) {
    const pvd = read(fd, 16 * size + off, 2048);
    if (pvd.toString('latin1', 1, 6) !== 'CD001') continue;
    const data = (lba, len) => {
      if (size === 2048) return read(fd, lba * 2048, len);
      const out = []; for (let i = 0; i * 2048 < len; i++) out.push(read(fd, (lba + i) * size + off, 2048));
      return Buffer.concat(out).subarray(0, len);
    };
    const dir = (lba, len) => {
      const b = data(lba, Math.min(len, 4 << 20)), l = [];
      for (let p = 0; p < b.length;) {
        const n = b[p];
        if (!n) { p = (Math.floor(p / 2048) + 1) * 2048; continue; }
        if (p + n > b.length || n < 34) break;
        l.push({ name: b.toString('latin1', p + 33, p + 33 + b[p + 32]).replace(/;\d+$/, '').toUpperCase(), lba: b.readUInt32LE(p + 2), size: b.readUInt32LE(p + 10), dir: !!(b[p + 25] & 2) });
        p += n;
      }
      return l;
    };
    const root = { lba: pvd.readUInt32LE(156 + 2), size: pvd.readUInt32LE(156 + 10), dir: true };
    return { file(name, max = 64 << 20) {
      let at = root;
      for (const part of name.toUpperCase().split(/[\\/]/).filter(Boolean)) { if (!at.dir) return null; at = dir(at.lba, at.size).find((x) => x.name.replace(/\.$/, '') === part); if (!at) return null; }
      return at.size > max ? null : data(at.lba, at.size);
    } };
  }
  return null;
}
/** A .cue names the image that holds the data */
const imageOf = (f) => { if (!/\.cue$/i.test(f)) return f; try { const m = /FILE\s+"?(.+?)"?\s+BINARY/i.exec(fs.readFileSync(f, 'utf8')); return m ? path.join(path.dirname(f), path.basename(m[1])) : f; } catch { return f; } };

/** PS2: serial (SLUS-20946) and the program's fingerprint, worked out the way PCSX2 does */
function ps2(file) {
  return open(imageOf(file), (fd) => {
    const d = iso(fd), cnf = d && d.file('SYSTEM.CNF', 65536);
    const m = cnf && /BOOT2\s*=\s*cdrom0?:\\*([^;\s]+)/i.exec(cnf.toString('latin1'));
    const elf = m && d.file(m[1]);
    if (!elf) return null;
    let crc = 0; for (let i = 0; i + 4 <= elf.length; i += 4) crc ^= elf.readInt32LE(i);
    const s = /([A-Z]{4})[_-](\d{3})\.?(\d{2})/i.exec(path.basename(m[1].replace(/\\/g, '/')));
    return { serial: s ? `${s[1].toUpperCase()}-${s[2]}${s[3]}` : '', crc: (crc >>> 0).toString(16).toUpperCase().padStart(8, '0') };
  });
}

/** GameCube / Wii: the 6-letter disc id, in plain images and in the compressed ones Dolphin makes */
function dolphin(file) {
  return open(file, (fd) => {
    const h = read(fd, 0, 0x100), sig = h.toString('latin1', 0, 4);
    let d = h;
    if (sig === 'RVZ\x01' || sig === 'WIA\x01') d = h.subarray(0x58);
    else if (sig === 'WBFS') d = read(fd, 2 ** h[8], 64);
    else if (sig === 'CISO') d = read(fd, 0x8000, 64);
    else if (h.readUInt32LE(0) === 0xB10BC001) {
      const blocks = h.readUInt32LE(28), p = h.readBigUInt64LE(32), base = 32 + blocks * 12, plain = !!(p >> 63n);
      const b = read(fd, base + Number(p & 0x7fffffffffffffffn), Math.min(h.readUInt32LE(24), 1 << 20));
      d = plain ? b : zlib.inflateSync(b, { finishFlush: zlib.constants.Z_SYNC_FLUSH });
    }
    const id = d.toString('latin1', 0, 6);
    return /^[A-Z0-9]{6}$/.test(id) ? { id, wii: d.length >= 0x20 && d.readUInt32BE(0x18) === 0x5d1c9ea3 } : null;
  });
}

/** PS3: TITLE_ID from PARAM.SFO, in a game folder or a disc image */
function sfo(b) {
  if (!b || b.toString('latin1', 0, 4) !== '\0PSF') return null;
  const keys = b.readUInt32LE(8), vals = b.readUInt32LE(12), n = b.readUInt32LE(16);
  for (let i = 0; i < n; i++) {
    const e = 20 + i * 16, k = keys + b.readUInt16LE(e), name = b.toString('latin1', k, b.indexOf(0, k));
    if (name === 'TITLE_ID') return b.toString('latin1', vals + b.readUInt32LE(e + 12), vals + b.readUInt32LE(e + 12) + 9);
  }
  return null;
}
function ps3(file) {
  try {
    if (/EBOOT\.BIN$/i.test(file)) file = path.dirname(path.dirname(file));
    if (fs.statSync(file).isDirectory()) {
      for (const p of ['PS3_GAME/PARAM.SFO', 'PARAM.SFO']) { const f = path.join(file, p); if (fs.existsSync(f)) { const id = sfo(fs.readFileSync(f)); if (id) return { serial: id }; } }
      return null;
    }
  } catch { return null; }
  const id = open(file, (fd) => { const d = iso(fd); return d && sfo(d.file('PS3_GAME/PARAM.SFO', 1 << 20)); });
  return id ? { serial: id } : null;
}

/** Xbox 360: title id from the program (.xex), a disc image, or a downloaded title (LIVE / PIRS / CON) */
function xex(b) {
  if (b.toString('latin1', 0, 4) !== 'XEX2') return null;
  const n = Math.min(b.readUInt32BE(0x14), 200);
  for (let i = 0; i < n; i++) { const p = 0x18 + i * 8; if (p + 8 > b.length) break; if (b.readUInt32BE(p) === 0x00040006) { const o = b.readUInt32BE(p + 4); if (o + 16 <= b.length) return b.readUInt32BE(o + 12); } }
  return null;
}
function x360(file) {
  const id = open(file, (fd) => {
    const h = read(fd, 0, 0x4000), sig = h.toString('latin1', 0, 4);
    if (sig === 'XEX2') return xex(h);
    if (sig === 'LIVE' || sig === 'PIRS' || sig === 'CON ') return h.readUInt32BE(0x360);
    for (const base of [0, 0xFD90000, 0x2080000, 0x18300000]) {
      const v = read(fd, base + 32 * 2048, 2048);
      if (v.toString('latin1', 0, 20) !== 'MICROSOFT*XBOX*MEDIA') continue;
      const dir = read(fd, base + v.readUInt32LE(20) * 2048, Math.min(v.readUInt32LE(24), 1 << 20));
      const todo = [0], seen = new Set();                              // the folder is stored as a little tree
      while (todo.length) {
        const p = todo.pop(); if (seen.has(p) || p + 14 > dir.length) continue; seen.add(p);
        const l = dir.readUInt16LE(p), r = dir.readUInt16LE(p + 2), nl = dir[p + 13];
        if (l === 0xffff) continue;
        if (dir.toString('latin1', p + 14, p + 14 + nl).toLowerCase() === 'default.xex') return xex(read(fd, base + dir.readUInt32LE(p + 4) * 2048, 0x8000));
        if (l) todo.push(l * 4); if (r) todo.push(r * 4);
      }
    }
    return null;
  });
  return id ? { id: id.toString(16).toUpperCase().padStart(8, '0') } : null;
}
module.exports = { ps2, gc: dolphin, wii: dolphin, ps3, x360 };
