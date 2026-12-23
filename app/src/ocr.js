// Read the words in a picture with the PP-OCRv6 models. `ort` is ONNX Runtime, for the browser or for Node.
import { crop, tensorOf, turned } from "./image.js";

const MIN_SCORE = 0.75;

export class Reader {
  constructor(ort, detector, recognizer, characters) {
    Object.assign(this, { ort, detector, recognizer });
    this.characters = ["", ...characters, " "];
  }

  async run(session, data, dims) {
    const input = new this.ort.Tensor("float32", data, dims), out = Object.values(await session.run({ [session.inputNames[0]]: input }))[0];
    return { data: out.data, dims: out.dims };
  }

  async read(img) {
    const boxes = await this.find(img), lines = [];
    for (const box of boxes) {
      let part = crop(img, ...box);
      if (part.height >= 1.5 * part.width) part = turned(part);     // sideways labels, such as a chart's side axis
      const { width: w, height: h } = part;
      const width = Math.max(8, Math.ceil((48 * w) / h)), padded = Math.max(320, width);
      const { data, dims } = await this.run(this.recognizer, tensorOf(part, width, 48, padded), [1, 3, 48, padded]);
      const { text, score } = this.spell(data, dims[1], dims[2]);
      if (score >= MIN_SCORE && text.trim()) lines.push({ text: text.trim(), box, score, rows: 1 });
    }
    return lines.sort((a, b) => Math.floor(a.box[1] / 12) - Math.floor(b.box[1] / 12) || a.box[0] - b.box[0]);
  }

  /** Most likely letter at each step, dropping repeats and blanks. */
  spell(data, steps, letters) {
    let text = "", sum = 0, n = 0, last = 0;
    for (let s = 0; s < steps; s++) {
      let best = 0, top = -Infinity;
      for (let c = 0, p = s * letters; c < letters; c++, p++) if (data[p] > top) { top = data[p]; best = c; }
      if (best && best !== last) { text += this.characters[best] ?? ""; sum += top; n++; }
      last = best;
    }
    return { text, score: n ? sum / n : 0 };
  }

  /** Boxes around lines of text, as x0, y0, x1, y1 in pixels. */
  async find(img) {
    const { width: W, height: H } = img, ratio = Math.max(1, 736 / Math.min(W, H)), limit = Math.min(1, 2000 / Math.max(W, H));
    const size = (v) => Math.max(32, Math.round((v * ratio * limit) / 32) * 32), w = size(W), h = size(H);
    const { data: heat } = await this.run(this.detector, tensorOf(img, w, h), [1, 3, h, w]);
    const on = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (heat[i] > 0.3) { on[i] = 1; if (x + 1 < w) on[i + 1] = 1; if (y + 1 < h) { on[i + w] = 1; if (x + 1 < w) on[i + w + 1] = 1; } }
    }
    const boxes = [], stack = [];
    for (let start = 0; start < on.length; start++) {
      if (on[start] !== 1) continue;
      let l = w, r = 0, t = h, b = 0;
      on[start] = 2; stack.push(start);
      while (stack.length) {
        const i = stack.pop(), x = i % w, y = (i - x) / w;
        l = Math.min(l, x); r = Math.max(r, x); t = Math.min(t, y); b = Math.max(b, y);
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx, ny = y + dy, n = ny * w + nx;
          if (nx >= 0 && ny >= 0 && nx < w && ny < h && on[n] === 1) { on[n] = 2; stack.push(n); }
        }
      }
      const bw = r - l, bh = b - t;
      if (Math.min(bw, bh) < 3) continue;
      let sum = 0;
      for (let y = t; y <= b; y++) for (let x = l; x <= r; x++) sum += heat[y * w + x];
      if (sum / ((bw + 1) * (bh + 1)) < 0.5) continue;
      const grow = (bw * bh * 1.6) / (2 * (bw + bh)), px = (v, from, to) => Math.max(0, Math.min(to - 1, Math.round((v / from) * to)));
      const box = [px(l - grow, w, W), px(t - grow, h, H), px(r + grow, w, W), px(b + grow, h, H)];
      if (box[2] - box[0] > 3 && box[3] - box[1] > 3) boxes.push(box);
    }
    return boxes;
  }
}
