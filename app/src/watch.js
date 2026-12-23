// Notice when a shared screen really changes, and ignore the speaker moving in a camera tile.
// Same method as screenoutloud/watch.py: feed pictures at a steady pace, get one change once the picture has settled.
import { crop, shrink, spread } from "./image.js";

export const W = 128, H = 72;
const percentile = (sorted, p) => { const i = (sorted.length - 1) * p, a = Math.floor(i); return sorted[a] + (sorted[Math.min(sorted.length - 1, a + 1)] - sorted[a]) * (i - a); };

export class ScreenWatcher {
  constructor({ fps = 2, differs = 22, minShare = 0.004, newShare = 0.3, settle = 1, learn = 10, forget = 90 } = {}) {
    Object.assign(this, { differs, minShare, newShare });
    this.settleFrames = Math.max(1, Math.round(settle * fps));
    this.rate = 1 / Math.max(1, learn * fps);
    this.forget = 1 / Math.max(1, forget * fps);
    this.busy = new Float32Array(W * H);
    this.camera = new Uint8Array(W * H);
    this.previous = this.reference = this.started = this.tile = null;
    this.still = this.lasted = 0;
    this.cameraOnly = this.jumping = false;
  }

  moved(a, b) {
    const out = new Uint8Array(W * H);
    for (let i = 0, p = 0; i < out.length; i++, p += 3)
      out[i] = Math.max(Math.abs(a[p] - b[p]), Math.abs(a[p + 1] - b[p + 1]), Math.abs(a[p + 2] - b[p + 2])) > this.differs ? 1 : 0;
    return out;
  }

  /** The largest rectangle that leaves out the camera tile. Its outline grows at once and shrinks slowly. */
  screenRect() {
    const xs = [], ys = [];
    this.camera.forEach((on, i) => { if (on) { xs.push(i % W); ys.push(Math.floor(i / W)); } });
    if (xs.length >= 0.01 * W * H) {
      xs.sort((a, b) => a - b); ys.sort((a, b) => a - b);
      const now = [percentile(xs, 0.02), percentile(xs, 0.98), percentile(ys, 0.02), percentile(ys, 0.98)];
      this.tile = this.tile
        ? this.tile.map((t, i) => { const grown = i % 2 ? Math.max(now[i], t) : Math.min(now[i], t); return grown + this.forget * (now[i] - grown); })
        : now;
    }
    if (!this.tile) return [0, 0, W, H];
    const [x0, x1, y0, y1] = this.tile.map(Math.round);
    const size = (r) => Math.max(0, r[2] - r[0]) * Math.max(0, r[3] - r[1]);
    return [[x1 + 2, 0, W, H], [0, 0, x0 - 1, H], [0, y1 + 2, W, H], [0, 0, W, y0 - 1]].reduce((a, b) => (size(b) > size(a) ? b : a));
  }

  feed(frame, time) {
    const small = shrink(frame, W, H);
    if (!this.previous) { this.previous = small; this.started = time; return null; }
    const moved = this.moved(small, this.previous);
    this.previous = small;
    // One big jump is a new slide and teaches the camera mask nothing. Jump after jump is a video.
    const jump = moved.reduce((a, b) => a + b, 0) / moved.length >= 0.35, firstJump = jump && !this.jumping;
    this.jumping = jump;
    if (!firstJump) for (let i = 0; i < moved.length; i++) this.busy[i] += this.rate * (moved[i] - this.busy[i]);
    const seed = Uint8Array.from(this.busy, (b) => (b > 0.12 ? 1 : 0));
    this.camera = spread(spread(spread(seed, W, H, 2), W, H, 2, false), W, H, 1);

    const [x0, y0, x1, y1] = this.screenRect();
    if ((x1 - x0) * (y1 - y0) < 0.25 * W * H) {
      this.started = this.reference = null;
      if (this.cameraOnly) return null;
      this.cameraOnly = true;
      return { time, settled: time, kind: "camera", share: 1, screen: frame, box: [0, 0, frame.width, frame.height] };
    }
    this.cameraOnly = false;
    const fromReference = this.reference && this.moved(small, this.reference);
    let total = 0, moving = 0, count = 0, l = W, t = H, r = -1, b = -1;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const i = y * W + x;
      if (this.camera[i]) continue;
      total++; moving += moved[i];
      if (!fromReference || fromReference[i]) { count++; l = Math.min(l, x); r = Math.max(r, x); t = Math.min(t, y); b = Math.max(b, y); }
    }
    total = Math.max(1, total);
    this.still = moving / total < this.minShare / 2 ? this.still + 1 : 0;
    const share = count / total;
    if (share < this.minShare) { this.started = null; return null; }
    if (this.started === null) { this.started = time; this.lasted = 0; }
    this.lasted++;
    if (Math.min(this.still, this.lasted - 1) < this.settleFrames) return null;

    const sx = frame.width / W, sy = frame.height / H, left = Math.floor(x0 * sx), top = Math.floor(y0 * sy);
    const change = {
      time: this.started, settled: time, kind: !this.reference || share >= this.newShare ? "new" : "update", share,
      screen: crop(frame, left, top, Math.floor(x1 * sx), Math.floor(y1 * sy)),
      box: [Math.max(0, Math.floor(l * sx) - left), Math.max(0, Math.floor(t * sy) - top), Math.floor((r + 1) * sx) - left, Math.floor((b + 1) * sy) - top],
    };
    this.reference = small; this.started = null;
    return change;
  }
}
