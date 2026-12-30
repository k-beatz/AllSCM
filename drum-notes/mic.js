// Mikrofon öffnen und das Ablaufen des Einlernens. Der Ton wird nur ausgewertet, nie gespeichert oder verschickt.
import * as audio from './audio.js';
import { Listener, classify, collect, learn } from './detect.js';

const KEY = 'drumnotes.kit';
export const LEARNED = ['bd', 'sn', 'hc'];
let kit = null; // { profile, offset (ms), device }
try { kit = JSON.parse(localStorage.getItem(KEY)); } catch { /* noch nichts gelernt */ }
export const current = () => kit;
function keep(k) { kit = k; try { localStorage.setItem(KEY, JSON.stringify(k)); } catch { /* gilt dann bis zum Schließen */ } }

const session = (type) => { try { if (navigator.audioSession) navigator.audioSession.type = type; } catch { /* nicht unterstützt */ } };

let input = null; // { stream, nodes }
let sink = null;
export function listen(fn) { sink = fn; }

/** Öffnet das Mikrofon ohne die Sprachfilter des Handys, die Schlagzeug verfälschen würden. */
export async function open(deviceId) {
  close();
  if (!navigator.mediaDevices?.getUserMedia) throw new DOMException('', 'NotAllowedError');
  session('play-and-record');
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: {
      echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1, ...(deviceId ? { deviceId: { ideal: deviceId } } : {}),
    } });
    await audio.unlock();
    const ctx = audio.context();
    const source = ctx.createMediaStreamSource(stream);
    const mute = ctx.createGain();
    mute.gain.value = 0;
    mute.connect(ctx.destination);
    let tap;
    try {
      if (!ctx.micReady) { await ctx.audioWorklet.addModule(new URL('./mic-worklet.js', import.meta.url)); ctx.micReady = true; }
      tap = new AudioWorkletNode(ctx, 'mic-tap', { numberOfInputs: 1, numberOfOutputs: 1 });
      tap.port.onmessage = ({ data }) => sink?.(data.samples, data.frame);
    } catch { // ältere Browser
      tap = ctx.createScriptProcessor(1024, 1, 1);
      tap.onaudioprocess = (e) => sink?.(e.inputBuffer.getChannelData(0), Math.round(e.playbackTime * ctx.sampleRate));
    }
    source.connect(tap);
    tap.connect(mute);
    input = { stream, nodes: [source, tap, mute] };
  } catch (e) {
    stream?.getTracks().forEach((t) => t.stop());
    session('playback');
    throw e;
  }
}

export function close() {
  sink = null;
  if (!input) return;
  input.stream.getTracks().forEach((t) => t.stop());
  input.nodes.forEach((n) => n.disconnect());
  input = null;
  session('playback');
}

export function explain(e) {
  if (e?.name === 'NotFoundError') return 'Kein Mikrofon gefunden.';
  if (e?.name === 'NotAllowedError' || e?.name === 'SecurityError') return 'Kein Zugriff auf das Mikrofon. Erlaube es im Browser. In der Claude-App ist es gesperrt, öffne die Seite dort im Browser.';
  return 'Das Mikrofon konnte nicht gestartet werden. Vielleicht nutzt es gerade eine andere App.';
}

export async function devices() {
  try { return (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput' && d.deviceId); } catch { return []; }
}

/** Erkennt laufend Schläge: onStroke(ins[], zeit auf der Audiouhr, unsicher), onLevel(pegel). */
export function recognize(onStroke, onLevel) {
  const rate = audio.context().sampleRate;
  const l = new Listener(rate, (hit) => {
    const { ins, unsure } = classify(kit.profile, hit);
    if (ins.length) onStroke(ins, hit.frame / rate - audio.outputDelay() - kit.offset / 1000, unsure);
  }, kit.profile);
  sink = (samples, frame) => { l.push(samples, frame); onLevel(l.level); };
}

const NEED = 8;
const WALK = 8; // Sekunden, um zum Set zu gehen
const BEAT = 0.75;

/**
 * Einlernen ohne Hände am Handy. show({ step, count, need, hint, level }) hält die Anzeige aktuell.
 * Schritte: walk → quiet → bd → sn → hc → click → done | failed
 */
export function teach(device, show) {
  const ctx = audio.context();
  const rate = ctx.sampleRate;
  const steps = ['walk', 'quiet', ...LEARNED, 'click'];
  const examples = {};
  const begin = ctx.currentTime;
  let step = 0;
  let since = begin;
  let pause = 0; // bis dahin wird nichts gewertet
  let listener;
  let floor;
  let hits = [];
  let profile;
  let clicks = null;
  let deltas = [];
  let level = 0;
  let timer;

  const stop = () => { clearInterval(timer); close(); };
  const next = () => { step++; since = ctx.currentTime; hits = []; pause = since + 2; setUp(); };
  function setUp() {
    const id = steps[step];
    if (id === 'quiet') listener = new Listener(rate, () => {});
    else if (LEARNED.includes(id)) listener = new Listener(rate, (h) => {
      if (h.frame / rate < pause) return;
      hits = collect(hits, h);
      if (hits.length >= NEED) { examples[id] = hits; next(); }
    }, { floor, minGap: 0.25 });
    else if (id === 'click') {
      profile = learn(examples, floor);
      clicks = { t0: ctx.currentTime + 3, n: 0 };
      listener = new Listener(rate, (h) => {
        if (!classify(profile, h).ins.includes('sn')) return;
        const beat = (h.frame / rate - audio.outputDelay() - clicks.t0) / BEAT;
        if (beat < -0.4) return;
        deltas.push((beat - Math.round(beat)) * BEAT * 1000);
        if (deltas.length >= NEED + 2) finish();
      }, profile);
    }
  }
  function finish() {
    const s = deltas.slice(2).sort((a, b) => a - b);
    stop();
    if (s[6] - s[1] > 90) { show({ step: 'failed' }); return; }
    keep({ profile, offset: Math.round((s[3] + s[4]) / 2), device });
    const found = Object.fromEntries(LEARNED.map((id) => [id, examples[id].filter((h) => classify(profile, h).ins.join() === id).length]));
    show({ step: 'done', found, need: NEED });
  }
  sink = (samples, frame) => {
    listener?.push(samples, frame);
    level = Math.max(level * 0.8, listener?.level ?? 0);
  };
  timer = setInterval(() => {
    const now = ctx.currentTime;
    const id = steps[step];
    if (id === 'walk' && now - since > WALK) next();
    else if (id === 'quiet' && now - since > 1.5 && listener.floor) { floor = listener.floor; next(); }
    while (clicks && clicks.t0 + clicks.n * BEAT < now + 0.15) audio.click(clicks.t0 + clicks.n++ * BEAT, 1);
    show({
      step: steps[step], level, need: NEED,
      count: steps[step] === 'walk' ? Math.max(1, Math.ceil(WALK - (now - since))) : steps[step] === 'click' ? Math.max(0, deltas.length - 2) : hits.length,
      hint: now - since > 15 && !hits.length && !deltas.length,
    });
  }, 60);
  return stop;
}
