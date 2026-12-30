import * as core from './core.js';
import { INSTRUMENTS, INST, TIME_SIGNATURES, meter, songLength } from './core.js';
import { engrave, locate, timeAt } from './engrave.js';
import { GLYPHS } from './glyphs.js';
import * as audio from './audio.js';
import * as store from './store.js';

const $ = (id) => document.getElementById(id);
const { prefs } = store;
const ICON = {
  play: '<svg viewBox="0 0 24 24"><path d="M7 4.5v15l12-7.5Z"/></svg>',
  stop: '<svg viewBox="0 0 24 24"><path d="M6 6h12v12H6Z"/></svg>',
};

let song = store.all[prefs.current];
if (!song || song.deleted) song = store.songs()[0] ?? core.newSong();
let cursor = 0; // Schreibposition in 1/64
let geo;
let transport = null;
let recording = false;
let undo = [];
let redo = [];

// ---------- Ändern, Rückgängig, Speichern ----------
const snapshot = () => JSON.stringify([song.sig, song.bars, song.hits]);
let saveTimer;
function saveSoon() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 600);
}
function saveNow() {
  if (saveTimer === undefined) return;
  clearTimeout(saveTimer);
  saveTimer = undefined;
  if (!store.save(song)) toast('Speichern auf diesem Gerät ist nicht möglich.');
}
function change(fn) {
  const before = snapshot();
  fn();
  if (snapshot() === before) return;
  undo.push(before);
  if (undo.length > 100) undo.shift();
  redo = [];
  saveSoon();
}
function travel(from, to) {
  if (!from.length) return;
  halt();
  to.push(snapshot());
  [song.sig, song.bars, song.hits] = JSON.parse(from.pop());
  cursor = Math.min(cursor, songLength(song));
  saveSoon();
  render();
}

// ---------- Darstellung ----------
const curBar = () => Math.min(song.bars - 1, Math.floor(cursor / meter(song).len));
const spacing = () => (window.innerWidth < 600 ? 8 : 10);

function render() {
  const width = $('paper').clientWidth;
  if (!width) return;
  geo = engrave(song, width, spacing());
  $('notes').innerHTML = geo.svg;
  $('notes').firstChild.setAttribute('aria-label', `${song.bars} Takte im ${song.sig}-Takt`);
  placeCursor();
  sync();
}

function placeCursor(follow) {
  const { len } = meter(song);
  const bar = curBar();
  const sp = spacing();
  $('mark').innerHTML = geo.lines.flatMap((l) => l.segs.filter((s) => s.bar === bar)
    .map((s) => `<i style="left:${s.x0 - 1}px;top:${l.y - 1.6 * sp}px;width:${s.x1 - s.x0}px;height:${7.2 * sp}px"></i>`)).join('');
  const at = locate(geo, cursor);
  Object.assign($('cursor').style, { left: `${at.x - 1.5}px`, top: `${at.line.y - 1.2 * sp}px`, height: `${6.4 * sp}px`, display: prefs.tab === 'write' && !transport ? '' : 'none' });
  if (follow) reveal(at.line);
  const local = cursor - bar * len;
  const m = meter(song);
  $('where').textContent = cursor >= songLength(song) ? 'Ende' : `Takt ${bar + 1}, Schlag ${(1 + local / (64 / m.den)).toLocaleString('de', { maximumFractionDigits: 2 })}`;
  for (const b of $('keys').children) b.classList.toggle('set', core.findHit(song, b.dataset.i, cursor) >= 0);
}
function reveal(line) {
  const main = $('sheet');
  if (line.top < main.scrollTop || line.bottom + 10 > main.scrollTop + main.clientHeight) main.scrollTop = Math.max(0, line.top - 4);
}

