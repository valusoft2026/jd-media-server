// One library per kind: however many movie folders you add, there is one Movies in the menu (same for TV, home videos and photos).
// Older installs could end up with several of a kind: they're joined here once, at start. "Other" libraries keep their own names.
const path = require('path');
const { db } = require('../../core/db');
const config = require('../../core/config');
const NAMES = { movies: 'Movies', tv: 'TV shows', home: 'Home videos', photos: 'Photos' };

function join(log = console.log) {
  const count = db.prepare('SELECT COUNT(*) n FROM media_items WHERE library_id = ?');
  const all = db.prepare('SELECT * FROM media_libraries ORDER BY sort, id').all();
  const groups = Object.keys(NAMES).map((k) => all.filter((l) => l.kind === k)).filter((g) => g.length > 1);
  if (!groups.length) return 0;
  const copy = path.join(config.DATA, `before-joining-libraries-${Date.now()}.db`);
  try { db.exec(`VACUUM INTO '${copy.replace(/'/g, "''")}'`); } catch (e) { log(`[libraries] not joined: couldn't make a safety copy first (${e.message})`); return 0; }
  let joined = 0;
  db.exec('BEGIN');
  try {
    for (const g of groups) {
      const main = [...g].sort((a, b) => count.get(b.id).n - count.get(a.id).n)[0], plain = (n) => /^(movies?|films?|tv|tv shows?|shows|series|home videos?|photos?|pictures)$/i.test(n.trim());
      const name = plain(main.name) ? main.name : (g.find((l) => plain(l.name)) || main).name;
      for (const l of g) {
        // a name you chose yourself ("Kids movies") stays as a tag on its folders, so you can still open just those
        if (!plain(l.name) && l.name !== name) for (const s of db.prepare('SELECT id, tags FROM media_sources WHERE library_id = ?').all(l.id)) {
          let t = []; try { t = JSON.parse(s.tags || '[]'); } catch {}
          if (!t.includes(l.name)) db.prepare('UPDATE media_sources SET tags = ? WHERE id = ?').run(JSON.stringify([...t, l.name]), s.id);
        }
      }
      for (const l of g) {       // (all the names first: moving folders comes after)
        if (l.id === main.id) continue;
        for (const s of db.prepare('SELECT * FROM media_sources WHERE library_id = ?').all(l.id)) {
          const same = db.prepare('SELECT id FROM media_sources WHERE library_id = ? AND path = ?').get(main.id, s.path);
          if (same) { db.prepare('UPDATE media_items SET source_id = ? WHERE source_id = ?').run(same.id, s.id); db.prepare('DELETE FROM media_sources WHERE id = ?').run(s.id); }
          else db.prepare('UPDATE media_sources SET library_id = ? WHERE id = ?').run(main.id, s.id);
        }
        for (const s of db.prepare('SELECT * FROM media_shows WHERE library_id = ?').all(l.id)) {
          const same = db.prepare('SELECT id FROM media_shows WHERE library_id = ? AND folder IS ?').get(main.id, s.folder);
          if (same) { db.prepare('UPDATE media_items SET show_id = ? WHERE show_id = ?').run(same.id, s.id); db.prepare('DELETE FROM media_shows WHERE id = ?').run(s.id); }
          else db.prepare('UPDATE media_shows SET library_id = ? WHERE id = ?').run(main.id, s.id);
        }
        db.prepare('UPDATE media_items SET library_id = ? WHERE library_id = ?').run(main.id, l.id);
        db.prepare('DELETE FROM media_libraries WHERE id = ?').run(l.id);
        joined++;
      }
      db.prepare('UPDATE media_libraries SET name = ? WHERE id = ?').run(name, main.id);
      log(`[libraries] ${g.length} ${NAMES[g[0].kind]} libraries joined into one: ${name}`);
    }
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); log(`[libraries] not joined: ${e.message}`); return 0; }
  return joined;
}
module.exports = { join, single: (kind) => (NAMES[kind] ? db.prepare('SELECT id FROM media_libraries WHERE kind = ? ORDER BY sort, id LIMIT 1').get(kind) : null) };
