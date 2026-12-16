// The same game found more than once (two Pi images, a copy plus the original, two drives)
// shows once. The other copies stay as backups: if the drive with the main copy is offline,
// the next scan makes a copy that is online the main one.
const fs = require('fs');
const crypto = require('crypto');
const { db, tx } = require('../../core/db');

async function fileFp(g) {
  if (g.rom_crc) return `crc:${g.system}:${g.rom_crc}`;
  if (g.kind !== 'file') return `multi:${g.system}:${g.title.toLowerCase()}:${g.size}`;
  const fd = await fs.promises.open(g.path, 'r');
  try {
    const st = await fd.stat();
    const h = crypto.createHash('sha1');
    const head = Buffer.alloc(Math.min(st.size, 1 << 20));
    await fd.read(head, 0, head.length, 0); h.update(head);
    if (st.size > head.length + 65536) { const tail = Buffer.alloc(65536); await fd.read(tail, 0, 65536, st.size - 65536); h.update(tail); }
    return `file:${g.system}:${st.size}:${h.digest('hex').slice(0, 20)}`;
  } finally { await fd.close(); }
}
let running = false;
async function run() {
  if (running) return;
  running = true;
  try {
    const rows = db.prepare("SELECT id, system, path, kind, title, size, rom_crc FROM games WHERE fp IS NULL OR (rom_crc IS NOT NULL AND fp NOT LIKE 'crc:%')").all();
    for (const g of rows) { try { db.prepare('UPDATE games SET fp = ? WHERE id = ?').run(await fileFp(g), g.id); } catch {} }
    tx(() => {
      db.exec('UPDATE games SET dup_of = NULL WHERE dup_of IS NOT NULL');
      const groups = db.prepare('SELECT fp FROM games WHERE fp IS NOT NULL GROUP BY fp HAVING COUNT(*) > 1').all();
      const members = db.prepare('SELECT id, path FROM games WHERE fp = ? ORDER BY id');
      const upd = db.prepare('UPDATE games SET dup_of = ? WHERE id = ?');
      for (const { fp } of groups) {
        const m = members.all(fp);
        const online = (x) => { try { fs.accessSync(x.path); return true; } catch { return false; } };
        // main copy: online first, then real files over links into other drives / images
        m.sort((a, b) => (online(b) - online(a)) || (/\(link\)/.test(a.path) - /\(link\)/.test(b.path)) || a.id - b.id);
        for (const x of m.slice(1)) upd.run(m[0].id, x.id);
      }
      // One version of each game: region copies (USA / Europe / Japan) and arcade clone sets
      // (3countb / 3countba) show once, as the best version. The others stay playable from the game page.
      if (require('../../core/db').getSetting('oneVersion', true)) {
        const rows = db.prepare("SELECT id, system, title, region, canon, file_name, path FROM games WHERE dup_of IS NULL").all();
        const groups = new Map();
        for (const r of rows) { const k = r.system + '|' + r.title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); }
        const online = (x) => { try { fs.accessSync(x.path); return 1; } catch { return 0; } };
        const score = (r) => {
          const t = `${r.region || ''} ${r.canon || ''} ${r.file_name}`;
          return online(r) * 100 + (/\bUSA\b|\(US\)|\(U\)/i.test(t) ? 30 : /World/i.test(t) ? 25 : /Europe|\(E\)/i.test(t) ? 15 : /Japan|\(J\)/i.test(t) ? 5 : 10)
            - (/bootleg|hack|prototype|\(proto|\bbeta\b|demo|pirate|unl\b/i.test(t) ? 40 : 0) - (/\(Rev|v1\.\d/i.test(t) ? 0 : 0) - r.file_name.length / 100;
        };
        for (const g of groups.values()) {
          if (g.length < 2) continue;
          g.sort((a, b) => score(b) - score(a) || a.id - b.id);
          for (const x of g.slice(1)) upd.run(g[0].id, x.id);
        }
      }
    });
    const n = db.prepare('SELECT COUNT(*) n FROM games WHERE dup_of IS NOT NULL').get().n;
    if (n) console.log(`[dupes] ${n} duplicate games hidden`);
  } finally { running = false; }
}
module.exports = { run };
