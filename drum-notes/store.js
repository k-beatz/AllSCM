// Speichert Stücke auf dem Gerät. Läuft die App als Claude-Artifact, werden sie zusätzlich
// im privaten Bereich des Nutzers gesichert; die jeweils neuere Fassung gewinnt.
const KEY = 'drumnotes.songs';
const PREFS = 'drumnotes.prefs';

const read = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } };
const write = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; } };

export const all = read(KEY, {}); // id → Stück; gelöschte bleiben als { id, deleted, updated } stehen
export const prefs = { grid: 8, surface: 'one', loop: 'off', lead: 2, ins: 'sn', tab: 'tap', value: 16, dot: false, metro: true, countIn: true, drums: 0.9, click: 0.7, offset: 0, current: null, ...read(PREFS, {}) };
export const savePrefs = () => write(PREFS, prefs);
export const songs = () => Object.values(all).filter((s) => !s.deleted).sort((a, b) => b.updated - a.updated);

let remote = null;
const queue = new Set();
let busy = false;

async function flush() {
  if (busy || !remote) return;
  busy = true;
  while (queue.size) {
    const [id] = queue;
    queue.delete(id);
    try { await remote.doc(id).set(JSON.parse(JSON.stringify(all[id]))); } catch (e) {
      console.warn('Sichern fehlgeschlagen', e);
      queue.add(id);
      break; // beim nächsten Speichern erneut versuchen
    }
  }
  busy = false;
}

export function save(song) {
  song.updated = Date.now();
  all[song.id] = song;
  queue.add(song.id);
  flush();
  return write(KEY, all);
}
export function remove(id) {
  all[id] = { id, deleted: true, updated: Date.now() };
  queue.add(id);
  flush();
  return write(KEY, all);
}

/** Verbindet die Sicherung, falls vorhanden. onChange(ids) meldet von dort geladene Stücke. */
export async function connect(onChange) {
  try { navigator.storage?.persist?.(); } catch { /* optional */ }
  if (!window.claude?.use) return;
  try {
    const [db, user] = await Promise.all([window.claude.use('db'), window.claude.use('user')]);
    const me = db && user && await user.id();
    if (!me) return;
    const col = db.collection(`data/users/${me}`);
    const snap = await col.get();
    if (snap.metadata?.fromCache) return;
    const changed = [];
    const seen = new Map();
    for (const d of snap.docs) {
      const s = JSON.parse(JSON.stringify(d.data()));
      if (!s?.id) continue;
      seen.set(s.id, s.updated);
      if (!all[s.id] || all[s.id].updated < s.updated) { all[s.id] = s; changed.push(s.id); }
    }
    remote = { doc: (id) => db.doc(`data/users/${me}/${id}`) };
    for (const s of Object.values(all)) if ((seen.get(s.id) ?? 0) < s.updated) queue.add(s.id);
    if (changed.length) { write(KEY, all); onChange(changed); }
    flush();
  } catch (e) { console.warn('Keine Sicherung verfügbar', e); }
}
