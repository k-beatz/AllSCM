// Zeichnet das Notenblatt als SVG und liefert die Geometrie für Cursor und Abspielmarke.
import { GLYPHS } from './glyphs.js';
import { INST, meter, notate } from './core.js';

const HEAD = 1.18; // Breite des Notenkopfs in Linienabständen
const levels = (e) => Math.log2(16 / e.base); // Zahl der Balken: Achtel 1 … 64tel 4
const yOf = (pos) => 4 - pos / 2; // Linienabstände unterhalb der obersten Linie
const n = (v) => Math.round(v * 100) / 100;
const space = (e) => (e.base === 64 ? 7 : 2 + 0.6 * Math.log2(e.len)) + (e.dot ? 0.4 : 0);

function glyph(name, x, y) {
  return `<path transform="translate(${n(x)} ${n(y)})" d="${GLYPHS[name].d}"/>`;
}
const rect = (x, y, w, h) => `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}"/>`;

/** Verteilt Takte auf Zeilen. Zu breite Takte werden an einer Zählzeit umbrochen. */
function breakLines(bars, width, first) {
  const lines = [];
  let line;
  const open = () => { line = { segs: [], w: 0, avail: width - (lines.length ? 2.6 : first) }; lines.push(line); };
  open();
  for (const [index, bar] of bars.entries()) {
    const parts = bar.beats.map((b) => ({ ...b, w: b.events.reduce((s, e) => s + space(e), 0) }));
    const full = parts.reduce((s, b) => s + b.w, 0) + 1.4;
    const put = (beats, w, starts, ends) => {
      if (line.w + w > line.avail && line.segs.length) open();
      line.segs.push({ bar: index, beats, w, starts, ends });
      line.w += w;
    };
    if (full <= width - 2.6) put(parts, full, true, true);
    else parts.forEach((b, i) => put([b], b.w + (i ? 0.2 : 1) + (i === parts.length - 1 ? 0.4 : 0), !i, i === parts.length - 1));
  }
  return lines;
}

function drawEvent(e, x, stemTop) {
  let s = '';
  const notes = e.ins.map((i) => INST[i]).sort((a, b) => a.pos - b.pos);
  let shifted = false;
  let prev = -9;
  for (const ins of notes) {
    shifted = ins.pos - prev === 1 && !shifted;
    prev = ins.pos;
    const hx = x + (shifted ? HEAD - 0.12 : 0);
    s += glyph(ins.head, hx, yOf(ins.pos));
    if (ins.pos >= 10) s += rect(hx - 0.35, -1.08, HEAD + 0.7, 0.16);
    if (e.dot) s += `<circle cx="${n(hx + HEAD + 0.45)}" cy="${n(yOf(ins.pos + (ins.pos % 2 ? 0 : 1)))}" r=".2"/>`;
    if (ins.open) s += `<circle cx="${n(x + HEAD / 2)}" cy="${n(stemTop - 0.75)}" r=".36" fill="none" stroke="currentColor" stroke-width=".15"/>`;
  }
  const bottom = yOf(notes[0].pos) - (notes[0].head === 'x' ? 0.4 : 0.15);
  s += rect(x + HEAD - 0.13, stemTop, 0.13, bottom - stemTop);
  return e.unsure ? `<g class="unsure">${s}</g>` : s;
}

