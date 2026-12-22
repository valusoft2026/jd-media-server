// Cloud media (Google Drive, Box, Dropbox, OneDrive…) through rclone.
// Sign-in: rclone starts its usual sign-in page inside the container; the user signs in on their own
// device and pastes back the address the browser ends up on (it can't load, that's expected).
const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const config = require('../../core/config');
const { run } = require('./util');

const CONF = path.join(config.DATA, 'rclone.conf');
const ENV = { ...process.env, RCLONE_CONFIG: CONF };
const TYPES = {
  drive: { name: 'Google Drive', extra: ['scope=drive.readonly'] },
  box: { name: 'Box', extra: [] },
  dropbox: { name: 'Dropbox', extra: [] },
  onedrive: { name: 'OneDrive', extra: [] },
  pcloud: { name: 'pCloud', extra: [] },
  mega: { name: 'MEGA', extra: [], password: true },
  webdav: { name: 'WebDAV / Nextcloud', extra: [], password: true }
};
const okName = (n) => /^[A-Za-z0-9_-]{1,32}$/.test(n);

let available = null;
async function hasRclone() {
  if (available !== null) return available;
  try { await run('rclone', ['version'], { timeout: 8000 }); available = true; } catch { available = false; }
  return available;
}
const rc = (args, opts = {}) => run('rclone', args, { timeout: 120000, ...opts, env: ENV });

async function remotes() {
  if (!(await hasRclone())) return [];
  const out = await new Promise((res) => { const p = spawn('rclone', ['listremotes', '--long'], { env: ENV }); let s = ''; p.stdout.on('data', (d) => (s += d)); p.on('close', () => res(s)); p.on('error', () => res('')); });
  return out.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => { const [n, t] = l.split(/:\s+/); return { name: n.replace(/:$/, ''), type: t, typeName: TYPES[t]?.name || t }; });
}

