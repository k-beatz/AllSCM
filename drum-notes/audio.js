// Klangerzeugung und Ablaufsteuerung (Web Audio). Alle Klänge werden berechnet, es gibt keine Sampledateien.
import { meter, songLength, unitSeconds } from './core.js';

let ctx;
let master;
let drums;
let clicks;
let noise;
let openHat;

export const volumes = { drums: 0.9, click: 0.7 };

/** Muss aus einer Berührung heraus aufgerufen werden, sonst bleibt das Handy stumm. */
export function unlock() {
  if (!ctx) {
    // iPhone: auch bei stummgeschaltetem Klingelton hörbar.
    try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch { /* nicht unterstützt */ }
    ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });
    master = ctx.createDynamicsCompressor();
    master.connect(ctx.destination);
    drums = ctx.createGain();
    clicks = ctx.createGain();
    drums.connect(master);
    clicks.connect(master);
    noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const data = noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    applyVolumes();
  }
  return ctx.state === 'running' ? Promise.resolve() : ctx.resume();
}

export function applyVolumes() {
  if (!ctx) return;
  drums.gain.value = volumes.drums;
  clicks.gain.value = volumes.click;
}

function env(at, level, decay, to = drums) {
  const g = ctx.createGain();
  g.gain.setValueAtTime(level, at);
  g.gain.exponentialRampToValueAtTime(0.0001, at + decay);
  g.connect(to);
  return g;
}
function tone(at, from, to, decay, level, type = 'sine', bus = drums) {
  const o = ctx.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(from, at);
  if (to !== from) o.frequency.exponentialRampToValueAtTime(to, at + Math.min(0.09, decay));
  o.connect(env(at, level, decay, bus));
  o.start(at);
  o.stop(at + decay);
}
function hiss(at, type, freq, decay, level, q = 0.7) {
  const src = ctx.createBufferSource();
  src.buffer = noise;
  const f = ctx.createBiquadFilter();
  f.type = type;
  f.frequency.value = freq;
  f.Q.value = q;
  const g = env(at, level, decay);
  src.connect(f);
  f.connect(g);
  src.start(at, Math.random());
  src.stop(at + decay);
  return g;
}
function choke(at) {
  if (!openHat || openHat.end < at) return;
  openHat.g.gain.cancelScheduledValues(at);
  openHat.g.gain.setTargetAtTime(0, at, 0.015);
  openHat = null;
}

const SOUNDS = {
  bd: (t) => { tone(t, 150, 48, 0.32, 1); hiss(t, 'lowpass', 1800, 0.02, 0.35); },
  sn: (t) => { tone(t, 230, 175, 0.13, 0.55, 'triangle'); hiss(t, 'highpass', 1500, 0.19, 0.6); },
  cs: (t) => { tone(t, 1700, 1650, 0.04, 0.4, 'triangle'); hiss(t, 'bandpass', 2600, 0.04, 0.8, 3); },
  hc: (t) => { choke(t); hiss(t, 'highpass', 7800, 0.06, 0.45); },
  ho: (t) => { choke(t); openHat = { g: hiss(t, 'highpass', 7200, 0.55, 0.42), end: t + 0.55 }; },
  hp: (t) => { choke(t); hiss(t, 'bandpass', 5500, 0.05, 0.5, 1.2); },
  rd: (t) => { hiss(t, 'highpass', 8500, 0.7, 0.13); for (const f of [2960, 4310, 5870]) tone(t, f, f, 0.45, 0.05, 'square'); },
  cr: (t) => { hiss(t, 'highpass', 4500, 1.4, 0.45); hiss(t, 'bandpass', 3200, 0.5, 0.3, 0.8); },
  th: (t) => tone(t, 290, 195, 0.26, 0.75),
  tm: (t) => tone(t, 215, 140, 0.32, 0.8),
  tl: (t) => tone(t, 150, 92, 0.42, 0.9),
};

