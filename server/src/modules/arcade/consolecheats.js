// Cheats for the streamed consoles (PS2, GameCube, Wii, Xbox 360, PS3). Their lists are kept by the id printed on the
// disc, and each emulator wants them its own way, so this finds the list, saves it with the game, and writes the ones
// that are switched on in the form that console's emulator reads.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const gameid = require('./gameid');

const GH = 'https://raw.githubusercontent.com';
const get = async (url, ms = 15000, max = 6e6) => {                       // text · '' = there's none · null = couldn't reach it
  try { const r = await fetch(url, { signal: AbortSignal.timeout(ms) }); if (r.ok) { const b = Buffer.from(await r.arrayBuffer()); return b.length > max ? '' : b.toString('utf8').replace(/^\uFEFF/, ''); } return r.status === 404 ? '' : null; } catch { return null; }
};
const names = (f) => { try { return zlib.gunzipSync(fs.readFileSync(path.join(__dirname, '../../data', f))).toString('utf8').split('\n').filter(Boolean); } catch { return []; } };
const enc = (p) => p.split('/').map(encodeURIComponent).join('/');
const HEX2 = /^([0-9A-F]{8})\s+([0-9A-F]{8})\b/i;
const say = (...t) => t.map((x) => String(x || '').trim()).filter(Boolean).join(' — ');

// ---- PlayStation 2 (PCSX2 .pnach) ----
function pnach(text) {
  const out = []; let cur = null;
  for (const raw of text.split(/\r?\n/)) {
    const l = raw.trim(), g = /^\[(.+)\]$/.exec(l);
    if (g) { cur = { desc: g[1].split('\\').filter((x, i, a) => a.length === 1 || !/^cheats?$/i.test(x)).join(' · '), note: '', lines: [] }; out.push(cur); continue; }
    const d = /^(description|comment)\s*=\s*(.+)$/i.exec(l);
    if (d && cur && !cur.note) { cur.note = d[2]; continue; }
    if (/^patch\s*=/i.test(l)) { if (!cur) { cur = { desc: 'Game fix (no name given)', note: '', lines: [] }; out.push(cur); } cur.lines.push(l.replace(/\s*\/\/.*$/, '')); }
  }
  return out.filter((c) => c.lines.length).map((c) => ({ desc: say(c.desc, c.note), code: c.lines.join('\n') }));
}
async function ps2(id) {
  const base = `${GH}/MattDoesAThing/pcsx2_cheats_collection/main/cheats/`;
  const got = await Promise.all([id.serial && `${id.serial}_${id.crc}.pnach`, `${id.crc}.pnach`].filter(Boolean).map((f) => get(base + f)));
  return { list: got.flatMap((t) => (t ? pnach(t) : [])), part: got.includes(null) };
}

