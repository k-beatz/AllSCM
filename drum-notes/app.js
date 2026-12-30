import * as core from './core.js';
import { INSTRUMENTS, INST, TIME_SIGNATURES, meter, songLength } from './core.js';
import { engrave, locate, timeAt } from './engrave.js';
import { GLYPHS } from './glyphs.js';
import * as audio from './audio.js';
import * as store from './store.js';
import * as mic from './mic.js';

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
let fixing = null; // Zeitpunkt des Schlags, der gerade geprüft wird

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
  fixing = null;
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
  Object.assign($('cursor').style, { left: `${at.x - 1.5}px`, top: `${at.line.y - 1.2 * sp}px`, height: `${6.4 * sp}px`, display: (prefs.tab === 'write' || fixing !== null) && !transport ? '' : 'none' });
  if (follow) reveal(at.line);
  const local = cursor - bar * len;
  const m = meter(song);
  $('where').textContent = cursor >= songLength(song) ? 'Ende' : `Takt ${bar + 1}, Schlag ${(1 + local / (64 / m.den)).toLocaleString('de', { maximumFractionDigits: 2 })}`;
  for (const b of $('fix-keys').children) b.classList.toggle('set', fixing !== null && core.findHit(song, b.dataset.i, fixing) >= 0);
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
  for (const t of ['tap', 'write']) { $(t).hidden = prefs.tab !== t || fixing !== null; $(`tab-${t}`).setAttribute('aria-selected', prefs.tab === t); }
  press($('grid'), prefs.grid);
  press($('surface'), prefs.surface);
  press($('loop'), prefs.loop);
  press($('lead'), prefs.lead);
  const byMic = prefs.surface === 'mic';
  const doubts = unsureTimes().length;
  $('fix').hidden = fixing === null;
  $('loop').hidden = byMic;
  $('lead').hidden = !byMic;
  $('loop-label').textContent = byMic ? 'Vorlauf' : 'Schleife';
  $('mic').hidden = !byMic;
  $('mic-big').textContent = mic.current() ? 'Mikrofon bereit' : 'Set noch nicht eingelernt';
  $('mic-big').className = '';
  $('mic-text').textContent = mic.current() ? 'Drück Aufnehmen und spiel im Takt. Nach vier leeren Takten stoppt die Aufnahme von selbst.' : 'Die App muss einmal hören, wie dein Set klingt.';
  $('mic-text').hidden = $('mic-learn').hidden = recording;
  $('mic-learn').textContent = mic.current() ? 'Neu einlernen' : 'Set einlernen';
  $('mic-fix').hidden = recording || !doubts;
  $('mic-fix').textContent = doubts === 1 ? '1 unsicheren prüfen' : `${doubts} unsichere prüfen`;
  press($('values'), prefs.value);
  press($('chips'), prefs.ins);
  $('dot').setAttribute('aria-pressed', prefs.dot);
  $('drum').hidden = $('chips').hidden = prefs.surface !== 'one';
  $('pads').hidden = prefs.surface !== 'pads';
  $('drum-name').textContent = INST[prefs.ins].name;
  $('drum-hint').textContent = recording ? 'Tippe im Takt' : 'Hier tippen';
  $('rec').classList.toggle('on', recording);
  $('rec').lastChild.textContent = recording ? 'Aufnahme beenden' : 'Aufnehmen';
  for (const b of [...$('surface').children, ...$('lead').children]) b.disabled = !!transport;
  for (const b of $('loop').children) b.disabled = !!transport;
  for (const b of $('write').querySelectorAll('button')) if (!b.closest('.seg')) b.disabled = recording;
}

let toastTimer;
function toast(text, time = 3500) {
  $('toast').textContent = text;
  $('toast').classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').classList.remove('show'), time);
}

// ---------- Abspielen und Aufnehmen ----------
let takeStart; // Stand vor der Aufnahme
let takeBars;
let wakeLock;

let take = null; // laufende Mikrofonaufnahme