// ---- sign-in ----
const pending = new Map(); // name -> { proc, log, url, done, error }
async function startAuth(type, name) {
  if (!TYPES[type]) throw new Error('Unknown cloud service');
  if (!okName(name)) throw new Error('Name: letters, numbers, - and _ only');
  if ((await remotes()).some((r) => r.name === name)) throw new Error('That name is already used');
  cancelAuth(name);
  const proc = spawn('rclone', ['config', 'create', name, type, ...TYPES[type].extra], { env: ENV });
  const st = { proc, log: '', url: null, done: false, error: null, type };
  pending.set(name, st);
  const onData = (d) => { st.log += d.toString(); };
  proc.stdout.on('data', onData); proc.stderr.on('data', onData);
  proc.on('close', (code) => { st.done = true; if (code !== 0) st.error = st.log.split('\n').filter(Boolean).slice(-2).join(' '); });
  // wait for rclone's local sign-in page, then read where it sends the browser
  for (let i = 0; i < 40 && !st.done; i++) {
    const m = st.log.match(/http:\/\/127\.0\.0\.1:53682\/auth\?state=[\w-]+/);
    if (m) {
      st.url = await new Promise((res) => http.get(m[0], (r) => { r.resume(); res(r.headers.location || null); }).on('error', () => res(null)));
      if (st.url) return { url: st.url };
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  cancelAuth(name);
  throw new Error(st.error || 'Cloud sign-in did not start');
}
async function finishAuth(name, pasted) {
  const st = pending.get(name);
  if (!st) throw new Error('Start the sign-in again');
  let u;
  try { u = new URL(String(pasted).trim()); } catch { throw new Error('Paste the whole address from your browser'); }
  if (!u.searchParams.get('code')) throw new Error('That address has no sign-in code in it');
  const local = `http://127.0.0.1:53682/?${u.searchParams.toString()}`;
  await new Promise((res) => http.get(local, (r) => { r.resume(); r.on('end', res); }).on('error', res));
  for (let i = 0; i < 120 && !st.done; i++) await new Promise((r) => setTimeout(r, 250));
  pending.delete(name);
  if (!st.done) { st.proc.kill(); throw new Error('The cloud service did not answer'); }
  if (st.error) throw new Error(st.error);
  return { ok: true };
}
// For services without browser sign-in (WebDAV, MEGA) or a token from `rclone authorize` on another computer
async function addDirect(type, name, opts = {}) {
  if (!TYPES[type]) throw new Error('Unknown cloud service');
  if (!okName(name)) throw new Error('Name: letters, numbers, - and _ only');
  const args = ['config', 'create', name, type];
  if (opts.token) args.push(`token=${opts.token}`);
  if (opts.url) args.push(`url=${opts.url}`);
  if (opts.user) args.push(`user=${opts.user}`);
  if (opts.vendor) args.push(`vendor=${opts.vendor}`);
  if (opts.pass) args.push('--obscure', `pass=${opts.pass}`);
  args.push('--non-interactive');
  await rc(args);
  return { ok: true };
}
function cancelAuth(name) { const st = pending.get(name); if (st) { try { st.proc.kill(); } catch {} pending.delete(name); } }
async function removeRemote(name) { if (!okName(name)) throw new Error('Bad name'); stopServe(name); await rc(['config', 'delete', name]); }

// ---- browse & list ----
async function lsDirs(remote, p = '') {
  if (!okName(remote)) throw new Error('Bad name');
  const out = await rc(['lsjson', '--no-modtime', '--no-mimetype', `${remote}:${p}`], { timeout: 60000 });
  return JSON.parse(out.toString()).sort((a, b) => a.Name.localeCompare(b.Name));
}
async function listFiles(remote, p = '') {
  const out = await rc(['lsjson', '-R', '--files-only', '--no-mimetype', `${remote}:${p}`], { timeout: 30 * 60000, maxBuffer: 512 << 20 });
  return JSON.parse(out.toString()).map((f) => ({ rel: f.Path, size: f.Size, mtime: Date.parse(f.ModTime) || 0 }));
}

// ---- streaming: one read-only rclone web server per remote, on localhost only ----
const serving = new Map(); // remote -> { port, proc, ready }
let nextPort = 18700;
async function serveUrl(remote, rel) {
  let s = serving.get(remote);
  if (!s || s.proc.exitCode !== null) {
    const port = nextPort++;
    const proc = spawn('rclone', ['serve', 'http', `${remote}:`, '--addr', `127.0.0.1:${port}`, '--read-only', '--vfs-cache-mode', 'off', '--dir-cache-time', '1h'], { env: ENV, stdio: 'ignore' });
    s = { port, proc };
    serving.set(remote, s);
    for (let i = 0; i < 40; i++) {
      const ok = await new Promise((res) => http.get(`http://127.0.0.1:${port}/`, (r) => { r.resume(); res(true); }).on('error', () => res(false)));
      if (ok) break;
      await new Promise((r) => setTimeout(r, 250));
    }
  }
  return `http://127.0.0.1:${s.port}/${rel.split('/').map(encodeURIComponent).join('/')}`;
}
function stopServe(remote) { const s = serving.get(remote); if (s) { try { s.proc.kill(); } catch {} serving.delete(remote); } }

// ---- copy from the cloud into the media folder ----
const copies = new Map();
function copyTo(remote, p, dest, exts) {
  fs.mkdirSync(dest, { recursive: true });
  const filter = [...exts].map((e) => `*.{${e},${e.toUpperCase()}}`);
  const args = ['copy', `${remote}:${p}`, dest, '--stats', '2s', '--stats-one-line', '-v'];
  for (const f of filter) args.push('--include', f);
  const proc = spawn('rclone', args, { env: ENV });
  const st = { remote, path: p, dest, running: true, line: '', error: null };
  copies.set(dest, st);
  const onData = (d) => { const l = d.toString().split('\n').filter((x) => /Transferred|ERROR/.test(x)).pop(); if (l) st.line = l.replace(/^.*?INFO\s*:\s*/, '').trim(); };
  proc.stdout.on('data', onData); proc.stderr.on('data', onData);
  return new Promise((res) => proc.on('close', (code) => { st.running = false; if (code) st.error = st.line || 'copy failed'; res(st); }));
}

module.exports = { TYPES, CONF, hasRclone, remotes, startAuth, finishAuth, cancelAuth, addDirect, removeRemote, lsDirs, listFiles, serveUrl, stopServe, copyTo, copies };