function drawBeams(group, y) {
  let s = '';
  const right = (e) => e.x + HEAD;
  const notes = group.filter((e) => !e.rest);
  const max = Math.max(...notes.map(levels));
  for (let level = 1; level <= max; level++) {
    const top = y + (level - 1) * 0.78;
    // Ab 32teln trennt jede Achtel die unteren Balken, damit man noch zählen kann.
    const joined = (a, b) => {
      if (level === 1) return true;
      if (group.slice(group.indexOf(a) + 1, group.indexOf(b)).some((r) => levels(r) < level)) return false;
      return level < 3 || Math.floor((a.t - group.beat) / 8) === Math.floor((b.t - group.beat) / 8);
    };
    for (let i = 0; i < notes.length; i++) {
      if (levels(notes[i]) < level) continue;
      let j = i;
      while (j + 1 < notes.length && levels(notes[j + 1]) >= level && joined(notes[j], notes[j + 1])) j++;
      if (j > i) s += rect(right(notes[i]) - 0.13, top, right(notes[j]) - right(notes[i]) + 0.13, 0.5);
      else s += i ? rect(right(notes[i]) - 1.1, top, 1.1, 0.5) : rect(right(notes[i]) - 0.13, top, 1.1, 0.5);
      i = j;
    }
  }
  return s;
}

const topOf = (e) => Math.min(...e.ins.map((i) => yOf(INST[i].pos)));
const stemLength = (lv) => 3.3 + Math.max(0, lv - 2) * 0.8;

/** Zerlegt eine Zählzeit in Balkengruppen und legt die Halslängen fest. */
function groupBeat(beat) {
  const groups = [];
  let cur = [];
  const flush = () => {
    while (cur.length && cur[0].rest) cur.shift();
    while (cur.length && cur[cur.length - 1].rest) cur.pop();
    if (cur.length) { cur.beat = beat.t; groups.push(cur); }
    cur = [];
  };
  for (const e of beat.events) {
    if (e.base >= 16) { flush(); cur = [e]; flush(); } else cur.push(e);
  }
  flush();
  for (const g of groups) {
    const notes = g.filter((e) => !e.rest);
    g.y = Math.min(...notes.map(topOf)) - stemLength(Math.max(...notes.map(levels)));
    for (const e of notes) e.stem = g.y;
  }
  return groups;
}

/**
 * @returns {{svg: string, width: number, height: number, lines: Array}} Geometrie in Pixeln.
 * lines[].segs[] = { bar, x0, x1, t0, t1, anchors: [[zeit, x], …] }
 */