async function start(rec) {
  halt();
  const byMic = rec && prefs.surface === 'mic';
  if (byMic && !mic.current()) { openLearn(); return; }
  fixing = null;
  try { await audio.unlock(); } catch { toast('Der Ton konnte nicht gestartet werden. Tippe noch einmal.'); return; }
  if (byMic) {
    try { await mic.open(mic.current().device); } catch (e) { toast(mic.explain(e), 9000); return; }
    if (document.hidden) { mic.close(); return; }
  }
  if (transport) return; // während des Wartens doppelt getippt
  const { len } = meter(song);
  const loop = !byMic && prefs.loop !== 'off';
  const bar = cursor >= songLength(song) && !rec ? 0 : curBar();
  const from = loop && prefs.loop === 'all' ? 0 : bar * len;
  recording = rec;
  takeStart = snapshot();
  takeBars = song.bars;
  transport = new audio.Transport(song, {
    from, loop,
    to: loop && prefs.loop === 'bar' ? from + len : undefined,
    countIn: byMic ? prefs.lead : rec && prefs.countIn ? 1 : 0,
    silent: byMic,
    metronome: () => prefs.metro,
    onEnd: halt,
    // Ohne Schleife wächst das Stück beim Aufnehmen mit.
    onNeedBar: rec && !loop ? () => { if (!core.insertBar(song, song.bars - 1)) return false; render(); return true; } : undefined,
  });
  if (byMic) {
    take = { hits: new Set(), cleared: from, last: 0 };
    mic.recognize((ins, time, unsure) => {
      if (!transport) return;
      const abs = transport.absAt(time);
      for (const i of ins) {
        const h = place(i, abs, take.hits);
        if (!h) continue;
        if (unsure) h.u = 1;
        take.hits.add(h);
        take.last = abs;
      }
      render();
    }, (level) => { $('mic-level').style.transform = `scaleX(${Math.min(1, Math.sqrt(level) * 1.6)})`; });
  }
  navigator.wakeLock?.request('screen').then((w) => { if (transport) wakeLock = w; else w.release(); }, () => {});
  placeCursor();
  sync();
  requestAnimationFrame(frame);
}

function halt() {
  if (!transport) return;
  transport.stop();
  transport = null;
  if (take) { mic.close(); take = null; $('mic-level').style.transform = ''; }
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
  if (take) {
    // Wie bei einem Tonband: Bassdrum, Snare und Hi-Hat an überspielten Stellen weichen der neuen Aufnahme.
    if (abs > 0) {
      const now = Math.min(t, songLength(song));
      const count = song.hits.length;
      song.hits = song.hits.filter((h) => h.t < take.cleared || h.t >= now || take.hits.has(h) || !mic.LEARNED.includes(h.i));
      take.cleared = Math.max(take.cleared, now - 8);
      if (song.hits.length !== count) render();
      if (abs - Math.max(0, take.last) > 4 * m.len) { halt(); return; }
    }
    // Zählzeit groß anzeigen, damit man auch ohne Klick im Takt bleibt.
    const unit = Math.floor(abs / m.click + 1e-6) * m.click;
    $('mic-big').className = 'beat';
    $('mic-big').textContent = (((unit % m.len) + m.len) % m.len) / m.click + 1;
  }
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
  place(ins, transport.absAt(audio.heardAt(event) - prefs.offset / 1000));
  render();
}

/** Trägt einen Schlag an der Laufposition abs ein, gerückt aufs Raster. mine: Schläge, die nicht ersetzt werden. */
function place(ins, abs, mine) {
  if (abs < -4) return null; // noch im Einzähler
  const span = transport.end - transport.from;
  const pass = transport.loop ? Math.floor(Math.max(0, abs) / span) * span : 0;
  let local = Math.max(0, abs - pass);
  let t = core.quantize(song, transport.from + local, prefs.grid);
  // Kurz vor dem Schleifenende getippt gehört zum Anfang der Schleife.
  local = t - transport.from;
  let at = pass + local;
  if (transport.loop && local > span - 0.5) { t = transport.from; at = pass + span; }
  while (t >= songLength(song)) if (!core.insertBar(song, song.bars - 1)) return null;
  const old = core.findHit(song, ins, t);
  if (old < 0 || (mine && !mine.has(song.hits[old]))) core.putHit(song, ins, t);
  transport.skip.set(ins + t, at);
  return song.hits[core.findHit(song, ins, t)];
}

