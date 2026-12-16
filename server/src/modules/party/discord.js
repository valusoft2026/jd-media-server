// Discord: post to a channel when someone opens a lobby, starts a game, a LAN party or a watch
// party — with a Join link. Uses a channel webhook (Server Settings → Integrations → Webhooks).
const { getSetting } = require('../../core/db');
const last = new Map();
const okHook = (u) => { try { const x = new URL(u); return x.protocol === 'https:' && /^(discord\.com|discordapp\.com|ptb\.discord\.com|canary\.discord\.com)$/i.test(x.hostname) && x.pathname.startsWith('/api/webhooks/'); } catch { return false; } };
const cfg = () => getSetting('discord', { webhook: '', lobbies: true, games: true, lan: true, watch: true });
async function announce(kind, key, { title, text, url, color = 0x5865F2, image }) {
  const c = cfg();
  if (!c.webhook || !okHook(c.webhook) || c[kind] === false) return;
  const k = `${kind}:${key}`;
  if (Date.now() - (last.get(k) || 0) < 90e3) return; // no spam: one post per thing per 90 s
  last.set(k, Date.now());
  const embed = { title: String(title).slice(0, 250), description: String(text || '').slice(0, 1000), color, ...(url ? { url } : {}), ...(image ? { thumbnail: { url: image } } : {}), footer: { text: 'JD Media Server' } };
  try {
    const r = await fetch(c.webhook, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'JD Home', embeds: [embed], ...(url ? { content: `**Join:** ${url}` } : {}) }), signal: AbortSignal.timeout(10000) });
    if (!r.ok) console.warn('[discord]', r.status);
  } catch (e) { console.warn('[discord]', e.message); }
}
// Where links in announcements point: the address people opened JD with (the subdomain)
const baseOf = (req) => {
  const proto = String(req.headers['x-forwarded-proto'] || (req.socket?.encrypted ? 'https' : 'http')).split(',')[0];
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0];
  return host ? `${proto}://${host}` : '';
};
module.exports = { announce, okHook, cfg, baseOf };
