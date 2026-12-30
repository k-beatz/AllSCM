import test from 'node:test';
import assert from 'node:assert/strict';
import * as c from './core.js';

const song = (props, hits = []) => {
  const s = { ...c.newSong(), bars: 1, ...props };
  for (const [i, t, d] of hits) c.putHit(s, i, t, d);
  return s;
};
const NAME = { 64: 'G', 32: 'H', 16: '4', 8: '8', 4: '16', 2: '32', 1: '64' };
const show = (s, bar = 0) => c.notate(s)[bar].beats
  .map((b) => b.events.map((e) => (e.rest ? 'p' : '') + NAME[e.base] + '.'.repeat(e.dot)).join(' ')).join(' | ');

test('vier Schläge im 4/4 werden vier Viertel', () => {
  assert.equal(show(song({}, [['sn', 0], ['sn', 16], ['sn', 32], ['sn', 48]])), '4 | 4 | 4 | 4');
});
test('acht Schläge werden Achtel, Lücken werden Pausen', () => {
  assert.equal(show(song({}, [0, 8, 16, 24, 32, 40, 48, 56].map((t) => ['hc', t]))), '8 8 | 8 8 | 8 8 | 8 8');
  assert.equal(show(song({}, [['sn', 8], ['sn', 48]])), 'p8 8 | p4 | p4 | 4');
  assert.equal(show(song({}, [['sn', 0], ['sn', 16]])), '4 | 4 | pH');
  assert.equal(show(song({})), 'pG');
});
test('punktierte und synkopierte Werte', () => {
  assert.equal(show(song({ sig: '2/4' }, [['sn', 0], ['sn', 12], ['sn', 16], ['sn', 20], ['sn', 28]])), '8. 16 | 16 8 16');
});
test('geschriebener Notenwert bleibt erhalten', () => {
  assert.equal(show(song({ sig: '2/4' }, [['sn', 0, 8], ['sn', 16, 4]])), '8 p8 | 16 p16 p8');
});
test('jeder Takt ist in jeder Taktart genau gefüllt', () => {
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (const sig of c.TIME_SIGNATURES) for (let n = 0; n < 200; n++) {
    const s = song({ sig, bars: 3 });
    const free = n % 2;
    for (let k = 0; k < n % 30; k++) {
      const t = rnd() * c.songLength(s) * 0.999;
      c.putHit(s, c.INSTRUMENTS[Math.floor(rnd() * 11)].id, free ? t : Math.floor(t), rnd() < 0.3 ? 4 : undefined);
    }
    for (const bar of c.notate(s)) {
      let t = bar.t;
      for (const b of bar.beats) for (const e of b.events) {
        assert.equal(e.t, t);
        if (!bar.empty) assert.equal(e.len, e.base + (e.dot ? e.base / 2 : 0));
        t += e.len;
      }
      assert.equal(t, bar.t + bar.len);
    }
    const shown = c.notate(s).flatMap((b) => b.beats.flatMap((x) => x.events.flatMap((e) => e.ins ?? []))).length;
    assert.ok(free ? shown <= s.hits.length : shown === s.hits.length);
  }
});
test('Raster rückt zum nächsten Rasterpunkt', () => {
  const s = song({});
  assert.equal(c.quantize(s, 17.6, 4), 16);
  assert.equal(c.quantize(s, 17.6, 32), 18);
  assert.equal(c.quantize(s, 13, 8), 16);
  assert.equal(c.quantize(s, 62, 4), 64);
  assert.equal(c.quantize(s, 13.456, 0), 13.46);
  assert.equal(c.quantize(song({ sig: '7/8', bars: 2 }), 54, 4), 56);
});
test('freies Spiel wird lesbar notiert, die Zeit bleibt', () => {
  const s = song({ bpm: 90 }, [['sn', 0.4], ['sn', 15.6], ['sn', 31.7], ['sn', 48.5]]);
  assert.equal(show(s), '4 | 4 | 4 | 4');
  assert.equal(s.hits[1].t, 15.6);
});
test('Takte einfügen, kopieren, löschen', () => {
  const s = song({ bars: 2 }, [['sn', 0], ['bd', 64]]);
  c.insertBar(s, 0, true);
  assert.deepEqual(s.hits.map((h) => h.t), [0, 64, 128]);
  c.deleteBar(s, 0);
  assert.deepEqual([s.bars, ...s.hits.map((h) => h.i + h.t)], [2, 'sn0', 'bd64']);
});
test('offene und geschlossene Hi-Hat schließen sich aus', () => {
  assert.deepEqual(song({}, [['hc', 0], ['ho', 0]]).hits.map((h) => h.i), ['ho']);
});
