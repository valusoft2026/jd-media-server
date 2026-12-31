// Works out which system a file belongs to, and a clean title from its name.
const fs = require('fs');
const path = require('path');
const { EXT_MAP, HINT_MAP, AMBIGUOUS, BY_ID } = require('./systems');

const DISC_EXT = new Set(['iso', 'bin', 'cue', 'chd', 'img', 'pbp', 'cso', 'gdi', 'cdi', 'ccd', 'm3u']);

function readAt(fd, pos, len) {
  const b = Buffer.alloc(len);
  const n = fs.readSync(fd, b, 0, len, pos);
  return b.subarray(0, n);
}

// ---- zip: list file names from the central directory (no extraction) ----
function listZip(file, withCrc) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const size = fs.fstatSync(fd).size;
    const tail = readAt(fd, Math.max(0, size - 66000), Math.min(size, 66000));
    const eocd = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
    if (eocd < 0) return [];
    const count = tail.readUInt16LE(eocd + 10);
    const cdSize = tail.readUInt32LE(eocd + 12);
    const cdOff = tail.readUInt32LE(eocd + 16);
    if (cdOff === 0xffffffff || cdSize > 50e6) return [];
    const cd = readAt(fd, cdOff, cdSize);
    const names = [];
    let p = 0;
    for (let i = 0; i < count && p + 46 <= cd.length; i++) {
      if (cd.readUInt32LE(p) !== 0x02014b50) break;
      const nl = cd.readUInt16LE(p + 28), xl = cd.readUInt16LE(p + 30), cl = cd.readUInt16LE(p + 32);
      const name = cd.toString('utf8', p + 46, p + 46 + nl);
      names.push(withCrc ? { name, crc: cd.readUInt32LE(p + 16), size: cd.readUInt32LE(p + 24) } : name);
      p += 46 + nl + xl + cl;
    }
    return names;
  } catch { return []; } finally { if (fd !== undefined) fs.closeSync(fd); }
}

// ---- disc headers ----
function sniffDisc(file) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const size = fs.fstatSync(fd).size;
    const head = readAt(fd, 0, 0x40);
    const at = (buf, off, str) => buf.toString('latin1', off, off + str.length) === str;
    if (head.length >= 0x20) {
      if (head.readUInt32BE(0x1c) === 0xc2339f3d) return 'gc';
      if (head.readUInt32BE(0x18) === 0x5d1c9ea3) return 'wii';
    }
    for (const off of [0, 0x10]) {
      if (at(head, off, 'SEGA SEGASATURN')) return 'segaSaturn';
      if (at(head, off, 'SEGADISCSYSTEM')) return 'segaCD';
      if (at(head, off, 'SEGA SEGAKATANA')) return 'dc';
      if (head[off] === 0x01 && at(head, off + 1, 'ZZZZZ')) return '3do';
    }
    // ISO9660 volume descriptor: 2048-byte sectors (0x8000) or raw 2352 (0x9300)
    for (const base of [0x8000, 0x9310, 0x9318]) {
      const pvd = readAt(fd, base, 0x30);
      const s = pvd.toString('latin1');
      if (!s.includes('CD001')) continue;
      if (s.includes('PSP GAME')) return 'psp';
      if (s.includes('PLAYSTATION')) {
        const early = readAt(fd, 0, Math.min(size, 6 * 1024 * 1024)).toString('latin1');
        if (/BOOT2\s*=/.test(early)) return 'ps2';
        if (/BOOT\s*=\s*cdrom:/i.test(early)) return 'psx';
        return size > 750e6 ? 'ps2' : 'psx';
      }
    }
    return null;
  } catch { return null; } finally { if (fd !== undefined) fs.closeSync(fd); }
}

// Cartridge .bin: Genesis has "SEGA" at 0x100; tiny bins are Atari 2600.
function sniffCartBin(file, size) {
  if (size > 8 * 1024 * 1024) return null;
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const b = readAt(fd, 0x100, 16).toString('latin1');
    if (b.startsWith('SEGA')) return b.includes('32X') ? 'sega32x' : 'segaMD';
    if (size <= 32 * 1024) return 'atari2600';
    return null;
  } catch { return null; } finally { if (fd !== undefined) fs.closeSync(fd); }
}

// Folder hint: nearest folder name (walking up) that names a system.
function hintFromPath(rel, folderRules) {
  const parts = rel.split(/[\\/]/).slice(0, -1);
  for (let i = parts.length; i > 0; i--) {
    const sub = parts.slice(0, i).join('/');
    if (folderRules && folderRules[sub]) return folderRules[sub];
    const k = parts[i - 1].toLowerCase().replace(/[_]+/g, ' ').trim();
    if (HINT_MAP[k]) return HINT_MAP[k];
    const compact = k.replace(/[\s\-.]+/g, '');
    if (HINT_MAP[compact]) return HINT_MAP[compact];
  }
  return null;
}

