// Schlagerkennung aus Mikrofonton, ohne Browser-Abhängigkeiten.
// 1. Anschläge finden: plötzlicher Pegelanstieg über viele Frequenzbänder.
// 2. Zuordnen: Aus dem Einlernen ist bekannt, wie jedes Instrument klingt (Bänder × drei Zeitabschnitte).
//    Für jeden Anschlag wird die Kombination gesucht, deren Summe dem Gehörten am nächsten kommt.

const BANDS = 24;
const N = 1024; // FFT-Länge
const HOP = 256;
const SEGMENTS = [[1, 4], [5, 9], [10, 15]]; // Zeitfenster nach dem Anschlag, in Schritten von HOP
const SPAN = 15;
const DIM = BANDS * SEGMENTS.length;

export const TUNING = {
  rise: 3.3, // nötiger mittlerer Anstieg in dB
  over: 1.7, // nötiges Vielfaches des Anstiegs der letzten Zehntelsekunde
  extra: 0.15, // Aufpreis je zusätzlichem Instrument in dB
  unsure: 0.2, // Abstand zur zweitbesten Deutung, unter dem ein Schlag als unsicher gilt
  faint: -14, // leiser als gelernt in dB: Nachklingen oder Nebengeräusch, kein Schlag
  prior: 0.06, // Abzug je dB, den ein Schlag weit von der gelernten Lautstärke liegt
  misfit: 7.5, // Abweichung in dB, ab der der Klang zu nichts Gelerntem passt
};

function makeFft() {
  const cos = new Float64Array(N / 2);
  const sin = new Float64Array(N / 2);
  for (let i = 0; i < N / 2; i++) { cos[i] = Math.cos((2 * Math.PI * i) / N); sin[i] = -Math.sin((2 * Math.PI * i) / N); }
  const rev = new Uint16Array(N);
  for (let i = 0; i < N; i++) rev[i] = (rev[i >> 1] >> 1) | (i & 1 ? N >> 1 : 0);
  return (re, im) => {
    for (let i = 0; i < N; i++) if (rev[i] > i) { const t = re[i]; re[i] = re[rev[i]]; re[rev[i]] = t; }
    im.fill(0);
    for (let size = 2; size <= N; size *= 2) {
      const half = size / 2;
      const step = N / size;
      for (let s = 0; s < N; s += size) for (let k = 0; k < half; k++) {
        const a = s + k;
        const b = a + half;
        const c = cos[k * step];
        const d = sin[k * step];
        const x = re[b] * c - im[b] * d;
        const y = re[b] * d + im[b] * c;
        re[b] = re[a] - x; im[b] = im[a] - y;
        re[a] += x; im[a] += y;
      }
    }
  };
}

const dB = (p) => 10 * Math.log10(p);

/**
 * Nimmt fortlaufend Ton entgegen und meldet Anschläge.
 * onHit({ frame, x, noise, level }): frame = Zeitpunkt in Samples, x = Klangbild, noise = Störpegel dazu.
 */
