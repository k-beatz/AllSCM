// Reicht den Mikrofonton mit genauem Zeitstempel an die Seite weiter.
registerProcessor('mic-tap', class extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Float32Array(512); this.n = 0; }
  process([input]) {
    const ch = input[0];
    if (!ch) return true;
    if (!this.n) this.start = currentFrame;
    this.buf.set(ch, this.n);
    this.n += ch.length;
    if (this.n >= this.buf.length) { this.port.postMessage({ frame: this.start, samples: this.buf.slice() }); this.n = 0; }
    return true;
  }
});
