const fs = require('fs');
const path = require('path');

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function wrap(text, max) {
  const words = text.split(/\s+/), lines = [];
  let line = '';
  for (const w of words) {
    if ((line + ' ' + w).trim().length > max && line) { lines.push(line); line = w; } else line = (line + ' ' + w).trim();
  }
  if (line) lines.push(line);
  return lines.slice(0, 4);
}

// A good-looking cover when there's no artwork: system colour, title, maker strip.
function generated(game, sys) {
  const c = (sys && sys.color) || '#334155';
  const lines = wrap(game.title, 14);
  const fs0 = lines.length > 3 ? 30 : 36;
  const y0 = 300 - (lines.length - 1) * fs0 * 0.6;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 420" width="300" height="420">
<defs><linearGradient id="g" x1="0" y1="0" x2="0.6" y2="1"><stop offset="0" stop-color="${c}"/><stop offset="1" stop-color="#05060a"/></linearGradient>
<radialGradient id="h" cx="0.25" cy="0.1" r="0.8"><stop offset="0" stop-color="#fff" stop-opacity=".28"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient></defs>
<rect width="300" height="420" rx="18" fill="url(#g)"/><rect width="300" height="420" rx="18" fill="url(#h)"/>
<rect x="0" y="0" width="300" height="46" fill="#000" opacity=".28"/>
<text x="18" y="30" font-family="Inter,Segoe UI,Arial,sans-serif" font-size="15" font-weight="700" letter-spacing="2" fill="#fff" opacity=".85">${esc((sys ? sys.name : '').toUpperCase())}</text>
${lines.map((l, i) => `<text x="18" y="${y0 + i * fs0 * 1.12}" font-family="Space Grotesk,Inter,Arial,sans-serif" font-size="${fs0}" font-weight="700" fill="#fff">${esc(l)}</text>`).join('\n')}
${game.region ? `<text x="18" y="398" font-family="Inter,Arial,sans-serif" font-size="14" fill="#fff" opacity=".7">${esc(game.region)}</text>` : ''}
</svg>`;
}

module.exports = { generated };
