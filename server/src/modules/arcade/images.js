// Raspberry Pi gaming images (.img / .iso): opened read-only on the server by the small host
// helper (installed once with jd-host-setup.sh, because Docker can't open disk images itself),
// then linked like any other game folder — or copied out, after which the image is closed again.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const config = require('../../core/config');
const auth = require('../../core/auth');
const locations = require('./locations');

const HOST = path.join(config.DATA, 'host');
const REQ = path.join(HOST, 'requests'), RES = path.join(HOST, 'results');
for (const d of [REQ, RES]) fs.mkdirSync(d, { recursive: true });
const STATE = path.join(config.DATA, 'images.json');
const IMG_EXT = /\.(img|iso|bin|raw)$/i;
const PACKED = /\.(img|iso)\.(gz|xz|zip|7z)$|\.(zip|7z)$/i;

const load = () => { try { return JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch { return []; } };
const save = (l) => fs.writeFileSync(STATE, JSON.stringify(l, null, 1));
const helper = () => { try { return JSON.parse(fs.readFileSync(path.join(HOST, 'helper.json'), 'utf8')); } catch { return null; } };

async function ask(action, image, timeout = 45000) {
  if (!helper()) throw new Error('The image helper is not installed on the server yet. Run this once on the server: sudo sh jd-host-setup.sh');
  const id = crypto.randomBytes(6).toString('hex');
  fs.writeFileSync(path.join(REQ, `${id}.json.tmp`), JSON.stringify({ id, action, image }));
  fs.renameSync(path.join(REQ, `${id}.json.tmp`), path.join(REQ, `${id}.json`));
  const rf = path.join(RES, `${id}.json`);
  for (let t = 0; t < timeout; t += 400) {
    if (fs.existsSync(rf)) { const r = JSON.parse(fs.readFileSync(rf, 'utf8')); fs.rmSync(rf, { force: true }); if (!r.ok) throw new Error(r.error || 'The helper could not open that image'); return r; }
    await new Promise((x) => setTimeout(x, 400));
  }
  fs.rmSync(path.join(REQ, `${id}.json`), { force: true });
  throw new Error('The image helper did not answer. Check it with: systemctl status jd-helper.path');
}

const r = express.Router();
const json = express.json();
r.get('/', (req, res) => res.json({ helper: !!helper(), images: load().map((i) => ({ ...i, online: fs.existsSync(i.mount || '/nonexistent') && fs.readdirSync(i.mount).length > 0 })) }));
// file browser that also shows image files
r.get('/browse', auth.requireAdmin, (req, res) => {
  try {
    const b = locations.browse(req.query.path || '');
    if (b.path) {
      b.images = fs.readdirSync(b.path, { withFileTypes: true }).filter((e) => e.isFile() && (IMG_EXT.test(e.name) || PACKED.test(e.name)))
        .map((e) => { const p = path.join(b.path, e.name); return { name: e.name, path: p, size: fs.statSync(p).size, packed: PACKED.test(e.name) }; }).filter((f) => f.size > 20e6);
    }
    res.json(b);
  } catch (e) { res.status(400).json({ error: e.message }); }
});
// Upload an image from the computer you're using (kept in the games folder's _JD/images)
r.put('/upload', auth.requireAdmin, (req, res) => {
  const name = path.basename(String(req.query.name || '')).replace(/[^\w .()+-]/g, '_');
  if (!IMG_EXT.test(name)) return res.status(400).json({ error: 'Pick an .img or .iso file (unpack .gz / .xz / .zip first)' });
  const dir = path.join(config.master, '_JD', 'images');
  fs.mkdirSync(dir, { recursive: true });
  const dest = path.join(dir, name), tmp = dest + '.part';
  const out = fs.createWriteStream(tmp);
  req.pipe(out);
  req.on('aborted', () => { out.destroy(); fs.rmSync(tmp, { force: true }); });
  out.on('error', (e) => { fs.rmSync(tmp, { force: true }); if (!res.headersSent) res.status(500).json({ error: e.message }); });
  out.on('finish', () => { fs.renameSync(tmp, dest); res.json({ path: dest, size: fs.statSync(dest).size }); });
});
r.post('/', auth.requireAdmin, json, async (req, res) => {
  const image = path.resolve(String(req.body?.path || ''));
  const copy = !!req.body?.copy;
  try {
    if (!locations.allowed(image) || !fs.statSync(image).isFile()) throw new Error('Pick an image file');
    if (copy && locations.copyState.running) throw new Error('A copy is already running — wait for it to finish');
    const m = await ask('mount', image);
    const mount = m.mount;
    const links = locations.addLocation(mount, 'auto', { copy });
    const bios = require('./biosimport').importFrom(mount);
    const list = load().filter((i) => i.image !== image);
    list.push({ image, mount, copy, systems: [...new Set(links.map((l) => l.system))], added: Date.now() });
    save(list);
    const scanner = require('./scanner'), scraper = require('./scraper');
    if (copy) {
      locations.copyState.onDone = async () => {
        await scanner.scan(config.master); scraper.run();
        try { await ask('unmount', image); } catch (e) { console.warn('[images]', e.message); }
        save(load().map((i) => (i.image === image ? { ...i, closed: true } : i)));
      };
    } else { await ask('keep', image).catch(() => {}); scanner.scan(config.master).then(() => scraper.run()); }
    res.json({ ok: true, mount, systems: [...new Set(links.map((l) => l.system))], copy, bios });
  } catch (e) { res.status(400).json({ error: e.message }); }
});
r.delete('/', auth.requireAdmin, json, async (req, res) => {
  const image = String(req.body?.path || '');
  const it = load().find((i) => i.image === image);
  if (!it) return res.status(404).end();
  try { locations.removeLocation(it.mount); } catch {}
  try { await ask('unmount', image); } catch (e) { console.warn('[images]', e.message); }
  save(load().filter((i) => i.image !== image));
  require('./scanner').scan(config.master);
  res.json({ ok: true });
});
function restore() { /* the host helper re-opens kept images at boot; nothing to do in the container */ }
module.exports = { router: r, restore };