/**
 * @returns {string|null} system id
 */
function detectSystem(absPath, relPath, size, folderRules) {
  const ext = path.extname(absPath).slice(1).toLowerCase();
  // GameCube and Wii share their packed formats: the disc itself says which one it is
  if (['rvz', 'gcz', 'wia', 'ciso', 'gcm', 'wbfs'].includes(ext)) { const d = require('./gameid').gc(absPath); if (d) return d.wii ? 'wii' : 'gc'; }
  const hint = hintFromPath(relPath, folderRules);
  // A folder hint wins when the file type fits that system.
  if (hint) {
    const s = BY_ID[hint];
    if (s.ext.includes(ext)) return hint;
    if (AMBIGUOUS.has(ext) || DISC_EXT.has(ext)) {
      if (ext === 'zip' && !s.zipOnly) {
        const inner = innerZipSystem(absPath);
        if (inner && BY_ID[inner].ejs && BY_ID[inner].ejs === s.ejs) return hint;
        return inner || hint;
      }
      return hint;
    }
  }
  if (EXT_MAP[ext]) return EXT_MAP[ext];
  if (ext === 'zip') return innerZipSystem(absPath);
  if (ext === 'chd') return sniffChd(absPath);
  if (ext === 'iso' || ext === 'img' || ext === 'bin') {
    const d = sniffDisc(absPath);
    if (d) return d;
    if (ext === 'bin') return sniffCartBin(absPath, size);
    return null;
  }
  return null;
}

// CHD (compressed disc): its metadata says what kind of disc it is. A DVD image is a PS2 game; a GD-ROM is Dreamcast.
// CD images (PS1, Saturn, Sega CD…) can't be told apart without unpacking, so those still need a folder named for the system.
function sniffChd(file) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const h = readAt(fd, 0, 124);
    if (h.toString('latin1', 0, 8) !== 'MComprHD') return null;
    const version = h.readUInt32BE(12);
    let off = version >= 5 ? Number(h.readBigUInt64BE(48)) : version >= 3 ? Number(h.readBigUInt64BE(36)) : 0;
    for (let i = 0; off && i < 64; i++) {
      const m = readAt(fd, off, 16);
      if (m.length < 16) break;
      const tag = m.toString('latin1', 0, 4);
      if (tag === 'DVD ') return 'ps2';
      if (tag === 'CHGD') return 'dc';
      off = Number(m.readBigUInt64BE(8));
    }
    return null;
  } catch { return null; } finally { if (fd !== undefined) try { fs.closeSync(fd); } catch {} }
}

function innerZipSystem(file) {
  for (const n of listZip(file)) {
    const e = path.extname(n).slice(1).toLowerCase();
    if (EXT_MAP[e]) return EXT_MAP[e];
  }
  return null;
}

// ---- titles: "Legend of Zelda, The (USA) (Rev 1) [!].nes" -> "The Legend of Zelda" ----
const REGIONS = ['USA', 'Europe', 'Japan', 'World', 'Australia', 'Korea', 'Brazil', 'Germany', 'France', 'Spain', 'Italy', 'Asia', 'Canada', 'China', 'Netherlands', 'Sweden'];
function parseTitle(fileName) {
  const base = fileName.replace(/\.[^.]+$/, '');
  const groups = [...base.matchAll(/[([]([^)\]]*)[)\]]/g)].map((m) => m[1]);
  let title = base.replace(/\s*[([][^)\]]*[)\]]/g, '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  const m = title.match(/^(.*), (The|A|An)(\b.*)?$/i);
  if (m) title = `${m[2]} ${m[1]}${m[3] || ''}`;
  let region = null;
  const tags = [];
  let disc = null;
  for (const g of groups) {
    const d = g.match(/^(Disc|Disk|CD)\s*(\d+)/i);
    if (d) { disc = Number(d[2]); continue; }
    const r = g.split(/,\s*/).find((x) => REGIONS.includes(x));
    if (r && !region) { region = g; continue; }
    if (g && g !== '!') tags.push(g);
  }
  if (!title) title = base;
  const sort = title.toLowerCase().replace(/^(the|a|an)\s+/, '').replace(/[^a-z0-9 ]/g, '');
  return { title, sort, region, tags, disc };
}

module.exports = { detectSystem, parseTitle, listZip, sniffDisc, DISC_EXT };