// ---- GameCube and Wii (Gecko and Action Replay codes) ----
/** The plain text lists: an id, a title, then "name / code lines / comments" with blank lines between */
function gecko(text) {
  const out = []; let cur = null, bad = false;
  const end = () => { if (cur && cur.lines.length && !bad) out.push(cur); cur = null; bad = false; };
  text.split(/\r?\n/).slice(2).forEach((raw) => {
    const l = raw.trim();
    if (!l) return cur && cur.lines.length ? end() : undefined;
    if (HEX2.test(l)) { if (cur) cur.lines.push(l.match(HEX2).slice(1, 3).join(' ').toUpperCase()); return; }
    if (/^[0-9A-FXYZ?]{8}\s+[0-9A-FXYZ?]{8}$/i.test(l)) { bad = true; return; }         // a blank for you to fill in: can't just be switched on
    if (l[0] === '$' || !cur) { end(); cur = { desc: l.replace(/^\$/, '').replace(/\s*\[[^\]]*\]\s*$/, '').trim() || 'Code', note: '', lines: [] }; return; }
    if (!cur.note) cur.note = l.replace(/^\*/, '');
  });
  end();
  return out.map((c) => ({ desc: say(c.desc, c.note), code: c.lines.join('\n') }));
}
/** Dolphin's own list for the game: [Gecko] and [ActionReplay] parts of an .ini */
function dolphinIni(text) {
  const out = []; let sec = '', cur = null;
  for (const raw of text.split(/\r?\n/)) {
    const l = raw.trim(), s = /^\[(\w+)\]$/.exec(l);
    if (s) { sec = s[1]; cur = null; continue; }
    if (sec !== 'Gecko' && sec !== 'ActionReplay') continue;
    if (/^\+?\$/.test(l)) { cur = { ar: sec === 'ActionReplay', desc: l.replace(/^\+?\$/, '').replace(/\s*\[[^\]]*\]\s*$/, '').trim(), note: '', lines: [] }; out.push(cur); }
    else if (cur && l[0] === '*') cur.note = cur.note || l.slice(1);
    else if (cur && (HEX2.test(l) || (cur.ar && /^[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{5}$/i.test(l)))) cur.lines.push(l);
  }
  return out.filter((c) => c.lines.length).map((c) => ({ desc: say(c.desc, c.note), code: (c.ar ? 'AR\n' : '') + c.lines.join('\n') }));
}
/** One file out of a .zip */
function unzipOne(b, want) {
  let e = b.length - 22; while (e >= 0 && b.readUInt32LE(e) !== 0x06054b50) e--;
  if (e < 0) return null;
  for (let i = 0, p = b.readUInt32LE(e + 16), n = b.readUInt16LE(e + 10); i < n && b.readUInt32LE(p) === 0x02014b50; i++) {
    const nl = b.readUInt16LE(p + 28), name = b.toString('utf8', p + 46, p + 46 + nl);
    if (path.posix.basename(name).toUpperCase() === want) {
      const at = b.readUInt32LE(p + 42), start = at + 30 + b.readUInt16LE(at + 26) + b.readUInt16LE(at + 28), data = b.subarray(start, start + b.readUInt32LE(p + 20));
      return (b.readUInt16LE(p + 10) ? zlib.inflateRawSync(data) : data).toString('latin1');
    }
    p += 46 + nl + b.readUInt16LE(p + 30) + b.readUInt16LE(p + 32);
  }
  return '';
}
async function nintendo(id, sys, dir) {
  const inis = [id.id, id.id.slice(0, 4), id.id.slice(0, 3)].map((n) => get(`${GH}/dolphin-emu/dolphin/master/Data/Sys/GameSettings/${n}.ini`));
  const live = get(`https://codes.rc24.xyz/txt.php?txt=${id.id}`, 9000);          // where Dolphin itself downloads codes
  const zip = path.join(dir, `${sys}-codes.zip`);
  const all = async () => {                                                        // the whole collection in one file, kept here
    if (!fs.existsSync(zip)) {
      try {
        const r = await fetch(`${GH}/RRozz/generate-gct-from-gecko-codes-wii-gamecube/main/${enc(sys === 'gc' ? 'gamecube codes.zip' : 'wii codes.zip')}`, { signal: AbortSignal.timeout(30000) });
        if (!r.ok) return null;
        const b = Buffer.from(await r.arrayBuffer()); if (b.length > 2e7 || b.toString('latin1', 0, 2) !== 'PK') return null;
        fs.writeFileSync(zip + '.tmp', b); fs.renameSync(zip + '.tmp', zip);
      } catch { return null; }
    }
    try { return unzipOne(fs.readFileSync(zip), `${id.id}.TXT`); } catch { fs.rmSync(zip, { force: true }); return null; }
  };
  const [a, b, ...own] = await Promise.all([live, all(), ...inis]);
  const list = [a, b].flatMap((t) => (t && t.toUpperCase().startsWith(id.id.slice(0, 4)) ? gecko(t) : []));
  return { list: [...list, ...own.flatMap((t) => (t ? dolphinIni(t) : []))], part: a === null && b === null };
}

// ---- Xbox 360 (Xenia patches): few are cheats in the usual sense, but it's all there is ----
function xenia(text, file) {
  const out = [];
  for (const block of text.split(/^\s*\[\[patch\]\]/m).slice(1)) {
    const f = (k) => (new RegExp(`^\\s*${k}\\s*=\\s*"((?:[^"\\\\]|\\\\.)*)"`, 'm').exec(block) || [])[1] || '';
    if (f('name')) out.push({ desc: say(f('name'), f('desc')).replace(/\\n/g, ' ').replace(/\\(.)/g, '$1'), code: f('name'), file });
  }
  return out;
}
const plain = (t) => t.toLowerCase().replace(/\([^)]*\)|\[[^\]]*\]/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
async function xbox(id, g) {
  const idx = names('x360-patches.txt.gz');
  let files = id ? idx.filter((f) => f.slice(0, 8).toUpperCase() === id.id) : [];
  if (!id) files = idx.filter((f) => plain(f.slice(11).replace(/\.patch\.toml$/, '')) === plain(g.title || ''));
  const got = await Promise.all(files.map((f) => get(`${GH}/xenia-canary/game-patches/main/patches/${enc(f)}`)));
  const raw = {}; files.forEach((f, i) => { if (got[i]) raw[f] = got[i]; });
  return { list: Object.entries(raw).flatMap(([f, t]) => xenia(t, f)), raw, part: got.includes(null) };
}

