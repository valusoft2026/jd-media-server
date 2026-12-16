// LAN parties over the internet: a small relay that makes players' emulators act like they're on
// the same network. Each LAN party gets one UDP port from a small range (JD_LAN_PORTS, default
// 8485-8489). Emulators with a "UDP tunnel" (xemu) point at it directly; the JD apps will route
// other emulators through it. Only players who joined the lobby (by their IP) or devices on the
// home network can use a party's port, so it can't be used to bounce traffic at strangers.
const dgram = require('dgram');

const [LO, HI] = String(process.env.JD_LAN_PORTS || '8485-8489').split('-').map(Number);
const parties = new Map(); // lobbyId -> { port, sock, allow: Map(ip -> expires), peers: Map(key -> {ip,port,seen}), bytes, started }
const PRIVATE = /^(10\.|127\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|::1$|fe80:|fc|fd|::ffff:(10\.|127\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.))/i;
const bare = (ip) => String(ip || '').replace(/^::ffff:/, '');

function open(lobbyId) {
  if (parties.has(lobbyId)) return parties.get(lobbyId);
  const used = new Set([...parties.values()].map((p) => p.port));
  let port = null;
  for (let p = LO; p <= (HI || LO); p++) if (!used.has(p)) { port = p; break; }
  if (!port) throw new Error('All LAN party slots are busy — end another LAN party first');
  const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  const party = { port, sock, allow: new Map(), peers: new Map(), bytes: 0, started: Date.now() };
  sock.on('message', (buf, r) => {
    const ip = bare(r.address);
    const ok = PRIVATE.test(ip) || (party.allow.get(ip) || 0) > Date.now();
    if (!ok || buf.length > 9000) return;
    const key = `${ip}:${r.port}`;
    party.peers.set(key, { ip, port: r.port, seen: Date.now() });
    party.bytes += buf.length;
    const cut = Date.now() - 60e3;
    for (const [k, p] of party.peers) {
      if (p.seen < cut) { party.peers.delete(k); continue; }
      if (k !== key) sock.send(buf, p.port, p.ip);
    }
  });
  sock.on('error', (e) => console.warn('[lan]', e.message));
  sock.bind(port);
  parties.set(lobbyId, party);
  return party;
}
function allow(lobbyId, ip) { const p = parties.get(lobbyId); if (p && ip) p.allow.set(bare(ip), Date.now() + 12 * 3600e3); }
function close(lobbyId) { const p = parties.get(lobbyId); if (!p) return; try { p.sock.close(); } catch {} parties.delete(lobbyId); }
function info(lobbyId) {
  const p = parties.get(lobbyId);
  if (!p) return null;
  const cut = Date.now() - 60e3;
  return { port: p.port, peers: [...p.peers.values()].filter((x) => x.seen > cut).length, mb: +(p.bytes / 1e6).toFixed(1), since: p.started };
}
module.exports = { open, allow, close, info, range: [LO, HI || LO] };