export class Listener {
  constructor(sampleRate, onHit, { floor, minGap = 0.045, gate = 0 } = {}) {
    this.rate = sampleRate;
    this.onHit = onHit;
    this.gap = Math.max(4, Math.round((minGap * sampleRate) / HOP));
    this.gate = gate;
    this.fft = makeFft();
    this.window = Float64Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * (i + 0.5)) / N));
    this.ring = new Float64Array(N);
    this.fill = 0;
    this.re = new Float64Array(N);
    this.im = new Float64Array(N);
    const edges = Array.from({ length: BANDS + 1 }, (_, i) => 45 * (15000 / 45) ** (i / BANDS));
    this.bins = [];
    let from = 1;
    for (let b = 0; b < BANDS; b++) {
      const to = Math.max(from + 1, Math.round((edges[b + 1] * N) / sampleRate));
      this.bins.push([from, Math.min(to, N / 2)]);
      from = to;
    }
    this.history = []; // Bandleistungen der letzten Schritte
    this.rises = [];
    this.index = 0; // Nummer des Schritts, der als Nächstes kommt
    this.floor = floor ?? null;
    this.quiet = [];
    this.last = -1e9;
    this.pending = null;
    this.level = 0;
  }

  push(samples, startFrame) {
    // Nach einer Lücke im Datenstrom zählt der neue Zeitstempel.
    this.origin = startFrame - this.fill - this.index * HOP;
    for (let i = 0; i < samples.length; i++) {
      this.ring[N - HOP + this.fill] = samples[i];
      if (++this.fill === HOP) { this.step(); this.fill = 0; this.ring.copyWithin(0, HOP); }
    }
  }

  step() {
    const { re, im, ring } = this;
    let sum = 0;
    for (let i = 0; i < N; i++) { re[i] = ring[i] * this.window[i]; if (i >= N - HOP) sum += ring[i] * ring[i]; }
    this.level = Math.sqrt(sum / HOP);
    this.fft(re, im);
    const p = new Float64Array(BANDS);
    this.bins.forEach(([a, b], k) => { let s = 0; for (let i = a; i < b; i++) s += re[i] * re[i] + im[i] * im[i]; p[k] = s / N + 1e-9; });
    const now = this.index++;
    this.history.push(p);
    if (this.history.length > 64) this.history.shift();
    if (!this.floor) {
      // Die erste halbe Sekunde bestimmt das Grundrauschen, wenn keines mitgegeben wurde.
      this.quiet.push(p);
      if (this.quiet.length * HOP < this.rate / 2) return;
      this.floor = Array.from({ length: BANDS }, (_, k) => {
        const s = this.quiet.slice(4).map((q) => q[k]).sort((a, b) => a - b);
        return s[Math.floor(s.length / 2)] * 4;
      });
    }
    const before = this.at(now - 2);
    if (!before) return;
    let rise = 0;
    for (let k = 0; k < BANDS; k++) rise += Math.max(0, dB((p[k] + this.floor[k]) / (before[k] + this.floor[k])));
    rise /= BANDS;
    this.rises.push(rise);
    if (this.rises.length > 40) this.rises.shift();
    const r = this.rises;
    const prev = r[r.length - 2] ?? 0;
    const mean = r.slice(-24, -3).reduce((a, b) => a + b, 0) / 21;
    // Anschlag, sobald der Anstieg die Schwelle überschreitet und nicht schon läuft.
    const start = rise > Math.max(TUNING.rise, mean * TUNING.over) && rise > prev;
    if (start && now - this.last >= this.gap) {
      if (this.pending !== null) this.finish(now - 2);
      this.last = this.pending = now;
    }
    if (this.pending !== null && now >= this.pending + SPAN) this.finish(now);
  }

  at(i) { return this.history[this.history.length - (this.index - i)]; }

  finish(lastStep) {
    const on = this.pending;
    this.pending = null;
    const x = new Float64Array(DIM);
    const noise = new Float64Array(DIM);
    let level = 0;
    for (let k = 0; k < BANDS; k++) {
      let bg = 0;
      let c = 0;
      for (let i = on - 4; i <= on - 2; i++) if (this.at(i)) { bg += this.at(i)[k]; c++; }
      bg = c ? bg / c : 0;
      SEGMENTS.forEach(([a, b], s) => {
        const d = s * BANDS + k;
        if (on + a > lastStep) { x[d] = NaN; return; }
        let v = 0;
        let m = 0;
        for (let i = on + a; i <= Math.min(on + b, lastStep); i++) { v += this.at(i)[k]; m++; }
        x[d] = Math.max(0, v / m - bg);
        noise[d] = this.floor[k] + bg * 0.5;
        if (!s) level += x[d];
      });
    }
    if (level < this.gate) return;
    // Im Fensterende ist der Anschlag etwa einen Schritt alt, wenn er erkannt wird.
    this.onHit({ frame: this.origin + (on + 1) * HOP - 1.4 * HOP, x, noise, level });
  }
}

