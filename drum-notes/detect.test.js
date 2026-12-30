import test from 'node:test';
import assert from 'node:assert/strict';
import { Listener, classify, collect, learn } from './detect.js';

const SR = 48000;
let seed = 3;
const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
const noise = () => rnd() * 2 - 1;
// Grobe künstliche Trommeln; sie prüfen den Ablauf, nicht die Treffsicherheit an echten Sets.
const VOICES = {
  bd: (t) => 0.5 * Math.sin(2 * Math.PI * (55 * t + 2.2 * (1 - Math.exp(-t * 45)))) * Math.exp(-t * 14) + 0.1 * noise() * Math.exp(-t * 300),
  sn: (t) => 0.2 * Math.sin(2 * Math.PI * 190 * t) * Math.exp(-t * 25) + 0.25 * noise() * Math.exp(-t * 20),
  hc: (() => { let a = 0; let b = 0; return (t) => { const x = noise(); const y = x - 2 * a + b; b = a; a = x; return 0.05 * y * Math.exp(-t * 60); }; })(),
};
function record(events, seconds) {
  const out = Float32Array.from({ length: seconds * SR }, () => 0.0006 * noise());
  for (const [ids, at, gain = 1] of events) for (const id of ids) {
    for (let n = 0; n < SR / 2 && at * SR + n < out.length; n++) out[Math.round(at * SR) + n] += gain * VOICES[id](n / SR);
  }
  return out;
}
function hear(samples, options) {
  const hits = [];
  const l = new Listener(SR, (h) => hits.push(h), options);
  for (let i = 0; i < samples.length; i += 512) l.push(samples.subarray(i, i + 512), i);
  return { hits, floor: l.floor };
}
function teach() {
  const examples = {};
  let floor;
  for (const id of ['bd', 'sn', 'hc']) {
    const r = hear(record(Array.from({ length: 8 }, (_, i) => [[id], 1 + i * 0.7, 0.8 + rnd() * 0.4]), 7), { floor, minGap: 0.25 });
    floor ??= r.floor;
    examples[id] = r.hits.reduce(collect, []);
    assert.equal(examples[id].length, 8, id);
  }
  return learn(examples, floor);
}

test('Einlernen und Groove mit gleichzeitigen Schlägen erkennen', () => {
  const profile = JSON.parse(JSON.stringify(teach())); // muss als JSON speicherbar sein
  const groove = [['bd', 'hc'], ['hc'], ['sn', 'hc'], ['hc'], ['bd', 'hc'], ['bd'], ['sn'], ['hc'], ['sn', 'bd']].map((ids, i) => [ids, 1 + i * 0.25]);
  const { hits } = hear(record(groove, 4), profile);
  assert.equal(hits.length, groove.length);
  let wrong = 0;
  hits.forEach((h, i) => {
    assert.ok(Math.abs(h.frame / SR - groove[i][1]) < 0.012, `Zeit ${i}`);
    const got = classify(profile, h);
    if (got.ins.sort().join() === groove[i][0].sort().join()) return;
    // Hi-Hat unter einer lauten Snare kann untergehen, das muss dann aber als unsicher gemeldet sein.
    wrong++;
    assert.ok(got.unsure, `Schlag ${i} falsch und nicht markiert: ${got.ins}`);
  });
  assert.ok(wrong <= 1, `${wrong} falsche Schläge`);
});
test('Stille und Rauschen ergeben keine Schläge', () => {
  assert.equal(hear(record([], 5)).hits.length, 0);
});
