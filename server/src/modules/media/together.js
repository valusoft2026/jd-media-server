// Watch together: everyone in the room sees the same video at the same moment (or the same photo
// in a slideshow). Anyone can pause, seek or skip; JD keeps everyone in step. Family accounts only.
const crypto = require('crypto');
const express = require('express');
const { WebSocketServer } = require('ws');
const auth = require('../../core/auth');

const rooms = new Map(); // code -> { code, host, hostName, item, state, members: Map(ws -> {uid,name}), created }
const wss = new WebSocketServer({ noServer: true, maxPayload: 256 * 1024 });
const send = (ws, o) => { if (ws.readyState === 1) ws.send(JSON.stringify(o)); };
const bcast = (room, o, except) => { for (const ws of room.members.keys()) if (ws !== except) send(ws, o); };
const who = (room) => [...room.members.values()].map((m) => ({ uid: m.uid, name: m.name }));
const pub = (r) => ({ code: r.code, host: r.hostName, item: r.item, people: who(r), state: r.state });

const router = express.Router();
router.get('/', (req, res) => res.json([...rooms.values()].filter((r) => r.members.size).map(pub)));
router.post('/', express.json(), (req, res) => {
  const b = req.body || {};
  const item = b.type === 'photos' ? { type: 'photos', ids: (b.ids || []).map(Number).filter(Boolean).slice(0, 2000), title: String(b.title || 'Photos').slice(0, 100) } : { type: 'video', id: Number(b.id), title: String(b.title || '').slice(0, 200) };
  if (item.type === 'video' && !item.id) return res.status(400).end();
  const code = crypto.randomBytes(3).toString('hex');
  const base = require('../party/discord').baseOf(req);
  require('../party/discord').announce('watch', code, { title: `${req.user.name} started a watch party`, text: item.title, url: base && `${base}/#/together/${code}`, color: 0xE50914 });
  rooms.set(code, { code, host: req.user.id, hostName: req.user.name, item, state: { playing: false, pos: Number(b.pos) || 0, at: Date.now(), i: 0 }, members: new Map(), created: Date.now() });
  res.json({ code });
});

function upgrade(req, sock, head) {
  const u = auth.userFromReq(req);
  const code = new URL(req.url, 'http://x').searchParams.get('room');
  const room = rooms.get(code);
  if (!u || !room) { sock.write('HTTP/1.1 401 Unauthorized\r\n\r\n'); return sock.destroy(); }
  wss.handleUpgrade(req, sock, head, (ws) => {
    room.members.set(ws, { uid: u.id, name: u.name });
    send(ws, { t: 'welcome', room: pub(room), now: Date.now() });
    bcast(room, { t: 'people', people: who(room), joined: u.name }, ws);
    ws.on('message', (raw) => {
      let m; try { m = JSON.parse(raw); } catch { return; }
      if (m.t === 'state') {
        room.state = { playing: !!m.playing, pos: Math.max(0, Number(m.pos) || 0), at: Date.now(), i: Number(m.i) || 0 };
        bcast(room, { t: 'state', state: room.state, by: u.name, why: String(m.why || '').slice(0, 20) }, ws);
      } else if (m.t === 'item') {
        room.item = m.item?.type === 'video' ? { type: 'video', id: Number(m.item.id), title: String(m.item.title || '').slice(0, 200) } : room.item;
        room.state = { playing: true, pos: 0, at: Date.now(), i: 0 };
        bcast(room, { t: 'item', item: room.item, state: room.state, by: u.name }, ws);
      } else if (m.t === 'chat' || m.t === 'react') {
        bcast(room, { t: m.t, from: u.name, text: String(m.text || '').slice(0, 300) });
      } else if (m.t === 'ping') send(ws, { t: 'pong', c: m.c, now: Date.now() });
    });
    ws.on('close', () => {
      room.members.delete(ws);
      bcast(room, { t: 'people', people: who(room), left: u.name });
      if (!room.members.size) setTimeout(() => { if (!room.members.size) rooms.delete(room.code); }, 10 * 60e3);
    });
  });
}
module.exports = { router, upgrade };
