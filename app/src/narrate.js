// Decide what to tell the listener about a change: only what they can't hear from the speaker.
// Same rules as screenoutloud/narrate.py, but the title is said at once and a picture's description follows when it's ready.
import { crop, shrink } from "./image.js";
import { ADDRESS, added, heightOf, joined, saidShare, titleOf, words } from "./text.js";

export const SAID = 0.7;       // counts as already spoken when this share of its words was heard
const READABLE = 0.022;        // text smaller than this share of the screen height isn't read out by itself
const SMALL = 0.06;            // a change smaller than this share of the screen is located, not described
const MAX_WORDS = 24;

/** Share of the screen that is drawn on but isn't text. */
export function pictureShare(screen, lines) {
  const w = 160, h = 120, small = shrink(screen, w, h).map((v) => Math.floor(v / 24)), counts = new Map();
  for (let i = 0; i < small.length; i += 3) { const k = small[i] * 10000 + small[i + 1] * 100 + small[i + 2]; counts.set(k, (counts.get(k) ?? 0) + 1); }
  const common = [...counts].reduce((a, b) => (b[1] > a[1] ? b : a))[0], back = [Math.floor(common / 10000), Math.floor(common / 100) % 100, common % 100];
  const drawn = Uint8Array.from({ length: w * h }, (_, i) => {
    const x = i % w;
    return x >= 10 && x < w - 4 && back.some((b, c) => Math.abs(small[i * 3 + c] - b) > 1) ? 1 : 0;
  });
  for (const { box: [x0, y0, x1, y1] } of lines) {
    if (y1 - y0 < READABLE * screen.height) continue;
    for (let y = Math.max(0, Math.floor((y0 / screen.height) * h) - 2); y < Math.min(h, Math.floor((y1 / screen.height) * h) + 3); y++)
      drawn.fill(0, y * w + Math.max(0, Math.floor((x0 / screen.width) * w) - 2), y * w + Math.min(w, Math.floor((x1 / screen.width) * w) + 3));
  }
  return drawn.reduce((a, b) => a + b, 0) / drawn.length;
}

export function shorten(texts, limit = MAX_WORDS) {
  const out = [];
  let used = 0;
  for (const [i, t] of texts.entries()) {
    const all = t.split(/\s+/), left = texts.length - i;
    if (out.length && used + all.length > limit) return `${out.join(". ")}. And ${left} more line${left > 1 ? "s" : ""}`;
    out.push(all.slice(0, limit).join(" "));
    used += all.length;
  }
  return out.join(". ");
}

/** Where a box is, in plain words. */
export function place(box, screen) {
  const x = (box[0] + box[2]) / 2 / screen.width, y = (box[1] + box[3]) / 2 / screen.height;
  const spot = [y < 0.36 ? "top" : y > 0.64 ? "bottom" : "", x < 0.36 ? "left" : x > 0.64 ? "right" : ""].filter(Boolean).join(" ");
  return `the ${spot || "middle"}`;
}

export const clean = (text) => text.replace(/^[\s•\-–·]+|[\s•\-–·]+$/g, "").replace(/[.:!; ]+$/, "");
const sentence = (parts) => (parts.length ? parts.join(". ").replace(/[.\s]*$/, ".") : "");

export class Narrator {
  constructor(reader) { this.reader = reader; this.lines = []; this.title = ""; }

  /**
   * Returns { text, detail, picture }. `text` is said now and may be empty. `picture`, when there is one to describe,
   * is { image, title, part, otherwise }: `otherwise` is what to say if no description comes.
   */
  async tell(change, speech = "", describes = false) {
    if (change.kind === "camera") {
      this.lines = []; this.title = "";
      return { kind: "camera", text: "Only the camera is showing now.", detail: "", title: "", picture: null };
    }
    const { screen, kind, box } = change, h = screen.height, before = this.lines, lastTitle = this.title;
    this.lines = joined(await this.reader.read(screen));
    this.title = titleOf(this.lines, h);
    const big = this.lines.filter((l) => heightOf(l) / l.rows >= READABLE * h);
    const fresh = added(before, big).filter((l) => l.text !== this.title).map((l) => clean(l.text))
      .filter((t) => words(t).length && !ADDRESS.test(t) && saidShare(t, speech) < SAID)
      .filter((t) => words(t).some((w) => /^\p{L}{3,}$/u.test(w)));   // numbers scattered on a drawing mean nothing read one by one
    const parts = [], same = (a, b) => [...new Set(words(a))].sort().join() === [...new Set(words(b))].sort().join();
    if (this.title && !same(this.title, lastTitle) && saidShare(this.title, speech) < SAID)
      parts.push(`${kind === "new" ? "New slide" : "Title now reads"}: ${clean(this.title)}`);
    const reading = fresh.length ? (kind === "new" ? "" : "Added: ") + shorten(fresh) : "";
    const drawn = pictureShare(screen, this.lines) > 0.1, wanted = drawn && (kind === "new" || (!fresh.length && !parts.length));

    let picture = null;
    if (wanted && kind === "update" && (box[2] - box[0]) * (box[3] - box[1]) < SMALL * screen.width * h)
      parts.push(`Something small was marked in ${place(box, screen)} of the screen`);   // the model guesses at specks
    else if (wanted && describes) picture = { ...view(screen, kind === "new" ? null : box), title: this.title, otherwise: sentence(reading ? [reading] : []) };
    else if (reading) parts.push(reading);
    else if (wanted && kind === "new") parts.push("There is a picture I can't describe");
    return { kind, text: sentence(parts), detail: this.lines.map((l) => l.text).join("\n"), title: this.title, picture };
  }
}

/** What the picture model should look at: the whole screen, or the part that changed. */
export function view(screen, box) {
  if (!box) return { image: screen, part: false };
  const pad = Math.floor(0.06 * screen.width);
  return { image: crop(screen, box[0] - pad, box[1] - pad, box[2] + pad, box[3] + pad), part: true };
}