export function play(ins, at = ctx.currentTime) {
  SOUNDS[ins](Math.max(at, ctx.currentTime));
}
export function click(at, accent) {
  const f = [1000, 1500, 2100][accent];
  tone(at, f, f, 0.045, [0.35, 0.6, 0.9][accent], 'square', clicks);
}

export const outputDelay = () => ctx?.outputLatency || ctx?.baseLatency || 0;
export const ready = () => ctx?.state === 'running';
export const context = () => ctx;
export const now = () => ctx.currentTime;

/** Zeitpunkt einer Berührung auf der Audiouhr: das, was der Spieler in dem Moment gehört hat. */
export function heardAt(event) {
  const age = performance.now() - event.timeStamp;
  return ctx.currentTime - (age > 0 && age < 500 ? age / 1000 : 0) - outputDelay();
}

const LOOKAHEAD = 0.12;

/**
 * Spielt song ab Einheit `from`. Die Position `abs` läuft ab dort durch und zählt auch in
 * Schleifen weiter; negative Werte sind der Einzähler.
 */
export class Transport {
  constructor(song, { from, to, loop, countIn, metronome, silent, onEnd, onNeedBar }) {
    Object.assign(this, { song, from, to, loop, metronome, silent, onEnd, onNeedBar });
    this.skip = new Map();
    this.next = -meter(song).len * (countIn || 0);
    this.unit = unitSeconds(song);
    this.zero = ctx.currentTime + 0.12 - this.next * this.unit;
    this.timer = setInterval(() => this.pump(), 25);
    this.pump();
  }

  get end() { return this.to ?? songLength(this.song); }
  timeOf(abs) { return this.zero + abs * this.unit; }
  absAt(time) { return (time - this.zero) / this.unit; }
  /** Was gerade zu hören ist. */
  position() { return this.absAt(ctx.currentTime - outputDelay()); }
  toSong(abs) {
    if (abs < 0 || !this.loop) return this.from + abs;
    return this.from + (abs % (this.end - this.from));
  }

  setTempo() {
    const t = this.timeOf(this.next);
    this.unit = unitSeconds(this.song);
    this.zero = t - this.next * this.unit;
  }

  pump() {
    if (this.done) return;
    const until = this.absAt(ctx.currentTime + LOOKAHEAD);
    while (this.next < until) {
      const span = this.end - this.from;
      if (this.next < 0) {
        const stop = Math.min(0, until);
        this.clicksBetween(this.next, stop, this.next, true);
        this.next = stop;
        continue;
      }
      if (!this.loop && this.next >= span) {
        if (this.onNeedBar?.()) continue;
        if (ctx.currentTime - outputDelay() >= this.timeOf(span)) { this.stop(); this.onEnd?.(); }
        return;
      }
      const pass = this.loop ? Math.floor(this.next / span + 1e-9) * span : 0;
      const stop = Math.min(until, pass + span);
      const a = this.next - pass;
      const b = stop - pass;
      if (this.metronome()) this.clicksBetween(a, b, this.next);
      for (const h of this.silent ? [] : this.song.hits) {
        const rel = h.t - this.from;
        if (rel < a - 1e-9 || rel >= b - 1e-9) continue;
        // Frisch getippte Schläge waren schon zu hören.
        if (Math.abs((this.skip.get(h.i + h.t) ?? -1e9) - (pass + rel)) < 0.01) continue;
        play(h.i, this.timeOf(pass + rel));
      }
      this.next = stop;
    }
  }

  clicksBetween(a, b, absA) {
    const m = meter(this.song);
    for (let c = Math.ceil((a - 1e-9) / m.click) * m.click; ; c += m.click) {
      if (c >= b - 1e-9) break;
      const local = ((((this.from + c) % m.len) + m.len) % m.len);
      let start = 0;
      const beat = m.beats.some((len) => { const hit = start === local; start += len; return hit; });
      click(this.timeOf(absA + (c - a)), local === 0 ? 2 : beat ? 1 : 0);
    }
  }

  stop() {
    this.done = true;
    clearInterval(this.timer);
  }
}
