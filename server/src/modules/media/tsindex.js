// Watching a recording that is still being made: reads along with the growing .ts file and notes where each
// few-second piece starts (always on a full picture), so players can start anywhere and skip through it.
const fs = require('fs');
const PK = 188, WRAP = 2 ** 33, VIDEO = new Set([0x01, 0x02, 0x10, 0x1b, 0x20, 0x24, 0x33, 0xd1, 0xea]);
const PIECE = 4;                      // seconds, or as soon after that as the next full picture comes

class TsIndex {
  constructor(file) { this.file = file; this.pos = 0; this.pat = null; this.pmt = null; this.pmtPid = -1; this.pid = -1; this.video = false; this.segs = []; this.start = null; this.last = null; this.over = false; this.busy = null; }
  secs() { return this.segs.reduce((n, s) => n + s.dur, 0); }
  /** Read whatever was added since last time. */
  read() { return (this.busy = this.busy || this._read().finally(() => { this.busy = null; })); }
  async _read() {
    if (this.over) return;
    let h; try { h = await fs.promises.open(this.file, 'r'); } catch { return; }
    try {
      const size = (await h.stat()).size, buf = Buffer.allocUnsafe(PK * 20000);
      while (size - this.pos >= PK) {
        const { bytesRead } = await h.read(buf, 0, Math.min(buf.length, Math.floor((size - this.pos) / PK) * PK), this.pos);
        const n = Math.floor(bytesRead / PK) * PK; if (!n) break;
        for (let i = 0; i < n; i += PK) this.packet(buf, i, this.pos + i);
        this.pos += n;
      }
    } finally { await h.close(); }
  }
  /** The file won't grow any more: the last piece ends where the file does. */
  async end() { await this.read(); if (!this.over) { this.over = true; if (this.start && this.pos > this.start.off) this.cut(this.pos, this.last); } }
  packet(b, i, at) {
    if (b[i] !== 0x47) return;
    const pusi = b[i + 1] & 0x40; if (!pusi) return;
    const pid = ((b[i + 1] & 0x1f) << 8) | b[i + 2], af = b[i + 3] & 0x20, afl = af ? b[i + 4] : 0;
    if (!(b[i + 3] & 0x10)) return;
    let p = i + 4 + (af ? 1 + afl : 0); const e = i + PK; if (p >= e - 14) return;
    if (pid === 0) { if (!this.pat) { p += 1 + b[p] + 8; this.pmtPid = ((b[p + 2] & 0x1f) << 8) | b[p + 3]; this.pat = Buffer.from(b.subarray(i, e)); } return; }
    if (pid === this.pmtPid) {
      if (this.pmt) return;
      p += 1 + b[p]; const stop = Math.min(e, p + 3 + (((b[p + 1] & 0x0f) << 8) | b[p + 2]) - 4);
      let first = -1;
      for (let q = p + 12 + (((b[p + 10] & 0x0f) << 8) | b[p + 11]); q + 5 <= stop; q += 5 + (((b[q + 3] & 0x0f) << 8) | b[q + 4])) {
        const es = ((b[q + 1] & 0x1f) << 8) | b[q + 2]; if (first < 0) first = es;
        if (VIDEO.has(b[q])) { this.pid = es; this.video = true; break; }
      }
      if (this.pid < 0) this.pid = first;
      this.pmt = Buffer.from(b.subarray(i, e)); return;
    }
    if (pid !== this.pid || b[p] || b[p + 1] || b[p + 2] !== 1 || !(b[p + 7] & 0x80)) return;
    const pts = ((b[p + 9] >> 1) & 7) * 2 ** 30 + (b[p + 10] << 22) + ((b[p + 11] >> 1) << 15) + (b[p + 12] << 7) + (b[p + 13] >> 1);
    const key = !this.video || (af && afl > 0 && (b[i + 5] & 0x40));
    // an ad (or the show after it) can come in another picture format: players need a fresh start there
    const f = key && this.video ? format(b, p + 9 + b[p + 8], e) : null, other = !!(f && this.fmt && f !== this.fmt);
    if (f) this.fmt = f;
    if (key) {
      if (!this.start) this.start = { off: at, pts };
      else { const d = this.since(pts); if (other || d < 0 || d > 120) { this.cut(at, d >= 0 && d <= 120 ? pts : this.last); this.start = { off: at, pts, disc: true }; } else if (d >= PIECE) { this.cut(at, pts); this.start = { off: at, pts }; } }
    }
    if (this.start && (this.last === null || this.since(pts) >= 0 && this.since(pts) <= 120)) this.last = pts;
  }
  since(pts) { let d = pts - this.start.pts; if (d < -WRAP / 2) d += WRAP; if (d > WRAP / 2) d -= WRAP; return d / 90000; }
  cut(to, pts) { const d = pts === null ? 0 : this.since(pts); if (to > this.start.off) this.segs.push({ off: this.start.off, len: to - this.start.off, dur: Math.max(0.1, d > 0 && d <= 120 ? d : 0.1), disc: !!this.start.disc }); this.last = null; }
}

/** The picture settings (SPS) at the start of a full picture, as text to compare. */
function format(b, i, e) {
  for (; i < e - 5; i++) if (!b[i] && !b[i + 1] && b[i + 2] === 1 && ((b[i + 3] & 0x9f) === 7 || ((b[i + 3] >> 1) & 0x3f) === 33 && b[i + 4] === 1)) {
    let z = i + 4; while (z < e - 3 && !(b[z] === 0 && b[z + 1] === 0 && b[z + 2] <= 1)) z++;
    return b.toString('latin1', i + 3, z);
  }
  return null;
}

/** The list a player reads: grows while recording, closed when it's done. */
function playlist(parts, over) {
  let max = 6; const out = [];
  parts.forEach((x, n) => x.segs.forEach((s, i) => {
    max = Math.max(max, Math.round(s.dur));
    if (s.disc || (n && !i)) out.push('#EXT-X-DISCONTINUITY');
    out.push(`#EXTINF:${s.dur.toFixed(3)},`, `seg/${n}/${i}.ts`);
  }));
  return ['#EXTM3U', '#EXT-X-VERSION:3', '#EXT-X-INDEPENDENT-SEGMENTS', `#EXT-X-TARGETDURATION:${max}`, '#EXT-X-MEDIA-SEQUENCE:0', '#EXT-X-PLAYLIST-TYPE:EVENT', '#EXT-X-START:TIME-OFFSET=0', ...out, ...(over ? ['#EXT-X-ENDLIST'] : [])].join('\n') + '\n';
}
module.exports = { TsIndex, playlist };
