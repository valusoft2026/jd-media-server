// Streams cue/bin, m3u and multi-disc games as one uncompressed zip so the emulator
// gets every track in a single download. CRCs are worked out once and cached.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { db } = require('../../core/db');

async function crcOf(file) {
  let c = 0;
  for await (const chunk of fs.createReadStream(file, { highWaterMark: 4 << 20 })) c = zlib.crc32(chunk, c);
  return c >>> 0;
}

// Returns [{name, file, size}] plus optional generated text entries
function entriesFor(game) {
  const parts = game.parts ? JSON.parse(game.parts) : {};
  const out = [];
  const add = (file) => {
    if (!file || out.some((e) => e.file === file)) return;
    out.push({ name: path.basename(file), file });
  };
  if (game.kind === 'multi') {
    const m3u = parts.discs.map((d) => path.basename(d.file)).join('\n') + '\n';
    out.push({ name: game.title.replace(/[^\w\- ]+/g, '') + '.m3u', text: Buffer.from(m3u) });
    for (const d of parts.discs) { add(d.file); (d.parts || []).forEach(add); }
  } else {
    add(game.path);
    (parts.files || []).forEach(add);
  }
  for (const e of out) if (e.file) e.size = fs.statSync(e.file).size;
  return out;
}

async function prepare(game) {
  const entries = entriesFor(game);
  const cache = game.crc ? JSON.parse(game.crc) : {};
  let changed = false;
  for (const e of entries) {
    if (e.text) { e.size = e.text.length; e.crc = zlib.crc32(e.text) >>> 0; continue; }
    const key = `${e.file}|${e.size}`;
    if (cache[key] === undefined) { cache[key] = await crcOf(e.file); changed = true; }
    e.crc = cache[key];
  }
  if (changed) db.prepare('UPDATE games SET crc = ? WHERE id = ?').run(JSON.stringify(cache), game.id);
  return entries;
}

function localHeader(e) {
  const name = Buffer.from(e.name, 'utf8');
  const h = Buffer.alloc(30);
  h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x0800, 6); h.writeUInt16LE(0, 8);
  h.writeUInt32LE(0, 10); h.writeUInt32LE(e.crc, 14); h.writeUInt32LE(e.size, 18); h.writeUInt32LE(e.size, 22);
  h.writeUInt16LE(name.length, 26); h.writeUInt16LE(0, 28);
  return Buffer.concat([h, name]);
}
function centralHeader(e) {
  const name = Buffer.from(e.name, 'utf8');
  const h = Buffer.alloc(46);
  h.writeUInt32LE(0x02014b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(20, 6); h.writeUInt16LE(0x0800, 8); h.writeUInt16LE(0, 10);
  h.writeUInt32LE(0, 12); h.writeUInt32LE(e.crc, 16); h.writeUInt32LE(e.size, 20); h.writeUInt32LE(e.size, 24);
  h.writeUInt16LE(name.length, 28); h.writeUInt32LE(e.offset, 42);
  return Buffer.concat([h, name]);
}

async function send(game, res) {
  const entries = await prepare(game);
  let offset = 0;
  for (const e of entries) { e.offset = offset; e.header = localHeader(e); offset += e.header.length + e.size; }
  const central = Buffer.concat(entries.map(centralHeader));
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(central.length, 12); end.writeUInt32LE(offset, 16);
  const total = offset + central.length + end.length;
  if (total > 0xffffffff) throw new Error('Game too large to bundle (over 4 GB) — convert it to CHD');
  res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Length': total, 'Cache-Control': 'private, max-age=3600' });
  for (const e of entries) {
    if (!res.write(e.header)) await new Promise((r) => res.once('drain', r));
    if (e.text) { res.write(e.text); continue; }
    for await (const chunk of fs.createReadStream(e.file, { highWaterMark: 1 << 20 })) {
      if (!res.write(chunk)) await new Promise((r) => res.once('drain', r));
    }
  }
  res.write(central);
  res.end(end);
}

const needsBundle = (game) => game.kind === 'cue' || game.kind === 'm3u' || game.kind === 'multi';

module.exports = { send, needsBundle };