function press(root, value) {
  for (const b of root.children) b.setAttribute('aria-checked', b.dataset.v === String(value));
}
/** Gleicht alle Bedienelemente mit dem Zustand ab. */
function sync() {
  const m = meter(song);
  $('title').textContent = song.name;
  $('undo').disabled = !undo.length || recording;
  $('redo').disabled = !redo.length || recording;
  $('play').innerHTML = transport ? ICON.stop : ICON.play;
  $('play').setAttribute('aria-label', transport ? 'Anhalten' : 'Abspielen');
  $('metro').setAttribute('aria-pressed', prefs.metro);
  if (document.activeElement !== $('bpm')) $('bpm').value = song.bpm;
  $('unit').innerHTML = `${noteIcon(m.pulse === 8 ? 8 : 16)}${m.pulse === 24 ? '<b>.</b>' : ''} =`;
  $('sig').value = song.sig;
  $('sig').disabled = !!transport;
  for (const t of ['tap', 'write']) { $(t).hidden = prefs.tab !== t; $(`tab-${t}`).setAttribute('aria-selected', prefs.tab === t); }
  press($('grid'), prefs.grid);
  press($('surface'), prefs.surface);
  press($('loop'), prefs.loop);
  press($('values'), prefs.value);
  press($('chips'), prefs.ins);
  $('dot').setAttribute('aria-pressed', prefs.dot);
  $('drum').hidden = $('chips').hidden = prefs.surface !== 'one';
  $('pads').hidden = prefs.surface === 'one';
  $('drum-name').textContent = INST[prefs.ins].name;
  $('drum-hint').textContent = recording ? 'Tippe im Takt' : 'Hier tippen';
  $('rec').classList.toggle('on', recording);
  $('rec').lastChild.textContent = recording ? 'Aufnahme beenden' : 'Aufnehmen';
  for (const b of $('loop').children) b.disabled = !!transport;
  for (const b of $('write').querySelectorAll('button')) if (!b.closest('.seg')) b.disabled = recording;
}

let toastTimer;
function toast(text) {
  $('toast').textContent = text;
  $('toast').classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').classList.remove('show'), 3500);
}

// ---------- Abspielen und Aufnehmen ----------
let takeStart; // Stand vor der Aufnahme
let takeBars;
let wakeLock;

async function start(rec) {
  halt();
  try { await audio.unlock(); } catch { toast('Der Ton konnte nicht gestartet werden. Tippe noch einmal.'); return; }
  halt(); // falls während des Wartens doppelt getippt wurde
  const { len } = meter(song);
  const loop = prefs.loop !== 'off';
  const bar = cursor >= songLength(song) && !rec ? 0 : curBar();
  const from = prefs.loop === 'all' ? 0 : bar * len;
  recording = rec;
  takeStart = snapshot();
  takeBars = song.bars;
  transport = new audio.Transport(song, {
    from, loop,
    to: prefs.loop === 'bar' ? from + len : undefined,
    countIn: rec && prefs.countIn,
    metronome: () => prefs.metro,
    onEnd: halt,
    // Ohne Schleife wächst das Stück beim Aufnehmen mit.
    onNeedBar: rec && !loop ? () => { if (!core.insertBar(song, song.bars - 1)) return false; render(); return true; } : undefined,
  });
  navigator.wakeLock?.request('screen').then((w) => { if (transport) wakeLock = w; else w.release(); }, () => {});
  placeCursor();
  sync();
  requestAnimationFrame(frame);
}

function halt() {
  if (!transport) return;
  transport.stop();
  transport = null;
  wakeLock?.release().catch(() => {});
  wakeLock = null;
  if (recording) {
    recording = false;
    // Angehängte Takte, in denen nichts gespielt wurde, wieder entfernen.
    const { len } = meter(song);
    const last = song.hits.length ? song.hits[song.hits.length - 1].t : 0;
    song.bars = Math.max(Math.min(takeBars, song.bars), Math.floor(last / len) + 1);
    if (snapshot() !== takeStart) { undo.push(takeStart); redo = []; saveSoon(); }
  }
  $('head').style.display = 'none';
  render();
}