// ---------- Unsichere Schläge prüfen ----------
function unsureTimes() { return [...new Set(song.hits.filter((h) => h.u).map((h) => h.t))]; }
function openFix(t) {
  halt();
  fixing = cursor = t;
  const rest = unsureTimes().length;
  render();
  placeCursor(true);
  $('fix-where').textContent = `${$('where').textContent}${rest ? ` (noch ${rest} unsicher)` : ''}`;
}
function closeFix() { fixing = null; render(); }
$('mic-fix').onclick = () => openFix(unsureTimes()[0]);
$('fix-close').onclick = closeFix;
$('fix-ok').onclick = () => {
  change(() => { for (const h of song.hits) if (Math.abs(h.t - fixing) < 0.75) delete h.u; });
  const left = unsureTimes();
  if (left.length) openFix(left.find((t) => t > fixing) ?? left[0]);
  else { closeFix(); toast('Alle Schläge geprüft.'); }
};
$('fix-keys').onclick = (e) => {
  const i = e.target.closest('button')?.dataset.i;
  if (!i) return;
  const at = core.findHit(song, i, fixing);
  change(() => { if (at >= 0) song.hits.splice(at, 1); else core.putHit(song, i, fixing); });
  render();
};

// ---------- Set einlernen ----------
let stopTeaching = null;
const STEP_TEXT = {
  walk: 'Geh ans Set und setz die Kopfhörer auf', quiet: 'Kurz leise sein',
  bd: 'Spiel nur die Bassdrum', sn: 'Spiel nur die Snare', hc: 'Spiel nur die geschlossene Hi-Hat', click: 'Spiel auf jeden Klick die Snare',
};
function learnView(live) {
  $('learn-intro').hidden = live;
  $('learn-live').hidden = !live;
  $('learn-start').hidden = live;
}
async function openLearn() {
  halt();
  learnView(false);
  $('learn-start').textContent = 'Los';
  $('dlg-learn').showModal();
  listMics();
}
async function listMics() {
  const list = await mic.devices();
  const chosen = $('learn-dev').value || mic.current()?.device;
  $('learn-dev-row').hidden = list.length < 2;
  $('learn-dev').replaceChildren(...list.map((d, n) => new Option(d.label || `Mikrofon ${n + 1}`, d.deviceId, false, d.deviceId === chosen)));
}
function endLearn() { stopTeaching?.(); stopTeaching = null; wakeLock?.release().catch(() => {}); wakeLock = null; sync(); }
$('mic-learn').onclick = openLearn;
$('dlg-learn').onclose = endLearn;
$('learn-start').onclick = async () => {
  $('learn-start').disabled = true;
  const device = $('learn-dev').value || undefined;
  try { await audio.unlock(); await mic.open(device); } catch (e) { mic.close(); $('dlg-learn').close(); toast(mic.explain(e), 9000); return; } finally { $('learn-start').disabled = false; }
  if (!$('dlg-learn').open) { mic.close(); return; }
  listMics();
  navigator.wakeLock?.request('screen').then((w) => { if (stopTeaching) wakeLock = w; else w.release(); }, () => {});
  learnView(true);
  stopTeaching = mic.teach(device, (s) => {
    $('learn-level').style.transform = `scaleX(${Math.min(1, Math.sqrt(s.level ?? 0) * 1.6)})`;
    if (s.step === 'done' || s.step === 'failed') {
      const ok = s.step === 'done';
      const weak = ok && mic.LEARNED.some((i) => s.found[i] < 6);
      $('learn-title').textContent = ok ? 'Fertig eingelernt' : 'Das hat noch nicht geklappt';
      $('learn-big').textContent = '';
      $('learn-hint').textContent = ok
        ? `Wiedererkannt: ${mic.LEARNED.map((i) => `${INST[i].short} ${s.found[i]} von ${s.need}`).join(', ')}.${weak ? ' Das ist wenig. Stell das Handy anders hin und lerne neu ein.' : ''}`
        : 'Die Schläge lagen nicht nah genug an den Klicks. Hört das Mikrofon vielleicht das Metronom mit? Versuche es mit Kopfhörern noch einmal.';
      $('learn-start').hidden = false;
      $('learn-start').textContent = 'Noch einmal';
      endLearn();
      return;
    }
    $('learn-title').textContent = STEP_TEXT[s.step];
    $('learn-big').textContent = s.step === 'quiet' ? '…' : s.step === 'walk' ? s.count : `${s.count}/${s.need}`;
    $('learn-hint').textContent = s.hint ? 'Ich höre noch nichts. Steht das Handy nah genug?' : s.step === 'walk' || s.step === 'quiet' ? '' : s.step === 'click' ? 'Gleichmäßig weiterspielen' : 'Einzelne Schläge, etwa einer pro Sekunde';
  });
};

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
  fixing = null;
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
options($('surface'), [['one', 'Eine'], ['pads', 'Pads'], ['mic', 'Mikro']], (v) => { prefs.surface = v; });
options($('loop'), [['off', 'Aus'], ['bar', 'Takt'], ['all', 'Alles']], (v) => { prefs.loop = v; });
options($('lead'), [[1, '1 Takt'], [2, '2'], [4, '4']], (v) => { prefs.lead = +v; });
options($('chips'), INSTRUMENTS.map((i) => [i.id, i.name]), (v) => { prefs.ins = v; });
options($('values'), [[16, 'Viertel'], [8, 'Achtel'], [4, 'Sechzehntel'], [2, '32tel'], [1, '64tel']].map(([v, l]) => [v, noteIcon(v), l]), (v) => { prefs.value = +v; });
const keys = INSTRUMENTS.map((i) => `<button data-i="${i.id}">${i.short}</button>`).join('');
$('keys').innerHTML = keys;
$('pads').innerHTML = keys;
$('fix-keys').innerHTML = keys;
$('sig').innerHTML = TIME_SIGNATURES.map((s) => `<option>${s}</option>`).join('');