// ---- PlayStation 3 (RPCS3 patches made from the Artemis cheat collection) ----
function rpcs3(text, file = '') {
  // Shared pieces (&name … *name) get a name of their own per file, so lists for two versions of a game can be used together
  const tag = 'j' + crypto.createHash('sha1').update(file).digest('hex').slice(0, 6) + '_', lines = text.replace(/\t/g, '  ').split(/\r?\n/).map((l) => l.replace(/([:[,]\s*[&*])([\w-]+)/g, `$1${tag}$2`));
  const out = []; let hash = '', cur = null, anchors = null; const shared = [];
  for (const l of lines) {
    if (/^\S/.test(l)) anchors = /^Anchors:\s*$/.test(l) ? shared : null;
    else if (anchors && l.trim()) { anchors.push(l); continue; }
    if (/^[A-Z]{3}-[0-9a-f]{40}\S*:\s*$/i.test(l)) { hash = l.trim().slice(0, -1); cur = null; continue; }
    if (/^\S/.test(l)) { if (l[0] !== '#') { hash = ''; cur = null; } continue; }
    const d = hash && /^ {2}(\S.*?):\s*$/.exec(l);
    if (d) { cur = { hash, name: d[1], lines: [] }; out.push(cur); continue; }
    if (cur && l.trim()) cur.lines.push(l.trimEnd());
  }
  const bare = (n) => n.replace(/^(["'])(.*)\1$/, '$2');
  return out.filter((c) => c.lines.some((l) => /^\s*-\s*\[/.test(l)) && c.lines.some((l) => /^ {4}Games:/.test(l))).map((c) => {
    const note = (c.lines.map((l) => /^ {4}Notes:\s*(\S.*)$/.exec(l)).find(Boolean) || [])[1] || '';
    const body = c.lines.join('\n');
    const need = new Set(), look = (t) => { for (const m of t.matchAll(/\*([\w-]+)/g)) need.add(m[1]); }; look(body);
    const keep = []; let use = false;
    for (const l of shared) { if (/^ {2}\S/.test(l)) { const a = /&([\w-]+)/.exec(l); use = !!a && need.has(a[1]); } if (use) keep.push(l); }
    return { desc: say(bare(c.name), bare(note)), code: `${c.hash}:\n  ${c.name}:\n${body}`, shared: keep.join('\n') || undefined };
  });
}
async function sony3(id) {
  const files = names('ps3-cheats.txt.gz').filter((f) => f.toUpperCase().includes(id.serial));
  const got = await Promise.all(files.map((f) => get(`${GH}/chidreams/Artemis-Patch-Collection-RPCS3/main/${enc(f)}`)));
  return { list: got.flatMap((t, i) => (t ? rpcs3(t, files[i]) : [])), part: got.includes(null) };
}

const FIND = { ps2, gc: (i, g, d) => nintendo(i, 'gc', d), wii: (i, g, d) => nintendo(i, 'wii', d), x360: xbox, ps3: sony3 };
const has = (system) => !!FIND[system];
const keyOf = (c) => 'd:' + crypto.createHash('sha1').update(c.code.replace(/\s+/g, '').toUpperCase()).digest('hex').slice(0, 12);

/** What the game is. A compressed PS2 image can't be read here, but once it has run its emulator has written it down. */
const known = new Map();
function idOf(g, ran) {
  const k = `${g.path}|${g.size}|${g.mtime}`;
  if (known.has(k)) return known.get(k);
  let id = null; try { id = gameid[g.system](g.path); } catch {}
  id = id || (ran && ran(g)) || null;
  if (id) known.set(k, id);
  return id;
}
/** { list: [{ key, desc, code }], raw, source, part } — source: 'found' · 'none' · 'offline' · 'unread' (couldn't tell which game it is) */
async function find(g, dir, ran) {
  const id = idOf(g, ran);
  if (!id && g.system !== 'x360') return { list: [], source: 'unread' };
  const r = await FIND[g.system](id, g, dir), seen = new Map();
  for (const c of r.list) { const key = keyOf(c); if (!seen.has(key)) seen.set(key, { key, desc: c.desc.slice(0, 300), code: c.code, shared: c.shared }); }
  return { id, list: [...seen.values()], raw: r.raw, part: r.part, source: seen.size ? 'found' : r.part ? 'offline' : 'none' };
}

// ---- switched-on cheats, in each emulator's own form ----
/** Your own code, as typed ("XXXXXXXX YYYYYYYY" pairs) → that console's form, or null if it isn't one */
function custom(system, code) {
  const w = code.split(/[+\s]+/).filter(Boolean);
  if (!['ps2', 'gc', 'wii'].includes(system) || !w.length || w.length % 2 || w.some((x) => !/^[0-9A-F]{8}$/i.test(x))) return null;
  const pairs = []; for (let i = 0; i < w.length; i += 2) pairs.push([w[i].toUpperCase(), w[i + 1].toUpperCase()]);
  return pairs.map(([a, b]) => (system === 'ps2' ? `patch=1,EE,${a},extended,${b}` : `${a} ${b}`)).join('\n');
}
/** on: [{ desc, code, custom }] */
function build(system, id, on, raw) {
  const cs = on.map((c) => (c.custom ? { ...c, code: custom(system, c.code) } : c)).filter((c) => c.code);
  if (system === 'ps2') return id && { name: `${id.serial ? id.serial + '_' : ''}${id.crc}.pnach`, text: 'gametitle=JD cheats\n' + cs.map((c) => `// ${c.desc.replace(/[\r\n]+/g, ' ')}\n${c.code}\n`).join('\n') };
  if (system === 'gc' || system === 'wii') {
    if (!id) return null;
    const part = (sec, l) => (l.length ? `[${sec}]\n${l.map((c, i) => `$${i + 1} ${c.desc.replace(/[[\]\r\n]+/g, ' ').slice(0, 80).trim()}\n${c.code.replace(/^AR\n/, '')}`).join('\n')}\n[${sec}_Enabled]\n${l.map((c, i) => `$${i + 1} ${c.desc.replace(/[[\]\r\n]+/g, ' ').slice(0, 80).trim()}`).join('\n')}\n` : '');
    return { id: id.id, ini: part('Gecko', cs.filter((c) => !c.code.startsWith('AR\n'))) + part('ActionReplay', cs.filter((c) => c.code.startsWith('AR\n'))) };
  }
  if (system === 'x360') {
    const want = new Set(cs.map((c) => c.code)), files = {};
    for (const [f, t] of Object.entries(raw || {})) {
      const [head, ...blocks] = t.split(/^(?=\s*\[\[patch\]\])/m);
      files[f] = head + blocks.map((b) => { const n = (/^\s*name\s*=\s*"((?:[^"\\]|\\.)*)"/m.exec(b) || [])[1]; return b.replace(/^(\s*is_enabled\s*=\s*)\w+/m, `$1${want.has(n)}`); }).join('');
    }
    return { files };
  }
  if (system === 'ps3') {
    const by = new Map(), cfg = new Map(), shared = [...new Set(cs.map((c) => c.shared).filter(Boolean))];
    for (const c of cs) {
      const [h, n, ...rest] = c.code.split('\n');
      if (!by.has(h)) { by.set(h, new Map()); cfg.set(h, new Map()); }
      by.get(h).set(n, rest);
      const g = []; let in_ = false;                                // Games: title → serial: [ versions ]
      for (const l of rest) {
        if (/^ {4}\S/.test(l)) { in_ = /^ {4}Games:/.test(l); continue; }
        if (!in_) continue;
        const s = /^ {8}(\S+):\s*\[(.*)\]/.exec(l);
        if (s) g.push(`      ${s[1]}:`, ...s[2].split(',').map((v) => v.trim()).filter(Boolean).flatMap((v) => [`        ${v}:`, '          Enabled: true']));
        else if (/^ {6}\S/.test(l)) g.push(l.slice(2));
      }
      cfg.get(h).set(n, g);
    }
    const dump = (m) => [...m].map(([h, d]) => `${h}\n${[...d].map(([n, l]) => `${n}\n${l.join('\n')}`).join('\n')}`).join('\n\n');
    return { patches: `Version: 1.2\n\n${shared.length ? `Anchors:\n${shared.join('\n')}\n\n` : ''}${dump(by)}\n`, config: cs.length ? dump(cfg) + '\n' : '{}\n' };
  }
  return null;
}
module.exports = { has, find, idOf, build, custom, pnach, gecko, dolphinIni, xenia, rpcs3, unzipOne };
