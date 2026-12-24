// JD Media Server — the optional 3D look (Settings → General → 3D look, off by default, per screen).
// One stage for three jobs: the Home screen (a wall of glowing screens, one per section), the consoles (each on a lit pedestal),
// and videos: real folders that open and fan out their pictures, and clips that light the room in their own colors.
// The names under the stage are ordinary links, so the remote, keyboard, controller and screen readers work as everywhere else;
// the 3D picture only follows whichever one is highlighted. Loaded only when it's switched on. Nothing comes from the internet.
import * as T from '/vendor/three.min.js';

const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const R = 8.4, STEP = 0.53, SEEN = 4;          // the ring everything stands on; how many show on each side

function rr(c, x, y, w, h, r) { c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath(); }
const picture = (src) => new Promise((ok) => { if (!src) return ok(null); const i = new Image(); i.onload = () => ok(i); i.onerror = () => ok(null); i.src = src; });
const glowTex = (() => { let t; return () => { if (t) return t; const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d'), g = x.createRadialGradient(64, 64, 0, 64, 64, 64); g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.35, 'rgba(255,255,255,.38)'); g.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = g; x.fillRect(0, 0, 128, 128); return (t = new T.CanvasTexture(c)); }; })();

// what a section's screen shows: its own artwork, or its color and symbol when it has none
async function screenPic(it, W) {
  const H = Math.round(W * 9 / 16), c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d'), img = await picture(it.img), s = W / 1024;
  x.save(); rr(x, 4 * s, 4 * s, W - 8 * s, H - 8 * s, 34 * s); x.clip();
  const g = x.createLinearGradient(0, 0, W, H); g.addColorStop(0, it.color); g.addColorStop(1, '#0a0d18'); x.fillStyle = g; x.fillRect(0, 0, W, H);
  if (img) { const k = Math.max(W / img.width, H / img.height), w = img.width * k, h = img.height * k; x.drawImage(img, (W - w) / 2, (H - h) / 2.4, w, h); }
  else { x.globalAlpha = 0.16; x.strokeStyle = '#fff'; x.lineWidth = 3 * s; for (let i = 1; i < 9; i++) { x.beginPath(); x.arc(W * 0.8, H * 0.38, i * 74 * s, 0, 7); x.stroke(); } x.globalAlpha = 1; }
  const d = x.createLinearGradient(0, H * 0.42, 0, H); d.addColorStop(0, 'rgba(4,6,14,0)'); d.addColorStop(1, 'rgba(4,6,14,.9)'); x.fillStyle = d; x.fillRect(0, 0, W, H);
  const ic = await picture('data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="240" height="240" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${it.icon || ''}</svg>`));
  if (ic) { if (img) x.drawImage(ic, 54 * s, H - 150 * s, 88 * s, 88 * s); else x.drawImage(ic, W * 0.8 - 100 * s, H * 0.38 - 100 * s, 200 * s, 200 * s); }
  x.fillStyle = '#fff'; x.textBaseline = 'middle';
  let px = 74 * s; do { x.font = `700 ${px}px Sora, Inter, system-ui, sans-serif`; px -= 3 * s; } while (x.measureText(it.name).width > W - (img ? 230 : 120) * s && px > 24 * s);
  x.fillText(it.name, (img ? 166 : 56) * s, H - 104 * s);
  x.restore();
  x.lineWidth = 5 * s; x.strokeStyle = 'rgba(255,255,255,.34)'; rr(x, 5 * s, 5 * s, W - 10 * s, H - 10 * s, 33 * s); x.stroke();
  return c;
}
// A photo on a white background: the white around the console goes, so it stands on its pedestal. Any other solid photo becomes a card.
function cutOut(x, l, t, w, h) {
  l = Math.max(0, Math.ceil(l)); t = Math.max(0, Math.ceil(t)); w = Math.floor(w) - 1; h = Math.floor(h) - 1; if (w < 8 || h < 8) return;
  const d = x.getImageData(l, t, w, h), p = d.data, n = w * h, white = (i) => p[i * 4 + 3] > 200 && Math.min(p[i * 4], p[i * 4 + 1], p[i * 4 + 2]) > 240;
  const corners = [0, w - 1, n - w, n - 1]; if (corners.some((i) => p[i * 4 + 3] < 200)) return;            // already cut out
  const card = () => { const c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d').putImageData(d, 0, 0); x.clearRect(0, 0, x.canvas.width, x.canvas.height); x.save(); rr(x, l, t, w, h, w * 0.035); x.clip(); x.drawImage(c, l, t); x.restore(); };
  if (!corners.every(white)) return card();
  const gone = new Uint8Array(n), q = new Int32Array(n); let a = 0, b = 0; const add = (i) => { if (!gone[i] && white(i)) { gone[i] = 1; q[b++] = i; } };
  for (let i = 0; i < w; i++) { add(i); add(n - 1 - i); } for (let i = 0; i < h; i++) { add(i * w); add(i * w + w - 1); }
  while (a < b) { const i = q[a++], c = i % w; if (c) add(i - 1); if (c < w - 1) add(i + 1); if (i >= w) add(i - w); if (i < n - w) add(i + w); }
  if (b > n * 0.86) return card();
  for (let i = 0; i < n; i++) if (gone[i]) p[i * 4 + 3] = 0; else if ((i % w && gone[i - 1]) || (i % w < w - 1 && gone[i + 1]) || (i >= w && gone[i - w]) || (i < n - w && gone[i + w])) p[i * 4 + 3] = 130;
  // keep only the console itself, as big as fits, standing on the bottom edge
  let x0 = w, x1 = 0, y0 = h, y1 = 0; for (let i = 0; i < n; i++) if (p[i * 4 + 3] > 140) { const cx = i % w, cy = (i / w) | 0; if (cx < x0) x0 = cx; if (cx > x1) x1 = cx; if (cy < y0) y0 = cy; if (cy > y1) y1 = cy; }
  const W = x.canvas.width, H = x.canvas.height; x.clearRect(0, 0, W, H); if (x1 <= x0 || y1 <= y0) return;
  const c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d').putImageData(d, 0, 0);
  const bw = x1 - x0 + 1, bh = y1 - y0 + 1, k = Math.min(W * 0.98 / bw, H * 0.98 / bh, 1.6); x.drawImage(c, x0, y0, bw, bh, (W - bw * k) / 2, H - bh * k, bw * k, bh * k);
}
async function consolePic(it, W) {
  const H = Math.round(W * 2 / 3), c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d', { willReadFrequently: true }), img = await picture(it.img);
  if (img) { const k = Math.min(W / img.width, H / img.height); const w = img.width * k, h = img.height * k; x.drawImage(img, (W - w) / 2, H - h, w, h); try { cutOut(x, (W - w) / 2, H - h, w, h); } catch {} }
  else { x.fillStyle = it.color; rr(x, W * 0.1, H * 0.3, W * 0.8, H * 0.62, W * 0.04); x.fill(); x.fillStyle = '#fff'; x.textAlign = 'center'; x.textBaseline = 'middle'; let px = W * 0.1; do { x.font = `700 ${px}px Sora, Inter, sans-serif`; px -= 2; } while (x.measureText(it.name).width > W * 0.72 && px > 12); x.fillText(it.name, W / 2, H * 0.61); }
  return c;
}

// ---- a clip: its picture, name, date and length; also returns the picture's own color, which lights the room ----
function moodOf(img) {
  const c = document.createElement('canvas'); c.width = 16; c.height = 9; const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(img, 0, 0, 16, 9);
  const p = x.getImageData(0, 0, 16, 9).data; let r = 0, g = 0, b = 0, w = 0;
  for (let i = 0; i < p.length; i += 4) { const m = Math.max(p[i], p[i + 1], p[i + 2]), k = (m - Math.min(p[i], p[i + 1], p[i + 2])) / 255 + 0.04; r += p[i] * k; g += p[i + 1] * k; b += p[i + 2] * k; w += k; }
  r /= w; g /= w; b /= w; const m = Math.max(r, g, b, 1), f = 215 / m, avg = (r + g + b) / 3, sat = (v) => Math.round(Math.max(20, Math.min(255, (avg + (v - avg) * 1.7) * f)));
  return `rgb(${sat(r)}, ${sat(g)}, ${sat(b)})`;
}
function lines(x, text, w, max) {
  const out = []; let l = '';
  for (const word of String(text).split(/(?<=[\s_-])/)) { if (x.measureText(l + word).width <= w || !l) l += word; else { out.push(l.trim()); l = word; } }
  out.push(l.trim());
  const cut = out.slice(0, max); for (let i = 0; i < cut.length; i++) { let t = cut[i], more = i === max - 1 && out.length > max; if (x.measureText(t + (more ? '…' : '')).width > w) more = true; while (more && t && x.measureText(t + '…').width > w) t = t.slice(0, -1); cut[i] = more ? t + '…' : t; }
  return cut;
}
async function clipPic(it, W) {
  const H = Math.round(W * 9 / 16), c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d'), img = await picture(it.img), s = W / 1024;
  if (img) try { it.color = moodOf(img); } catch {}
  x.save(); rr(x, 4 * s, 4 * s, W - 8 * s, H - 8 * s, 30 * s); x.clip();
  const g = x.createLinearGradient(0, 0, W, H); g.addColorStop(0, it.color); g.addColorStop(1, '#0a0d18'); x.fillStyle = g; x.fillRect(0, 0, W, H);
  if (img) { const k = Math.max(W / img.width, H / img.height), w = img.width * k, h = img.height * k; x.drawImage(img, (W - w) / 2, (H - h) / 2.4, w, h); }
  const d = x.createLinearGradient(0, H * 0.45, 0, H); d.addColorStop(0, 'rgba(4,6,14,0)'); d.addColorStop(1, 'rgba(4,6,14,.88)'); x.fillStyle = d; x.fillRect(0, 0, W, H);
  x.textBaseline = 'alphabetic'; x.fillStyle = '#fff'; x.font = `700 ${50 * s}px Sora, Inter, system-ui, sans-serif`;
  const l = lines(x, it.name, W - 330 * s, 2), y0 = H - (it.note ? 84 : 46) * s - (l.length - 1) * 58 * s; l.forEach((t, i) => x.fillText(t, 46 * s, y0 + i * 58 * s));
  if (it.note) { x.font = `500 ${30 * s}px Inter, system-ui, sans-serif`; x.fillStyle = 'rgba(255,255,255,.8)'; x.fillText(it.note, 46 * s, H - 38 * s); }
  if (it.time) { x.font = `600 ${32 * s}px Inter, system-ui, sans-serif`; const w = x.measureText(it.time).width + 34 * s; x.fillStyle = 'rgba(0,0,0,.62)'; rr(x, W - w - 40 * s, H - 84 * s, w, 52 * s, 14 * s); x.fill(); x.fillStyle = '#fff'; x.fillText(it.time, W - w - 23 * s, H - 47 * s); }
  if (it.seen) { x.fillStyle = '#22c55e'; x.beginPath(); x.arc(W - 66 * s, 66 * s, 28 * s, 0, 7); x.fill(); x.strokeStyle = '#fff'; x.lineWidth = 6 * s; x.beginPath(); x.moveTo(W - 79 * s, 66 * s); x.lineTo(W - 69 * s, 76 * s); x.lineTo(W - 53 * s, 56 * s); x.stroke(); }
  if (it.progress > 0.01) { x.fillStyle = 'rgba(255,255,255,.28)'; x.fillRect(0, H - 14 * s, W, 14 * s); x.fillStyle = '#ef4444'; x.fillRect(0, H - 14 * s, W * Math.min(1, it.progress), 14 * s); }
  x.restore(); x.lineWidth = 5 * s; x.strokeStyle = 'rgba(255,255,255,.34)'; rr(x, 5 * s, 5 * s, W - 10 * s, H - 10 * s, 29 * s); x.stroke();
  return c;
}
// ---- a folder: the back with its tab, the pictures inside, and the front with the name on it ----
const FW = 3.2, FH = 2.05, FF = 1.42;            // folder width, back height, front height
const shade = (color, k) => { const c = new T.Color(color); c.multiplyScalar(k); return '#' + c.getHexString(); };
function folderBack(it, W) {
  const H = Math.round(W * FH / FW), c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d'), r = W * 0.035, t = H * 0.13;
  const g = x.createLinearGradient(0, 0, 0, H); g.addColorStop(0, shade(it.color, 0.62)); g.addColorStop(1, shade(it.color, 0.2)); x.fillStyle = g;
  rr(x, 2, 2, W * 0.4, t * 2.4, r); x.fill(); rr(x, 2, t, W - 4, H - t - 2, r); x.fill(); return c;
}
function folderFront(it, W) {
  const H = Math.round(W * FF / FW), c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d'), s = W / 1024;
  const g = x.createLinearGradient(0, 0, W * 0.3, H); g.addColorStop(0, shade(it.color, 1.05)); g.addColorStop(1, shade(it.color, 0.42)); x.fillStyle = g; rr(x, 3 * s, 3 * s, W - 6 * s, H - 6 * s, 40 * s); x.fill();
  const h = x.createLinearGradient(0, 0, 0, H * 0.5); h.addColorStop(0, 'rgba(255,255,255,.34)'); h.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = h; rr(x, 3 * s, 3 * s, W - 6 * s, H - 6 * s, 40 * s); x.fill();
  x.lineWidth = 4 * s; x.strokeStyle = 'rgba(255,255,255,.5)'; x.stroke();
  x.fillStyle = '#fff'; x.shadowColor = 'rgba(0,0,0,.55)'; x.shadowBlur = 16 * s; x.textBaseline = 'alphabetic'; x.font = `700 ${76 * s}px Sora, Inter, system-ui, sans-serif`;
  const l = lines(x, it.name, W - 110 * s, 2), y0 = H - 104 * s - (l.length - 1) * 82 * s; l.forEach((t, i) => x.fillText(t, 54 * s, y0 + i * 82 * s));
  x.font = `500 ${38 * s}px Inter, system-ui, sans-serif`; x.fillText(it.note || '', 54 * s, H - 46 * s);
  return c;
}
async function snapPic(src, W) {
  const img = await picture(src); if (!img) return null;
  const H = Math.round(W * 0.66), c = document.createElement('canvas'), b = W * 0.03; c.width = W; c.height = H; const x = c.getContext('2d');
  x.fillStyle = '#f7f5ef'; rr(x, 1, 1, W - 2, H - 2, W * 0.025); x.fill(); x.beginPath(); x.rect(b, b, W - 2 * b, H - 2 * b); x.clip();
  const k = Math.max((W - 2 * b) / img.width, (H - 2 * b) / img.height); x.drawImage(img, (W - img.width * k) / 2, (H - img.height * k) / 2.4, img.width * k, img.height * k); return c;
}

// The mirror picture on the floor, fading out as it goes down
const mirrorMat = (map) => new T.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { map: { value: map }, k: { value: 0 } }, vertexShader: 'varying vec2 v; void main(){ v=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }', fragmentShader: 'uniform sampler2D map; uniform float k; varying vec2 v; void main(){ vec4 c=texture2D(map,v); gl_FragColor=vec4(c.rgb,c.a*k*pow(1.-v.y,1.6)); #include <colorspace_fragment>\n }'.replace('#include', '\n#include'), side: T.DoubleSide });

/**
 * box: the .stage3d element · items: [{name, sub, href, img, icon, color}] · kind: 'screens' | 'consoles' | 'media'
 * media items: type 'folder' {pics: [src]} or 'clip' {note, time, progress, seen}; run() instead of href plays it here
 * lite: for TV boxes and phones · onSlow(): this device can't keep up · onPick(i): something else was highlighted
 */
export function stage(box, { items, kind = 'screens', start = 0, lite = false, onSlow, onPick }) {
  const canvas = box.querySelector('canvas'), dock = box.querySelector('.st-dock'), links = [...dock.querySelectorAll('a')];
  const title = box.querySelector('.st-info h1'), sub = box.querySelector('.st-info small');
  let gl;
  try { gl = new T.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'high-performance' }); } catch { return null; }
  const scene = new T.Scene(), cam = new T.PerspectiveCamera(42, 1.8, 0.1, 80), wall = new T.Group(); scene.add(wall);
  const cons = kind === 'consoles', W = lite ? 960 : 1024, PW = cons ? 3.3 : 3.75, PH = cons ? PW * 2 / 3 : PW * 9 / 16, PY = cons ? PH / 2 + 0.33 : PH / 2 + 0.1;
  let byPointer = 0, cur = start, at = start, want = start, hover = 0, tiltX = 0, tiltY = 0, mx = 0, my = 0, dead = false, raf = 0, seen = true, fly = null, dist = 7.4;
  const media = kind === 'media', flap = media ? new T.PlaneGeometry(FW, FF).translate(0, FF / 2, 0) : null, backGeo = media ? new T.PlaneGeometry(FW, FH).translate(0, FH / 2, 0) : null, snapGeo = media ? new T.PlaneGeometry(1.95, 1.29) : null;
  const geo = new T.PlaneGeometry(PW, PH), glowGeo = new T.PlaneGeometry(1, 1), nodes = [];
  const pedestal = cons ? new T.CylinderGeometry(1.62, 1.78, 0.3, lite ? 32 : 64) : null, ring = cons ? new T.CylinderGeometry(1.65, 1.65, 0.035, lite ? 32 : 64, 1, true) : null;

  const texture = (c) => { const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; t.anisotropy = lite ? 1 : 8; if (lite) { t.generateMipmaps = false; t.minFilter = T.LinearFilter; } return t; };
  function makeFolder(i, n) {
    const it = items[i], g = n.g, mesh = (geom, z) => { const m = new T.Mesh(geom, new T.MeshBasicMaterial({ transparent: true, opacity: 0, alphaTest: 0.04, side: T.DoubleSide })); m.position.z = z; m.userData.i = i; g.add(m); return m; };
    const put = (m, c) => { m.material.map = texture(c); m.material.needsUpdate = true; n.maps.push(m.material.map); };
    n.maps = []; n.folder = true; n.back = mesh(backGeo, -0.1); n.face = mesh(flap, 0.12); n.face.position.y = n.back.position.y = 0.06; n.mat = n.face.material; n.snaps = [];
    put(n.back, folderBack(it, lite ? 512 : 768)); put(n.face, folderFront(it, 1024)); n.born = performance.now();
    if (!lite) { n.mir = new T.Mesh(flap, mirrorMat(n.mat.map)); n.mir.scale.y = -1; n.mir.position.set(0, -0.06, 0.12); g.add(n.mir); }
    (it.pics || []).slice(0, 3).forEach((src, k, l) => snapPic(src, lite ? 420 : 640).then((c) => {
      if (!c || dead || nodes[i] !== n) return;
      const m = mesh(snapGeo, 0.06 - k * 0.045); put(m, c); m.userData.k = k - (l.length - 1) / 2; m.userData.born = performance.now(); n.snaps.push(m); n.born2 = m.userData.born; kick();
    }));
    return n;
  }
  function make(i) {
    const it = items[i], g = new T.Group(), color = new T.Color(it.color || '#5b8cff'), n = { g, color, tex: null };
    n.glow = new T.Mesh(glowGeo, new T.MeshBasicMaterial({ map: glowTex(), color, transparent: true, blending: T.AdditiveBlending, depthWrite: false }));
    n.glow.position.set(0, PY, -0.25); n.glow.scale.set(PW * 1.9, PH * 2.1, 1); g.add(n.glow);
    if (it.type === 'folder') { wall.add(g); nodes[i] = n; return makeFolder(i, n); }
    n.mat = new T.MeshBasicMaterial({ transparent: true, opacity: 0, alphaTest: 0.04, side: T.DoubleSide }); n.face = new T.Mesh(geo, n.mat); n.face.position.y = PY; n.face.userData.i = i; g.add(n.face);
    if (cons) {
      n.base = new T.MeshBasicMaterial({ color: '#141926' }); const p = new T.Mesh(pedestal, n.base); p.position.y = 0.15; g.add(p);
      n.rim = new T.MeshBasicMaterial({ color, side: T.DoubleSide }); const r = new T.Mesh(ring, n.rim); r.position.y = 0.3; g.add(r);
      n.pool = new T.Mesh(glowGeo, new T.MeshBasicMaterial({ map: glowTex(), color, transparent: true, blending: T.AdditiveBlending, depthWrite: false })); n.pool.rotation.x = -Math.PI / 2; n.pool.position.y = 0.02; n.pool.scale.set(5.4, 5.4, 1); g.add(n.pool);
    }
    wall.add(g); nodes[i] = n;
    (cons ? consolePic : it.type === 'clip' ? clipPic : screenPic)(it, W).then((c) => {
      if (dead || nodes[i] !== n) return;
      const t = texture(c); if (it.type === 'clip') { n.color.set(it.color); n.glow.material.color.set(it.color); if (i === cur) box.style.setProperty('--c', it.color); }
      n.tex = t; n.mat.map = t; n.mat.needsUpdate = true; n.born = performance.now();
      if (!lite) { n.mir = new T.Mesh(geo, mirrorMat(t)); n.mir.scale.y = -1; n.mir.position.y = -PY; g.add(n.mir); }
      kick();
    });
    return n;
  }
  function drop(i) {
    const n = nodes[i]; if (!n) return; nodes[i] = null; wall.remove(n.g); n.tex?.dispose(); n.maps?.forEach((m) => m.dispose());
    n.g.traverse((o) => { if (o.material) o.material.dispose(); });
  }

  // floor: dark glass with a pool of the chosen color
  const fade = (() => { const c = document.createElement('canvas'); c.width = c.height = 256; const x = c.getContext('2d'), g = x.createRadialGradient(128, 128, 0, 128, 128, 128); g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.3, 'rgba(255,255,255,.95)'); g.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = g; x.fillRect(0, 0, 256, 256); return new T.CanvasTexture(c); })();
  const floor = new T.Mesh(new T.CircleGeometry(26, 48), new T.MeshBasicMaterial({ color: '#04060d', map: fade, transparent: true, opacity: 0.5, depthWrite: false })); floor.rotation.x = -Math.PI / 2; floor.renderOrder = 1; scene.add(floor);
  const pool = new T.Mesh(glowGeo, new T.MeshBasicMaterial({ map: glowTex(), transparent: true, opacity: 0.4, blending: T.AdditiveBlending, depthWrite: false })); pool.rotation.x = -Math.PI / 2; pool.position.set(0, 0.01, 1.4); pool.scale.set(11, 7, 1); pool.renderOrder = 2; scene.add(pool);
  let dust = null;
  if (!lite && !calm()) {
    const n = 170, p = new Float32Array(n * 3); for (let i = 0; i < n; i++) { p[i * 3] = (Math.random() - 0.5) * 17; p[i * 3 + 1] = Math.random() * 4.6; p[i * 3 + 2] = Math.random() * 7 - 2; }
    const g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(p, 3));
    dust = new T.Points(g, new T.PointsMaterial({ map: glowTex(), size: 0.055, color: '#cfe0ff', transparent: true, opacity: 0.55, blending: T.AdditiveBlending, depthWrite: false })); scene.add(dust);
  }

  let bw = 0, bh = 0, scale = Math.min(devicePixelRatio || 1, lite ? 1.5 : 2);      // (a TV page is 1280 wide on a 1920 screen: 1.5 draws every dot)
  function size() {
    const w = box.clientWidth, h = box.clientHeight; if (!w || !h || (w === bw && h === bh)) return;
    bw = w; bh = h; gl.setPixelRatio(scale); gl.setSize(w, h, false); cam.aspect = w / h;
    dist = (cons ? 5.1 : 4.55) * Math.max(1, 1.25 / cam.aspect); cam.updateProjectionMatrix(); kick();
  }
  const ro = new ResizeObserver(size); ro.observe(box);
  const io = new IntersectionObserver((e) => { seen = e[0].isIntersecting; if (seen) kick(); }); io.observe(box);

  const tint = new T.Color(items[start]?.color || '#5b8cff');
  function place(now) {
    const lo = Math.max(0, Math.floor(at) - SEEN), hi = Math.min(items.length - 1, Math.ceil(at) + SEEN);
    for (let i = 0; i < items.length; i++) {
      if (i < lo || i > hi) { if (nodes[i]) { if (Math.abs(i - at) > SEEN + 4) drop(i); else nodes[i].g.visible = false; } continue; }
      const n = nodes[i] || make(i), d = i - at, a = d * STEP, near = Math.max(0, 1 - Math.abs(d));
      n.g.visible = true;
      n.g.position.set(Math.sin(a) * R, 0, (1 - Math.cos(a)) * R * 0.55 - 1.3 * (1 - near) + 0.35 * near); n.g.rotation.y = -a * 0.92;
      const k = 0.2 + 0.8 * near, on = n.born ? Math.min(1, (now - n.born) / 260) : 0;
      n.mat.opacity = on; n.mat.color.setScalar(0.4 + 0.6 * near);
      n.glow.material.opacity = (cons ? 0.26 : 0.3) * k + 0.14 * near;
      if (n.mir) n.mir.material.uniforms.k.value = 0.5 * k * on;
      const rise = 1 - Math.min(1, (now - began - Math.abs(i - start) * 60) / 420), up = rise > 0 ? rise * rise * rise : 0; n.g.position.y = calm() ? 0 : -up * 1.1;       // everything comes up out of the floor
      if (n.folder) {
        // the one in front opens: its front leans forward and the pictures come up and fan out
        const o = near * near * (3 - 2 * near); n.face.rotation.x = 0.06 + o * 0.52; n.back.material.opacity = on; n.back.material.color.setScalar(0.4 + 0.6 * near);
        if (n.mir) n.mir.rotation.x = -n.face.rotation.x;
        for (const m of n.snaps) { const q = m.userData.k; m.position.x = q * (0.22 + 0.62 * o); m.position.y = 1.12 + o * (0.62 - Math.abs(q) * 0.1) + (calm() ? 0 : Math.sin(now / 1300 + q * 2) * 0.018 * o); m.rotation.z = -q * (0.05 + 0.13 * o); m.material.opacity = Math.min(1, (now - m.userData.born) / 260); m.material.color.setScalar(0.35 + 0.65 * near); }
      }
      if (cons) { n.pool.material.opacity = 0.55 * near; n.rim.color.copy(n.color).multiplyScalar(0.25 + 1.1 * near); n.base.color.copy(n.color).multiplyScalar(0.012 + 0.03 * near); n.face.rotation.y = calm() ? 0 : Math.sin(now / 1500) * 0.16 * near; if (n.mir) n.mir.rotation.y = n.face.rotation.y; n.face.position.y = PY + 0.02 * near; }
    }
    tint.lerp(new T.Color(items[cur].color || '#5b8cff'), 0.12); pool.material.color.copy(tint);
  }

  // ---- drawing: only while something moves on a TV box; gently all the time on a computer ----
  const began = performance.now();
  let last = 0, drawn = 0, slow = 0, moved = 0, level = 0;
  function frame(now) {
    raf = 0; if (dead) return;
    if (!canvas.isConnected) return api.dispose();
    if (document.hidden || !seen) return;
    if (document.body.classList.contains('playing')) { setTimeout(kick, 400); return; }       // a video is on top: leave the machine to it
    const moving = Math.abs(want - at) > 0.002 || !!fly || nodes.some((n) => n && (now - n.born < 300 || now - n.born2 < 300)) || now - began < 900 || now < hover;
    if (!moving && !lite && now - drawn < 32) { raf = requestAnimationFrame(frame); return; }       // idle: half speed is plenty
    const dt = Math.min(100, now - last || 16); last = now; drawn = now;
    at += (want - at) * (1 - Math.exp(-dt / 105)); if (Math.abs(want - at) < 0.002) at = want;
    tiltX += (mx - tiltX) * 0.07; tiltY += (my - tiltY) * 0.07;
    place(now);
    let z = dist + (media ? 1.75 : 1.3), y = cons ? 1.75 : media ? 1.6 : 1.45, look = cons ? 0.82 : media ? 0.78 : 0.66;
    if (fly) { const t = Math.min(1, (now - fly.t) / fly.ms), e = ease(t); z = z + (PH / 2 / Math.tan(cam.fov * Math.PI / 360) * 0.86 + 0.35 - z) * e; y += (PY - y) * e; look += (PY - look) * e; if (t >= 1) { const go = fly.go; fly = null; gl.render(scene, cam); return go(); } }
    cam.position.set(tiltX * 0.55, y - tiltY * 0.22, z); cam.lookAt(tiltX * 0.15, look, 0);
    if (dust) { dust.rotation.y = now / 60000; dust.position.y = Math.sin(now / 5000) * 0.15; }
    gl.render(scene, cam);
    watch(now, moving);
    if (!raf && !dead && (!lite || moving)) raf = requestAnimationFrame(frame);        // (one loop only: watch() may already have asked for the next picture)
  }
  // can this device keep up? First draw it smaller; if it's still slow, say so and go back to the normal look
  let prev = 0;
  function watch(now, moving) {
    const d = now - prev; prev = now; if (!moving || d > 600 || fly) { return; }
    if (++moved < 14) return; slow += d;
    if (moved < 50) return;
    const avg = slow / 36; moved = 8; slow = 0;
    if (avg < 48) return;
    if (level++ < (lite ? 3 : 2)) { scale *= 0.66; bw = 0; size(); } else if (avg > 75 && onSlow && localStorage.getItem('jd.3dforce') !== '1') { api.dispose(); onSlow(); }
  }
  const kick = () => { if (!raf && !dead) { last = performance.now(); raf = requestAnimationFrame(frame); } };

  function select(i, quiet) {
    if (i < 0 || i >= items.length) return; cur = want = i;
    dock.querySelector('.on')?.classList.remove('on'); links[i].classList.add('on');
    title.textContent = items[i].name; sub.textContent = (items[i].sub || '') + (media ? `${items[i].sub ? ' · ' : ''}${i + 1} of ${items.length}` : ''); box.style.setProperty('--c', items[i].color || '#5b8cff');
    const l = links[i], x = l.offsetLeft + l.offsetWidth / 2 - dock.clientWidth / 2; dock.scrollTo({ left: x, behavior: quiet || lite ? 'auto' : 'smooth' });
    if (!quiet) onPick?.(i); kick();
  }
  function go(i) {
    if (fly) return; const it = items[i], leave = () => { if (!it.run) { location.href = it.href; return; } it.run(); setTimeout(() => { box.classList.remove('fly'); kick(); }, 700); };
    if (calm() || !gl) return leave();
    at = want = i; box.classList.add('fly'); fly = { t: performance.now(), ms: lite ? 300 : 460, go: leave }; kick();
    setTimeout(() => { if (fly) { fly = null; leave(); } }, 1200);        // never get stuck in the animation
  }
  links.forEach((l, i) => { l.addEventListener('focus', (e) => { if (i !== cur && e.relatedTarget && !dock.contains(e.relatedTarget) && !e.relatedTarget.closest('.top, #spine') && performance.now() - byPointer > 400) return links[cur].focus({ preventScroll: true }); select(i); }); l.addEventListener('click', (e) => { if (e.ctrlKey || e.metaKey) return; e.preventDefault(); select(i); go(i); }); });

  // (coming back up from the rows below lands on the one that's showing, not on whichever name is nearest: see links' focus)
  dock.addEventListener('pointerdown', () => { byPointer = performance.now(); }, true);
  // Left and Right walk along the stage itself: quick even with a thousand clips. Left on the first one still opens the menu.
  const onDir = (e) => {
    const a = document.activeElement, d = e.detail === 'left' ? -1 : e.detail === 'right' ? 1 : 0;
    if (!d || dead || !dock.contains(a)) return; const t = cur + d; if (t < 0) return; e.preventDefault(); if (t < items.length) links[t].focus({ preventScroll: true });
  };
  document.addEventListener('nav:dir', onDir);
  // mouse and touch on the picture itself
  const ray = new T.Raycaster(), hit = (e) => { const b = canvas.getBoundingClientRect(); ray.setFromCamera(new T.Vector2((e.clientX - b.left) / b.width * 2 - 1, 1 - (e.clientY - b.top) / b.height * 2), cam); const h = ray.intersectObjects(nodes.filter((n) => n?.g.visible).flatMap((n) => (n.folder ? [n.face, n.back, ...n.snaps] : [n.face])))[0]; return h ? h.object.userData.i : -1; };
  let down = null;
  canvas.addEventListener('pointermove', (e) => {
    if (down) { const d = Math.round((down.x - e.clientX) / 130); if (d !== down.d) { down.d = d; select(Math.max(0, Math.min(items.length - 1, down.i + d))); } }
    if (e.pointerType !== 'mouse') return;
    const b = canvas.getBoundingClientRect(); mx = (e.clientX - b.left) / b.width * 2 - 1; my = (e.clientY - b.top) / b.height * 2 - 1; hover = performance.now() + 700; canvas.style.cursor = hit(e) >= 0 ? 'pointer' : ''; kick();
  });
  canvas.addEventListener('pointerleave', () => { mx = my = 0; hover = performance.now() + 700; kick(); });
  canvas.addEventListener('pointerdown', (e) => { down = { x: e.clientX, i: cur, d: 0 }; });
  addEventListener('pointerup', up); function up(e) { const p = down; down = null; if (!p || p.d || e.target !== canvas) return; const i = hit(e); if (i < 0) return; if (i === cur) go(i); else select(i); }
  const vis = () => kick(); document.addEventListener('visibilitychange', vis);
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); if (!dead) { api.dispose(); onSlow?.('lost'); } });

  const api = {
    select, links, step(d) { links[Math.max(0, Math.min(items.length - 1, cur + d))].focus({ preventScroll: true }); },
    info: () => ({ cur, at, level, lite, calls: gl.info.render.calls, textures: gl.info.memory.textures, geometries: gl.info.memory.geometries, idle: !raf }),
    dispose() { if (dead) return; dead = true; cancelAnimationFrame(raf); ro.disconnect(); io.disconnect(); removeEventListener('pointerup', up); document.removeEventListener('nav:dir', onDir); document.removeEventListener('visibilitychange', vis); for (let i = 0; i < nodes.length; i++) drop(i); [geo, flap, backGeo, snapGeo, pedestal, ring, floor.geometry, floor.material, fade, pool.material, dust?.geometry, dust?.material].forEach((x) => x?.dispose()); gl.dispose(); gl.forceContextLoss(); }
  };
  size(); select(start, true);
  return api;
}
