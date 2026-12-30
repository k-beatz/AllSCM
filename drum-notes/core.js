// Datenmodell und Notationslogik, ohne Browser-Abhängigkeiten.
// Zeiteinheit überall: 1/64-Note. Eine Viertel ist also 16 Einheiten lang.
// Ein Schlag: { t: Zeit, i: Instrument, d?: geschriebener Notenwert, u?: 1 = vom Mikrofon unsicher erkannt }
// Frei (ohne Raster) eingespielte Schläge haben Kommazahlen als Zeitpunkt.

/** pos: Höhe im System in halben Linienabständen, 0 = unterste Linie, 8 = oberste. */
export const INSTRUMENTS = [
  { id: 'bd', name: 'Bassdrum', short: 'Bass', pos: 1, head: 'black' },
  { id: 'sn', name: 'Snare', short: 'Snare', pos: 5, head: 'black' },
  { id: 'hc', name: 'Hi-Hat geschlossen', short: 'Hi-Hat zu', pos: 9, head: 'x' },
  { id: 'ho', name: 'Hi-Hat offen', short: 'Hi-Hat offen', pos: 9, head: 'x', open: true },
  { id: 'rd', name: 'Ride', short: 'Ride', pos: 8, head: 'x' },
  { id: 'cr', name: 'Crash', short: 'Crash', pos: 10, head: 'x' },
  { id: 'th', name: 'Tom hoch', short: 'Tom hoch', pos: 7, head: 'black' },
  { id: 'tm', name: 'Tom mittel', short: 'Tom mittel', pos: 6, head: 'black' },
  { id: 'tl', name: 'Standtom', short: 'Standtom', pos: 3, head: 'black' },
  { id: 'cs', name: 'Rimclick', short: 'Rimclick', pos: 5, head: 'x' },
  { id: 'hp', name: 'Hi-Hat Fuß', short: 'Hi-Hat Fuß', pos: -1, head: 'x' },
];
export const INST = Object.fromEntries(INSTRUMENTS.map((i) => [i.id, i]));
// Teilen sich einen Platz im System, können also nicht gleichzeitig klingen.
const EXCLUSIVE = { hc: 'ho', ho: 'hc', sn: 'cs', cs: 'sn' };

export const TIME_SIGNATURES = ['2/4', '3/4', '4/4', '5/4', '6/4', '7/4', '3/8', '5/8', '6/8', '7/8', '9/8', '12/8'];
export const MAX_BARS = 400;

const METERS = Object.fromEntries(TIME_SIGNATURES.map((name) => {
  const [num, den] = name.split('/').map(Number);
  const special = { '5/8': [24, 16], '7/8': [16, 16, 24] }[name];
  const beats = special ?? (den === 4 ? Array(num).fill(16) : Array(num / 3).fill(24));
  // pulse: Länge, auf die sich die BPM-Angabe bezieht. click: Abstand der Metronomschläge.
  const pulse = den === 4 ? 16 : special ? 8 : 24;
  return [name, { name, num, den, beats, len: beats.reduce((a, b) => a + b, 0), pulse, click: den === 4 ? 16 : 8 }];
}));
export const meter = (song) => METERS[song.sig];

export function newSong(name = 'Neues Stück') {
  return { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 7), name, sig: '4/4', bpm: 90, bars: 2, hits: [], updated: Date.now() };
}

export const songLength = (song) => song.bars * meter(song).len;
/** Dauer einer 1/64 in Sekunden. */
export const unitSeconds = (song) => 60 / song.bpm / meter(song).pulse;

/** Rückt einen Zeitpunkt auf das Raster (4, 8, 16, 32, 64). grid 0 = Raster aus. */
export function quantize(song, t, grid) {
  if (!grid) return Math.round(t * 100) / 100;
  const { len } = meter(song);
  const step = 64 / grid;
  const bar = Math.floor(t / len);
  const local = t - bar * len;
  const q = Math.round(local / step) * step;
  // Passt das Raster nicht glatt in den Takt (z. B. 7/8), ist auch der nächste Taktanfang ein Ziel.
  const snapped = q >= len || len - local < Math.abs(local - q) ? len : q;
  return bar * len + snapped;
}

export function findHit(song, i, t) {
  return song.hits.findIndex((h) => h.i === i && Math.abs(h.t - t) < 0.75);
}

/** Setzt einen Schlag. d (optional) ist der geschriebene Notenwert. */
export function putHit(song, i, t, d) {
  const same = findHit(song, i, t);
  if (same >= 0) song.hits.splice(same, 1);
  const rival = EXCLUSIVE[i] ? findHit(song, EXCLUSIVE[i], t) : -1;
  if (rival >= 0) song.hits.splice(rival, 1);
  song.hits.push(d ? { t, i, d } : { t, i });
  song.hits.sort((a, b) => a.t - b.t);
}

export function clearRange(song, from, to) {
  song.hits = song.hits.filter((h) => h.t < from || h.t >= to);
}

export function deleteBar(song, bar) {
  const { len } = meter(song);
  clearRange(song, bar * len, (bar + 1) * len);
  if (song.bars === 1) return;
  for (const h of song.hits) if (h.t >= bar * len) h.t -= len;
  song.bars--;
}

export function insertBar(song, after, copy) {
  if (song.bars >= MAX_BARS) return false;
  const { len } = meter(song);
  const at = (after + 1) * len;
  const copies = copy ? song.hits.filter((h) => h.t >= at - len && h.t < at).map((h) => ({ ...h, t: h.t + len })) : [];
  for (const h of song.hits) if (h.t >= at) h.t += len;
  song.hits = [...song.hits, ...copies].sort((a, b) => a.t - b.t);
  song.bars++;
  return true;
}