function frame() {
  if (!transport) return;
  const abs = transport.position();
  const m = meter(song);
  if (abs < 0) {
    if (recording) {
      $('drum-hint').textContent = `Es geht los in ${Math.min(Math.ceil(-abs / m.click), m.len / m.click)}`;
      $('rec').lastChild.textContent = $('drum-hint').textContent;
    }
  } else if (recording && $('rec').lastChild.textContent.startsWith('Es')) sync();
  const t = Math.max(transport.from, Math.min(transport.toSong(abs), songLength(song) - 0.01));
  const at = locate(geo, t);
  Object.assign($('head').style, { display: 'block', left: `${at.x}px`, top: `${at.line.y - 1.2 * spacing()}px`, height: `${6.4 * spacing()}px` });
  reveal(at.line);
  requestAnimationFrame(frame);
}

/** Ein Schlag auf die Fläche oder ein Pad. */
async function strike(ins, event, el) {
  event.preventDefault();
  el.classList.add('hit');
  setTimeout(() => el.classList.remove('hit'), 90);
  if (!audio.ready()) {
    // Der allererste Ton: Handys geben ihn erst beim Loslassen frei. Zu spät käme er verwirrend.
    const pressed = performance.now();
    await audio.unlock().catch(() => {});
    if (!audio.ready() || performance.now() - pressed > 300) return;
  }
  audio.play(ins);
  if (!recording) return;
  const abs = transport.absAt(audio.heardAt(event) - prefs.offset / 1000);
  if (abs < -4) return; // noch im Einzähler
  const span = transport.end - transport.from;
  const pass = transport.loop ? Math.floor(Math.max(0, abs) / span) * span : 0;
  let local = Math.max(0, abs - pass);
  let t = core.quantize(song, transport.from + local, prefs.grid);
  // Kurz vor dem Schleifenende getippt gehört zum Anfang der Schleife.
  local = t - transport.from;
  let at = pass + local;
  if (transport.loop && local > span - 0.5) { t = transport.from; at = pass + span; }
  while (t >= songLength(song)) if (!core.insertBar(song, song.bars - 1)) return;
  if (core.findHit(song, ins, t) < 0) core.putHit(song, ins, t);
  transport.skip.set(ins + t, at);
  render();
}

// ---------- Schreiben ----------
const stepLength = () => Math.max(1, prefs.value * (prefs.dot ? 1.5 : 1));
function moveTo(t) {
  cursor = Math.max(0, Math.min(t, songLength(song)));
  placeCursor(true);
}
function ensureBar() {
  while (cursor >= songLength(song)) if (!core.insertBar(song, song.bars - 1)) return false;
  return true;
}
function writeNote(ins) {
  const d = stepLength();
  const at = core.findHit(song, ins, cursor);
  audio.unlock().then(() => at < 0 && audio.play(ins)).catch(() => {});
  change(() => {
    if (at >= 0) song.hits.splice(at, 1);
    else if (ensureBar()) {
      core.putHit(song, ins, cursor, d);
      // Gleichzeitige Schläge teilen sich einen Notenwert.
      for (const h of song.hits) if (Math.abs(h.t - cursor) < 0.75) h.d = d;
    }
  });
  if (at < 0 && $('chord').getAttribute('aria-pressed') !== 'true') cursor = Math.min(cursor + d, songLength(song));
  render();
  placeCursor(true);
}
function writeRest() {
  const d = stepLength();
  change(() => { if (ensureBar()) core.clearRange(song, cursor, cursor + d); });
  cursor = Math.min(cursor + d, songLength(song));
  render();
  placeCursor(true);
}
function deleteBack() {
  const here = song.hits.some((h) => Math.abs(h.t - cursor) < 0.75);
  const before = song.hits.filter((h) => h.t < cursor - 0.75);
  if (!here && !before.length) return;
  const t = here ? cursor : before[before.length - 1].t;
  change(() => { song.hits = song.hits.filter((h) => Math.abs(h.t - t) >= 0.75); });
  cursor = Math.round(t);
  render();
  placeCursor(true);
}
function editBar(fn, next) {
  halt();
  const bar = curBar();
  change(() => fn(bar));
  cursor = Math.max(0, Math.min((bar + (next ?? 0)) * meter(song).len, (song.bars - 1) * meter(song).len));
  render();
  placeCursor(true);
}

