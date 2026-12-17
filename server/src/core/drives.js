// Drives the server can see: every real disk / USB drive / NAS share mounted on it, for the
// folder browsers. In Docker the whole server is visible read-only under /host.
const fs = require('fs');
const FS = /^(ext[234]|xfs|btrfs|zfs|ntfs3?|fuseblk|exfat|vfat|hfsplus|apfs|cifs|smb3|nfs4?|f2fs|bcachefs)$/;
const SKIP = /^\/(proc|sys|dev|run|boot|snap|var\/lib\/docker|etc)(\/|$)|^\/host\/(proc|sys|dev|run|boot|snap|var\/lib|etc)(\/|$)/;
function drives(roots) {
  let lines = [];
  try { lines = fs.readFileSync('/proc/mounts', 'utf8').split('\n'); } catch { return []; }
  const seen = new Set(), out = [];
  for (const l of lines) {
    const [dev, mp0, type] = l.split(' ');
    if (!mp0 || !FS.test(type || '')) continue;
    const mp = mp0.replace(/\\040/g, ' ');
    const name = mp.replace(/^\/host(?=\/)/, '');
    if (SKIP.test(mp) || mp === '/' || mp === '/host' || seen.has(name) || ['/data', '/games', '/jdmedia', '/app'].includes(mp)) continue;
    if (!roots.some((r) => mp === r || mp.startsWith(r + '/'))) continue;
    seen.add(name);
    // network shares aren't measured: a slow or switched-off NAS would freeze the folder picker for everyone
    const network = /cifs|smb|nfs/.test(type);
    let size = 0, free = 0;
    if (!network) { try { const s = fs.statfsSync(mp); size = s.blocks * s.bsize; free = s.bavail * s.bsize; } catch {} if (size < 1e9) continue; }
    out.push({ name, path: network ? mp : fs.existsSync(name) && name !== mp ? name : mp, drive: true, size, free, type, network });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}
module.exports = { drives };