export function engrave(song, widthPx, sp) {
  const width = widthPx / sp;
  const m = meter(song);
  const wide = m.num > 9 ? 3.6 : 2;
  const bars = notate(song);
  const lines = breakLines(bars, width, 2.6 + wide + 0.6);
  let y = 0.6;
  let out = '';
  const geo = [];

  lines.forEach((line, li) => {
    for (const seg of line.segs) for (const b of seg.beats) b.groups = groupBeat(b);
    const tops = line.segs.flatMap((s) => s.beats.flatMap((b) => b.groups.flatMap((g) =>
      g.y - (g.some((e) => e.ins?.includes('ho')) ? 1.3 : 0))));
    const above = Math.max(2.2, -Math.min(0, ...tops) + 0.5);
    y += above;
    const last = li === lines.length - 1;
    const natural = width - line.avail + line.w;
    const stretch = Math.min(last ? 1.35 : 9, (line.avail - 0.2) / line.w);
    const end = last ? Math.min(width - 0.1, natural - line.w + line.w * stretch) : width - 0.1;
    let s = '';
    for (let k = 0; k < 5; k++) s += rect(0, k - 0.06, end, 0.12);
    s += glyph('clef', 0.6, 2);
    let x = 2.6;
    if (!li) {
      const digits = (v, dy) => {
        const str = String(v);
        const w = [...str].reduce((a, c) => a + GLYPHS['t' + c].w, 0);
        let dx = x + (wide - w) / 2;
        for (const c of str) { s += glyph('t' + c, dx, dy); dx += GLYPHS['t' + c].w; }
      };
      digits(m.num, 1);
      digits(m.den, 3);
      x += wide + 0.6;
    }
    s += `<text x="0" y="-1.1" font-size="1.45">${line.segs[0].bar + 1}</text>`;
    const g = { y: y * sp, top: (y - above) * sp, segs: [] };
    for (const seg of line.segs) {
      const x0 = x;
      const w = seg.w * stretch;
      const lead = seg.starts ? 1 : 0.2;
      const content = seg.beats.reduce((a, b) => a + b.w, 0);
      const f = (w - lead - 0.2) / content;
      const anchors = [];
      let ex = x + lead;
      for (const b of seg.beats) {
        for (const e of b.events) {
          e.x = ex;
          anchors.push([e.t, (e.base === 64 ? x + lead : ex + HEAD / 2) * sp]);
          if (e.rest) {
            const name = 'r' + 64 / e.base;
            const rx = e.base === 64 ? x + w / 2 - 0.55 : ex;
            s += glyph(name, rx, e.base === 64 ? 1 : 2);
            if (e.dot) s += `<circle cx="${n(rx + 1.5)}" cy="1.5" r=".2"/>`;
          }
          ex += space(e) * f;
        }
        for (const gr of b.groups) {
          for (const e of gr) if (!e.rest) s += drawEvent(e, e.x, e.stem);
          if (gr.length > 1) s += drawBeams(gr, gr.y);
          else if (gr[0].base < 16) s += glyph('f' + 64 / gr[0].base, gr[0].x + HEAD - 0.13, gr.y);
        }
      }
      x += w;
      const t1 = seg.beats[seg.beats.length - 1].t + seg.beats[seg.beats.length - 1].len;
      if (seg.ends) {
        if (seg.bar === bars.length - 1) s += rect(end - 1, 0, 0.16, 4) + rect(end - 0.5, 0, 0.5, 4);
        else s += rect(Math.min(x, end) - 0.16, 0, 0.16, 4);
      }
      g.segs.push({ bar: seg.bar, x0: x0 * sp, x1: x * sp, t0: seg.beats[0].t, t1, anchors: [...anchors, [t1, x * sp]] });
    }
    g.height = 4 * sp;
    out += `<g transform="translate(0 ${n(y)})">${s}</g>`;
    y += 4 + 1.9;
    g.bottom = y * sp;
    geo.push(g);
  });
  const height = y + 0.6;
  return {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${n(widthPx)}" height="${n(height * sp)}" viewBox="0 0 ${n(width)} ${n(height)}" fill="currentColor" role="img">${out}</svg>`,
    width: widthPx, height: height * sp, lines: geo,
  };
}

/** Zeitpunkt → Stelle auf dem Blatt. */
export function locate(geo, t) {
  for (const line of geo.lines) for (const s of line.segs) {
    if (t < s.t0 || t >= s.t1) continue;
    let k = 0;
    while (s.anchors[k + 1][0] <= t) k++;
    const [[a, xa], [b, xb]] = [s.anchors[k], s.anchors[k + 1]];
    return { line, seg: s, x: xa + ((t - a) / (b - a)) * (xb - xa) };
  }
  const line = geo.lines[geo.lines.length - 1];
  const seg = line.segs[line.segs.length - 1];
  return { line, seg, x: seg.x1 };
}

/** Stelle auf dem Blatt → Zeitpunkt. Nahe an einer Note rastet die Stelle auf ihr ein. */
export function timeAt(geo, x, y) {
  const line = geo.lines.find((l) => y < l.bottom) ?? geo.lines[geo.lines.length - 1];
  const s = line.segs.find((g) => x < g.x1) ?? line.segs[line.segs.length - 1];
  const near = s.anchors.slice(0, -1).map(([t, ax]) => [Math.abs(ax - x), t]).sort((a, b) => a[0] - b[0])[0];
  if (near[0] < 11 || x < s.anchors[0][1]) return { t: near[1], exact: true };
  let k = 0;
  while (k < s.anchors.length - 2 && s.anchors[k + 1][1] <= x) k++;
  const [[a, xa], [b, xb]] = [s.anchors[k], s.anchors[k + 1]];
  return { t: Math.min(s.t1 - 1, a + ((x - xa) / (xb - xa)) * (b - a)), exact: false };
}