/** Wechselt die Taktart; die Schläge behalten ihre Zeit, die Taktstriche wandern. */
export function setSignature(song, sig) {
  song.sig = sig;
  const last = song.hits.length ? song.hits[song.hits.length - 1].t : 0;
  song.bars = Math.max(Math.min(song.bars, MAX_BARS), Math.floor(last / meter(song).len) + 1);
}

/**
 * Lesbare Positionen für alle Schläge. Schläge auf dem Raster bleiben, wo sie sind.
 * Für freie Schläge wird je Zählzeit das gröbste Raster gewählt, das zum Gespielten passt.
 */
export function displayPositions(song) {
  const { beats } = meter(song);
  const tolerance = Math.min(1.9, Math.max(0.6, 0.035 / unitSeconds(song)));
  const total = songLength(song);
  const out = new Map();
  let i = 0;
  let start = 0;
  for (let b = 0; start < total; b++) {
    const len = beats[b % beats.length];
    const end = start + len;
    const group = [];
    // Knapp vor der nächsten Zählzeit gespielt heißt: die nächste Zählzeit war gemeint.
    while (i < song.hits.length) {
      const h = song.hits[i];
      const early = !Number.isInteger(h.t) && end - h.t <= tolerance && end < total;
      if (h.t >= end || early) break;
      group.push(h);
      i++;
    }
    if (group.some((h) => !Number.isInteger(h.t))) {
      const steps = len === 24 ? [8, 4, 2, 1] : [16, 8, 4, 2, 1];
      for (const step of steps) {
        const pos = group.map((h) => start + Math.min(len - step, Math.max(0, Math.round((h.t - start) / step) * step)));
        const fits = group.every((h, k) => Math.abs(h.t - pos[k]) <= tolerance);
        const unique = new Set(group.map((h, k) => h.i + pos[k])).size === group.length;
        if (step === 1 || (fits && unique)) {
          group.forEach((h, k) => out.set(h, pos[k]));
          break;
        }
      }
    } else for (const h of group) out.set(h, h.t);
    start = end;
  }
  return out;
}

const VALUES = [[24, 16, 1], [16, 16, 0], [12, 8, 1], [8, 8, 0], [6, 4, 1], [4, 4, 0], [3, 2, 1], [2, 2, 0], [1, 1, 0]];

function pushRests(out, p, end, start) {
  while (p < end) {
    let v = 16;
    while (v > end - p || (p - start) % v) v /= 2;
    out.push({ t: p, len: v, base: v, dot: 0, rest: true });
    p += v;
  }
}

/**
 * Übersetzt das Stück in Noten und Pausen.
 * Ergebnis: Takte → Zählzeiten → Ereignisse { t, len, base, dot, rest, ins }.
 * Ein Schlag gilt bis zum nächsten Schlag, höchstens bis zum Ende der Zählzeit.
 */
export function notate(song) {
  const m = meter(song);
  const pos = displayPositions(song);
  const onsets = new Map();
  for (const h of song.hits) {
    const p = pos.get(h);
    const o = onsets.get(p) ?? { t: p, ins: new Set(), d: 0 };
    o.ins.add(h.i);
    if (h.u) o.unsure = true;
    o.d = Math.max(o.d, h.d ?? Infinity);
    onsets.set(p, o);
  }
  const sorted = [...onsets.values()].sort((a, b) => a.t - b.t);
  let k = 0;
  const bars = [];
  for (let bar = 0; bar < song.bars; bar++) {
    let start = bar * m.len;
    const beats = [];
    for (const len of m.beats) {
      const end = start + len;
      const events = [];
      const mine = [];
      while (k < sorted.length && sorted[k].t < end) mine.push(sorted[k++]);
      if (!mine.length) events.push({ t: start, len, base: 16, dot: len === 24 ? 1 : 0, rest: true });
      else {
        pushRests(events, start, mine[0].t, start);
        mine.forEach((o, n) => {
          const next = mine[n + 1]?.t ?? end;
          const max = Math.min(o.d, next - o.t);
          const [vLen, base, dot] = VALUES.find(([l, b]) => l <= max && (o.t - start) % Math.max(1, b / 2) === 0) ?? VALUES[VALUES.length - 1];
          events.push({ t: o.t, len: vLen, base, dot, rest: false, ins: [...o.ins], unsure: !!o.unsure });
          pushRests(events, o.t + vLen, next, start);
        });
      }
      beats.push({ t: start, len, events });
      start = end;
    }
    const empty = beats.every((b) => b.events[0].rest && b.events.length === 1);
    if (empty) bars.push({ t: bar * m.len, len: m.len, empty, beats: [{ t: bar * m.len, len: m.len, events: [{ t: bar * m.len, len: m.len, base: 64, dot: 0, rest: true }] }] });
    else {
      if (song.sig === '4/4') {
        for (const b of [2, 0]) {
          const [x, y] = [beats[b], beats[b + 1]];
          if (x.events[0].rest && x.events.length === 1 && y.events[0].rest && y.events.length === 1) {
            beats.splice(b, 2, { t: x.t, len: 32, events: [{ t: x.t, len: 32, base: 32, dot: 0, rest: true }] });
          }
        }
      }
      bars.push({ t: bar * m.len, len: m.len, empty, beats });
    }
  }
  return bars;
}
