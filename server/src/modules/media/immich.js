// Optional Immich connection (off unless someone turns it on in Settings → Photos).
// JD shows the Immich library alongside local photos; pictures stay in Immich.
const express = require('express');
const { getSetting, setSetting } = require('../../core/db');
const auth = require('../../core/auth');

const cfg = () => getSetting('immich', { enabled: false, url: '', key: '' });
const UUID = /^[0-9a-f-]{36}$/i;
async function call(p, opts = {}, c = cfg(), wait = 20000) {
  if (!c.enabled || !c.url || !c.key) throw new Error('Immich is not connected');
  const r = await fetch(c.url.replace(/\/+$/, '') + '/api' + p, { ...opts, headers: { 'x-api-key': c.key, accept: 'application/json', ...(opts.body ? { 'content-type': 'application/json' } : {}), ...(opts.headers || {}) }, signal: AbortSignal.timeout(wait) });
  if (r.status === 401) throw new Error('Immich did not accept the API key');
  if (!r.ok) throw new Error(`Immich ${r.status}`);
  return r;
}
const asset = (a) => ({ id: a.id, taken: Date.parse(a.localDateTime || a.fileCreatedAt) || null, w: a.exifInfo?.exifImageWidth || a.width || null, h: a.exifInfo?.exifImageHeight || a.height || null, fav: !!a.isFavorite, name: a.originalFileName, place: [a.exifInfo?.city, a.exifInfo?.country].filter(Boolean).join(', ') });

const r = express.Router();
r.get('/status', (req, res) => { const c = cfg(); res.json({ enabled: !!c.enabled, url: c.url, hasKey: !!c.key }); });
r.put('/settings', auth.requireAdmin, express.json(), async (req, res) => {
  const b = req.body || {};
  const c = { ...cfg(), enabled: !!b.enabled };
  if (b.url !== undefined) c.url = String(b.url).trim().replace(/\/+$/, '');
  if (b.key) c.key = String(b.key).trim();
  if (c.enabled) {
    try { const me = await (await call('/users/me', {}, c)).json(); setSetting('immich', c); return res.json({ ok: true, user: me.name || me.email }); }
    catch (e) { return res.status(400).json({ error: `${e.message}. Check the address (like http://10.0.0.5:2283) and the API key from Immich → Account settings → API keys.` }); }
  }
  setSetting('immich', c); res.json({ ok: true });
});
r.get('/albums', async (req, res) => {
  try {
    const list = await (await call('/albums')).json();
    res.json(list.map((a) => ({ id: a.id, name: a.albumName, count: a.assetCount, cover: a.albumThumbnailAssetId, start: Date.parse(a.startDate) || null })).sort((a, b) => (b.start || 0) - (a.start || 0)));
  } catch (e) { res.status(502).json({ error: e.message }); }
});
r.get('/albums/:id', async (req, res) => {
  if (!UUID.test(req.params.id)) return res.status(400).end();
  try {
    const a = await (await call(`/albums/${req.params.id}`)).json(); let list = a.assets || [];
    // some Immich versions leave the pictures out of the album itself: ask for them separately
    if (!list.length && a.assetCount) for (let page = 1; page && page <= 20;) {
      const j = await (await call('/search/metadata', { method: 'POST', body: JSON.stringify({ albumIds: [req.params.id], page, size: 1000, type: 'IMAGE', order: 'desc', withExif: true }) })).json();
      list = list.concat(j.assets?.items || []); page = j.assets?.nextPage ? page + 1 : 0;
    }
    res.json({ name: a.albumName, assets: list.filter((x) => x.type === 'IMAGE').map(asset) });
  }
  catch (e) { res.status(502).json({ error: e.message }); }
});
r.get('/timeline', async (req, res) => {
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const few = Math.min(200, Math.max(0, Number(req.query.limit) || 0));      // the Home screen asks for a few and won't wait long
    const j = await (await call('/search/metadata', { method: 'POST', body: JSON.stringify({ page, size: few || 200, type: 'IMAGE', order: 'desc', withExif: true }) }, cfg(), few ? 2500 : 20000)).json();
    res.json({ assets: (j.assets?.items || []).map(asset), next: j.assets?.nextPage ? page + 1 : null });
  } catch (e) { res.status(502).json({ error: e.message }); }
});
r.get('/img/:id', async (req, res) => {
  if (!UUID.test(req.params.id)) return res.status(400).end();
  const size = req.query.size === 'preview' ? 'preview' : req.query.size === 'original' ? 'original' : 'thumbnail';
  try {
    const up = await call(size === 'original' ? `/assets/${req.params.id}/original` : `/assets/${req.params.id}/thumbnail?size=${size}`, { headers: { accept: '*/*' } });
    res.setHeader('Content-Type', up.headers.get('content-type') || 'image/jpeg');
    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.send(Buffer.from(await up.arrayBuffer()));
  } catch (e) { res.status(502).end(); }
});
module.exports = { router: r };