// ---------- Stücke ----------
function openSong(next) {
  halt();
  saveNow();
  song = next;
  prefs.current = song.id;
  store.savePrefs();
  cursor = 0;
  undo = [];
  redo = [];
  render();
  $('sheet').scrollTop = 0;
}
function listSongs() {
  $('name').value = song.name;
  const items = store.songs();
  if (!items.includes(song)) items.unshift(song);
  $('list').replaceChildren(...items.map((s) => {
    const li = document.createElement('li');
    li.className = s === song ? 'now' : '';
    const open = Object.assign(document.createElement('button'), { className: 'open' });
    const name = document.createElement('span');
    name.textContent = s.name;
    const info = document.createElement('small');
    info.textContent = `${s.sig}, ${s.bars} ${s.bars === 1 ? 'Takt' : 'Takte'}, Tempo ${s.bpm}`;
    open.append(name, info);
    open.onclick = () => { if (s !== song) openSong(s); $('dlg-songs').close(); };
    const copy = Object.assign(document.createElement('button'), { textContent: 'Kopieren' });
    copy.onclick = () => {
      const c = { ...JSON.parse(JSON.stringify(s)), id: core.newSong().id, name: `${s.name} (Kopie)` };
      store.save(c);
      listSongs();
    };
    const del = Object.assign(document.createElement('button'), { textContent: 'Löschen' });
    del.onclick = () => {
      if (!del.classList.contains('sure')) { del.classList.add('sure'); del.textContent = 'Wirklich?'; return; }
      if (s === song) { halt(); clearTimeout(saveTimer); saveTimer = undefined; }
      store.remove(s.id);
      if (s === song) openSong(store.songs()[0] ?? core.newSong());
      listSongs();
    };
    li.append(open, copy, del);
    return li;
  }));
}

// ---------- Verzögerung messen ----------
let cal = null;
function calText() {
  $('cal').textContent = cal ? `Hier mittippen (${cal.taps.length} von 8)` : 'Messung starten';
  $('cal-out').textContent = cal ? '' : `Aktueller Ausgleich: ${prefs.offset} Millisekunden`;
}
function stopCal() {
  if (cal) clearInterval(cal.timer);
  cal = null;
  calText();
}
async function calTap(e) {
  e.preventDefault();
  if (!cal) {
    halt();
    try { await audio.unlock(); } catch { return; }
    if (cal || !$('dlg-settings').open) return;
    cal = { taps: [], t0: audio.now() + 0.6, n: 0 };
    cal.timer = setInterval(() => {
      while (cal && cal.t0 + cal.n * 0.6 < audio.now() + 0.15) audio.click(cal.t0 + cal.n++ * 0.6, 1);
    }, 25);
    calText();
    return;
  }
  const beat = (audio.heardAt(e) - cal.t0) / 0.6;
  if (beat < -0.4) return;
  cal.taps.push((beat - Math.round(beat)) * 600);
  if (cal.taps.length < 8) { calText(); return; }
  const sorted = cal.taps.slice(1).sort((a, b) => a - b);
  const spread = sorted[5] - sorted[1];
  if (spread < 90) prefs.offset = Math.round(sorted[3]);
  store.savePrefs();
  stopCal();
  $('cal-out').textContent = spread < 90 ? `Fertig. Ausgleich: ${prefs.offset} Millisekunden` : 'Die Schläge lagen zu weit auseinander. Versuche es noch einmal.';
}

