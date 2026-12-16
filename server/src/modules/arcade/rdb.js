// Reader for libretro-database .rdb files (header + MessagePack records).
// Gives name, year, developer, publisher, genre, players ("users"), serial, crc per game.
const fs = require('fs');

function readRdb(file) {
  const buf = fs.readFileSync(file);
  if (buf.toString('latin1', 0, 7) !== 'RARCHDB') throw new Error('Not an RDB file');
  let p = 0x10;
  const rd = () => {
    const t = buf[p++];
    if (t <= 0x7f) return t;
    if (t >= 0xe0) return t - 0x100;
    if ((t & 0xf0) === 0x80) return map(t & 0x0f);
    if ((t & 0xf0) === 0x90) return arr(t & 0x0f);
    if ((t & 0xe0) === 0xa0) return str(t & 0x1f);
    switch (t) {
      case 0xc0: return null;
      case 0xc2: return false;
      case 0xc3: return true;
      case 0xc4: { const n = buf[p]; p += 1; return bin(n); }
      case 0xc5: { const n = buf.readUInt16BE(p); p += 2; return bin(n); }
      case 0xc6: { const n = buf.readUInt32BE(p); p += 4; return bin(n); }
      case 0xcc: return buf[p++];
      case 0xcd: { const v = buf.readUInt16BE(p); p += 2; return v; }
      case 0xce: { const v = buf.readUInt32BE(p); p += 4; return v; }
      case 0xcf: { const v = Number(buf.readBigUInt64BE(p)); p += 8; return v; }
      case 0xd0: { const v = buf.readInt8(p); p += 1; return v; }
      case 0xd1: { const v = buf.readInt16BE(p); p += 2; return v; }
      case 0xd2: { const v = buf.readInt32BE(p); p += 4; return v; }
      case 0xd3: { const v = Number(buf.readBigInt64BE(p)); p += 8; return v; }
      case 0xd9: { const n = buf[p]; p += 1; return str(n); }
      case 0xda: { const n = buf.readUInt16BE(p); p += 2; return str(n); }
      case 0xdb: { const n = buf.readUInt32BE(p); p += 4; return str(n); }
      case 0xdc: { const n = buf.readUInt16BE(p); p += 2; return arr(n); }
      case 0xdd: { const n = buf.readUInt32BE(p); p += 4; return arr(n); }
      case 0xde: { const n = buf.readUInt16BE(p); p += 2; return map(n); }
      case 0xdf: { const n = buf.readUInt32BE(p); p += 4; return map(n); }
      default: throw new Error('rdb: unsupported type 0x' + t.toString(16) + ' at ' + (p - 1));
    }
  };
  const str = (n) => { const s = buf.toString('utf8', p, p + n); p += n; return s; };
  const bin = (n) => { const b = buf.subarray(p, p + n); p += n; return b; };
  const arr = (n) => { const a = []; for (let i = 0; i < n; i++) a.push(rd()); return a; };
  const map = (n) => { const o = {}; for (let i = 0; i < n; i++) { const k = rd(); o[k] = rd(); } return o; };
  const out = [];
  while (p < buf.length) {
    if (buf[p] === 0xc0) break;
    const rec = rd();
    if (rec && typeof rec === 'object') out.push(rec);
  }
  return out;
}

module.exports = { readRdb };
