// Says things out loud at a good moment: in a pause if there is one soon, and never something the screen has moved on from.
import { SAID } from "./narrate.js";
import { saidShare } from "./text.js";

const PATIENCE = 6000, OLD = 25000;

export class Speaker {
  /** `voice` speaks: voice(text, done) and voice.stop(). `heard` returns what was just said in the meeting. */
  constructor(voice, { heard = () => "", now = () => Date.now(), onSpoken = () => {} } = {}) {
    Object.assign(this, { voice, heard, now, onSpoken });
    this.queue = []; this.talking = false; this.someoneSpeaks = false; this.timer = null;
  }

  /** `replaces` drops everything still waiting, because it was about an older screen. */
  add(text, { replaces = false, urgent = false } = {}) {
    if (replaces) this.queue = [];
    if (urgent) { this.stop(); this.queue = []; }
    if (text) this.queue.push({ text, urgent, since: this.now() });
    this.go();
  }

  speaking(on) { this.someoneSpeaks = on; if (!on) this.go(); }

  go() {
    clearTimeout(this.timer);
    if (this.talking) return;
    const next = this.queue[0];
    if (!next) return;
    const waited = this.now() - next.since;
    if (!next.urgent && waited > OLD) { this.queue.shift(); return this.go(); }
    if (!next.urgent && this.someoneSpeaks && waited < PATIENCE) { this.timer = setTimeout(() => this.go(), PATIENCE - waited); return; }
    this.queue.shift();
    // the speaker may have said it while this was waiting
    if (!next.urgent && saidShare(next.text.replace(/^(New slide|Added|Title now reads|Picture): /, ""), this.heard()) >= SAID) return this.go();
    this.talking = true;
    const turn = (this.turn = {});
    this.onSpoken(next.text);
    this.voice(next.text, () => { if (this.turn === turn) { this.talking = false; this.go(); } });
  }

  stop() { this.turn = null; this.talking = false; this.voice.stop(); }
  clear() { clearTimeout(this.timer); this.queue = []; this.stop(); }
}