// ---------- Aufbau und Ereignisse ----------
const options = (root, list, onPick) => {
  root.setAttribute('role', 'radiogroup');
  root.innerHTML = list.map(([v, label, aria]) => `<button role="radio" data-v="${v}"${aria ? ` aria-label="${aria}"` : ''}>${label}</button>`).join('');
  root.onclick = (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    onPick(b.dataset.v);
    store.savePrefs();
    sync();
  };
};
function noteIcon(base) {
  const flag = base < 16 ? `<path transform="translate(1.05 -3.4)" d="${GLYPHS[`f${64 / base}`].d}"/>` : '';
  return `<svg viewBox="-1 -4 4 5.2"><path d="${GLYPHS.black.d}"/><path d="M1.05-3.4h.13V0h-.13Z"/>${flag}</svg>`;
}
options($('grid'), [[4, '4'], [8, '8'], [16, '16'], [32, '32'], [64, '64'], [0, 'Aus']], (v) => { prefs.grid = +v; });
options($('surface'), [['one', 'Eine'], ['pads', 'Pads']], (v) => { prefs.surface = v; });
options($('loop'), [['off', 'Aus'], ['bar', 'Takt'], ['all', 'Alles']], (v) => { prefs.loop = v; });
options($('chips'), INSTRUMENTS.map((i) => [i.id, i.name]), (v) => { prefs.ins = v; });
options($('values'), [[16, 'Viertel'], [8, 'Achtel'], [4, 'Sechzehntel'], [2, '32tel'], [1, '64tel']].map(([v, l]) => [v, noteIcon(v), l]), (v) => { prefs.value = +v; });
const keys = INSTRUMENTS.map((i) => `<button data-i="${i.id}">${i.short}</button>`).join('');
$('keys').innerHTML = keys;
$('pads').innerHTML = keys;
$('sig').innerHTML = TIME_SIGNATURES.map((s) => `<option>${s}</option>`).join('');

$('drum').addEventListener('pointerdown', (e) => strike(prefs.ins, e, $('drum')));
$('pads').addEventListener('pointerdown', (e) => { const b = e.target.closest('button'); if (b) strike(b.dataset.i, e, b); });
document.addEventListener('pointerup', () => { if (!audio.ready()) audio.unlock().catch(() => {}); });
$('stage').addEventListener('contextmenu', (e) => e.preventDefault());
$('stage').addEventListener('touchstart', (e) => e.preventDefault(), { passive: false });
$('stage').addEventListener('keydown', (e) => {
  const b = e.target.closest('button');
  if (!b || e.repeat || (e.key !== 'Enter' && e.key !== ' ')) return;
  e.stopPropagation();
  strike(b.dataset.i ?? prefs.ins, e, b);
});
$('keys').onclick = (e) => { const b = e.target.closest('button'); if (b) writeNote(b.dataset.i); };
$('dot').onclick = () => { prefs.dot = !prefs.dot; store.savePrefs(); sync(); };
$('chord').onclick = () => $('chord').setAttribute('aria-pressed', $('chord').getAttribute('aria-pressed') !== 'true');
$('back').onclick = () => moveTo(cursor - stepLength());
$('fwd').onclick = () => moveTo(cursor + stepLength());
$('rest').onclick = writeRest;
$('del').onclick = deleteBack;
$('bar-add').onclick = () => editBar((b) => core.insertBar(song, b), 1);
$('bar-copy').onclick = () => editBar((b) => core.insertBar(song, b, true), 1);
$('bar-clear').onclick = () => editBar((b) => core.clearRange(song, b * meter(song).len, (b + 1) * meter(song).len));
$('bar-del').onclick = () => editBar((b) => core.deleteBar(song, b));

$('play').onclick = () => (transport ? halt() : start(false));
$('rec').onclick = () => (recording ? halt() : start(true));
$('metro').onclick = () => { prefs.metro = !prefs.metro; store.savePrefs(); sync(); };
$('undo').onclick = () => travel(undo, redo);
$('redo').onclick = () => travel(redo, undo);
for (const t of ['tap', 'write']) $(`tab-${t}`).onclick = () => { prefs.tab = t; store.savePrefs(); sync(); placeCursor(); };

