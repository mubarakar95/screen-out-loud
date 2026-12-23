// Tell speech from pauses by loudness, and cut the sound into stretches of speech.
export const RATE = 16000, STEP = 0.05;
const N = RATE * STEP, HISTORY = 30 / STEP;

export class SpeechCutter {
  constructor({ pause = 0.35, longest = 8, shortest = 0.4 } = {}) {
    Object.assign(this, { pause, longest, shortest });
    this.levels = []; this.rest = new Float32Array(0); this.held = []; this.quietFor = 1; this.speaking = false; this.loudest = 0;
  }

  /** Add 16 kHz sound. Returns finished stretches of speech. `speaking` says whether someone is talking right now. */
  feed(samples) {
    const all = new Float32Array(this.rest.length + samples.length), done = [];
    all.set(this.rest); all.set(samples, this.rest.length);
    let i = 0;
    for (; i + N <= all.length; i += N) {
      const step = all.slice(i, i + N), level = Math.sqrt(step.reduce((a, v) => a + v * v, 0) / N);
      this.levels.push(level);
      if (this.levels.length > HISTORY) this.levels.shift();
      const sorted = [...this.levels].sort((a, b) => a - b), floor = sorted[Math.floor(sorted.length * 0.05)], loud = sorted[Math.floor(sorted.length * 0.8)];
      const quiet = level < Math.max(0.0008, floor + 0.18 * (loud - floor));
      this.quietFor = quiet ? this.quietFor + STEP : 0;
      this.speaking = this.quietFor < this.pause;
      if (this.speaking || this.held.length) this.held.push(step);
      else this.before = step;                               // keep the breath before the first word
      const length = this.held.length * STEP;
      if (this.held.length && (!this.speaking || length >= this.longest)) {
        if (length - this.quietFor >= this.shortest) done.push(this.take());
        this.held = [];
      }
    }
    this.rest = all.slice(i);
    return done;
  }

  take() {
    const steps = this.before ? [this.before, ...this.held] : this.held, out = new Float32Array(steps.length * N);
    steps.forEach((s, k) => out.set(s, k * N));
    this.before = null;
    return out;
  }
}

/** Mix to one channel and bring it to 16 kHz, averaging so high tones don't fold back. Keeps its place between calls. */
export class Downsampler {
  constructor(rate) { this.ratio = rate / RATE; this.rest = new Float32Array(0); this.at = 0; }
  feed(samples) {
    const all = new Float32Array(this.rest.length + samples.length);
    all.set(this.rest); all.set(samples, this.rest.length);
    const out = [];
    let p = this.at;
    for (; p + this.ratio <= all.length; p += this.ratio) {
      let sum = 0, n = 0;
      for (let k = Math.floor(p); k < Math.ceil(p + this.ratio) && k < all.length; k++) { sum += all[k]; n++; }
      out.push(sum / n);
    }
    const used = Math.floor(p);
    this.rest = all.slice(used); this.at = p - used;
    return Float32Array.from(out);
  }
}