$('drum').addEventListener('pointerdown', (e) => strike(prefs.ins, e, $('drum')));
$('pads').addEventListener('pointerdown', (e) => { const b = e.target.closest('button'); if (b) strike(b.dataset.i, e, b); });
document.addEventListener('pointerup', () => { if (!audio.ready()) audio.unlock().catch(() => {}); });
$('stage').addEventListener('contextmenu', (e) => e.preventDefault());
$('stage').addEventListener('touchstart', (e) => { if (!e.target.closest('#mic')) e.preventDefault(); }, { passive: false });
$('stage').addEventListener('keydown', (e) => {
  const b = e.target.closest('#drum, #pads button');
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
  if (exact) {
    // Antippen einer unsicheren Note öffnet die Korrektur.
    const shown = core.displayPositions(song);
    const there = song.hits.filter((h) => shown.get(h) === t);
    if (there.some((h) => h.u) || (fixing !== null && there.length)) { openFix((there.find((h) => h.u) ?? there[0]).t); return; }
  }
  fixing = null;
  const v = prefs.value;
  const start = Math.floor(t / meter(song).len) * meter(song).len;
  cursor = exact ? t : start + Math.floor((t - start) / v) * v;
  placeCursor();
  sync();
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
document.addEventListener('visibilitychange', () => { if (document.hidden) { halt(); if ($('dlg-learn').open && stopTeaching) $('dlg-learn').close(); saveNow(); } });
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