function setBpm(v) {
  song.bpm = Math.max(30, Math.min(260, Math.round(v) || song.bpm));
  transport?.setTempo();
  saveSoon();
  render();
}
$('slower').onclick = () => setBpm(song.bpm - 1);
$('faster').onclick = () => setBpm(song.bpm + 1);
for (const [id, by] of [['slower', -5], ['faster', 5]]) {
  let hold;
  const end = () => clearInterval(hold);
  $(id).addEventListener('pointerdown', () => { end(); let n = 0; hold = setInterval(() => { if (n++) setBpm(song.bpm + by); }, 300); });
  for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) $(id).addEventListener(ev, end);
}
$('bpm').onchange = () => { setBpm(+$('bpm').value); $('bpm').value = song.bpm; };
$('bpm').onfocus = () => $('bpm').select();
$('bpm').onkeydown = (e) => { if (e.key === 'Enter') $('bpm').blur(); };
$('sig').onchange = () => { change(() => core.setSignature(song, $('sig').value)); cursor = curBar() * meter(song).len; render(); };

$('notes').onclick = (e) => {
  if (transport) return;
  const r = $('notes').getBoundingClientRect();
  const { t, exact } = timeAt(geo, e.clientX - r.left, e.clientY - r.top);
  const v = prefs.value;
  const start = Math.floor(t / meter(song).len) * meter(song).len;
  cursor = exact ? t : start + Math.floor((t - start) / v) * v;
  placeCursor();
};

$('songs').onclick = () => { halt(); saveNow(); listSongs(); $('dlg-songs').showModal(); };
$('name').oninput = () => { song.name = $('name').value.trim() || 'Ohne Namen'; $('list').querySelector('.now .open span').textContent = song.name; saveSoon(); sync(); };
$('name').onchange = () => { saveNow(); listSongs(); };
$('new').onclick = () => {
  openSong(Object.assign(core.newSong(), { sig: song.sig, bpm: song.bpm }));
  store.save(song);
  $('dlg-songs').close();
};
$('settings').onclick = () => {
  halt();
  $('vol-drums').value = prefs.drums;
  $('vol-click').value = prefs.click;
  $('countin').checked = prefs.countIn;
  calText();
  $('dlg-settings').showModal();
};
for (const [id, pref] of [['vol-drums', 'drums'], ['vol-click', 'click']]) {
  $(id).oninput = () => { prefs[pref] = audio.volumes[pref] = +$(id).value; audio.applyVolumes(); store.savePrefs(); };
  audio.volumes[pref] = prefs[pref];
}
$('countin').onchange = () => { prefs.countIn = $('countin').checked; store.savePrefs(); };
$('cal').addEventListener('pointerdown', calTap);
$('dlg-settings').onclose = stopCal;
for (const d of document.querySelectorAll('dialog')) d.onclick = (e) => { if (e.target === d || e.target.matches('[data-close]')) d.close(); };

addEventListener('keydown', (e) => {
  if (e.target.matches('input, select') || document.querySelector('dialog[open]')) return;
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); $(e.shiftKey ? 'redo' : 'undo').click(); } else if (mod) return;
  else if (e.key === ' ' && !e.target.matches('button')) { e.preventDefault(); $('play').click(); } else if (prefs.tab === 'write' && !transport) {
    if (e.key === 'ArrowLeft') $('back').click();
    if (e.key === 'ArrowRight') $('fwd').click();
    if (e.key === 'Backspace') $('del').click();
  }
});
document.addEventListener('visibilitychange', () => { if (document.hidden) { halt(); saveNow(); } });
addEventListener('pagehide', saveNow);

const resized = new ResizeObserver(() => render());
resized.observe($('paper'));
render();

store.connect((ids) => {
  // Eine leere, unberührte Seite macht dem zuletzt bearbeiteten Stück Platz.
  const fresh = !song.hits.length && !undo.length && !store.all[song.id];
  if (fresh || (ids.includes(song.id) && !undo.length)) openSong(ids.includes(song.id) && !store.all[song.id].deleted ? store.all[song.id] : store.songs()[0] ?? core.newSong());
});
if ('serviceWorker' in navigator && !window.claude) navigator.serviceWorker.register('sw.js').catch(() => {});