const median = (a) => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };

/** Sammelt Schläge beim Einlernen und wirft Nachklingen und Nebengeräusche wieder heraus. */
export function collect(hits, hit) {
  const all = [...hits, hit];
  const typical = median(all.map((h) => h.level));
  return all.filter((h) => h.level > typical * 0.04);
}

/** examples: { bd: [hit, …], sn: [...], hc: [...] } → gelerntes Klangprofil (als JSON speicherbar). */
export function learn(examples, floor) {
  const ins = {};
  let gate = Infinity;
  for (const [id, hits] of Object.entries(examples)) {
    const typical = median(hits.map((h) => h.level));
    // Jeden Schlag auf gleiche Lautstärke bringen, dann der mittlere Verlauf im dB-Maß.
    const shape = Array.from({ length: DIM }, (_, d) => {
      const v = hits.map((h) => dB((Number.isNaN(h.x[d]) ? 0 : (h.x[d] * typical) / h.level) + 1e-9));
      return Number((10 ** (median(v) / 10)).toPrecision(4));
    });
    ins[id] = { shape };
    gate = Math.min(gate, typical);
  }
  return { ins, floor: floor.map((v) => Number(v.toPrecision(4))), gate: gate * 0.01 };
}

const GAINS = Array.from({ length: 11 }, (_, i) => 10 ** ((-18 + i * 3) / 10)); // −18 … +12 dB

function fit(set, shapes, hit) {
  const target = [];
  const base = [];
  const model = set.map(() => []);
  const weight = [];
  for (let d = 0; d < DIM; d++) {
    if (Number.isNaN(hit.x[d])) continue;
    base.push(hit.noise[d]);
    target.push(dB(hit.x[d] + hit.noise[d]));
    set.forEach((id, i) => model[i].push(shapes[id].shape[d]));
    weight.push(d < BANDS ? 1.5 : 1);
  }
  const total = weight.reduce((a, b) => a + b, 0);
  const error = (g) => {
    let e = 0;
    for (let k = 0; k < base.length; k++) {
      let v = base[k];
      for (let i = 0; i < g.length; i++) v += g[i] * model[i][k];
      const diff = Math.min(25, Math.abs(dB(v) - target[k]));
      e += weight[k] * diff;
    }
    // Sehr leise oder sehr laute Schläge sind unwahrscheinlicher als gelernt gespielte.
    return e / total + g.reduce((a, v) => a + Math.max(0, Math.abs(dB(v)) - 6) * TUNING.prior, 0);
  };
  const g = set.map(() => 1);
  let best = error(g);
  for (let round = 0; round < 4; round++) {
    const was = best;
    for (let i = 0; i < g.length; i++) {
      let keep = g[i];
      for (const v of GAINS) { g[i] = v; const e = error(g); if (e < best) { best = e; keep = v; } }
      g[i] = keep;
    }
    if (best === was) break;
  }
  return { error: best, loudest: dB(Math.max(...g)) };
}

/** @returns {{ ins: string[], unsure: boolean }} ins ist leer, wenn es wohl kein Schlag war. */
export function classify(profile, hit) {
  const ids = Object.keys(profile.ins);
  const results = [];
  for (let mask = 1; mask < 1 << ids.length; mask++) {
    const set = ids.filter((_, i) => mask & (1 << i));
    const { error, loudest } = fit(set, profile.ins, hit);
    results.push({ set, error, loudest, score: error + (set.length - 1) * TUNING.extra });
  }
  results.sort((a, b) => a.score - b.score);
  const [first, second] = results;
  if (first.loudest < TUNING.faint) return { ins: [], unsure: false, results };
  return { ins: first.set, unsure: second.score - first.score < TUNING.unsure || first.error > TUNING.misfit, results };
}
