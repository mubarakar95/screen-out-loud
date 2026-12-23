// Small image helpers. An image is { data: RGBA bytes, width, height }, the same shape as ImageData.

/** Shrink by averaging every pixel that falls in a cell. Returns RGB bytes. */
export function shrink(img, w, h) {
  const { data, width: W, height: H } = img, sums = new Float64Array(w * 3), out = new Uint8ClampedArray(w * h * 3);
  const spans = (from, to) => Array.from({ length: to }, (_, i) => {
    const a = (i * from) / to, b = ((i + 1) * from) / to, cells = [];
    for (let p = Math.floor(a); p < Math.min(from, Math.ceil(b - 1e-9)); p++) cells.push([p, Math.min(p + 1, b) - Math.max(p, a)]);
    return cells;
  });
  const cols = spans(W, w), rows = spans(H, h), area = (W / w) * (H / h);
  for (let y = 0; y < h; y++) {
    sums.fill(0);
    for (const [sy, wy] of rows[y])
      for (let x = 0; x < w; x++)
        for (const [sx, wx] of cols[x]) {
          const p = (sy * W + sx) * 4, k = wx * wy;
          sums[x * 3] += data[p] * k; sums[x * 3 + 1] += data[p + 1] * k; sums[x * 3 + 2] += data[p + 2] * k;
        }
    for (let i = 0; i < w * 3; i++) out[y * w * 3 + i] = sums[i] / area;
  }
  return out;
}

export function crop(img, x0, y0, x1, y1) {
  x0 = Math.max(0, x0); y0 = Math.max(0, y0); x1 = Math.min(img.width, x1); y1 = Math.min(img.height, y1);
  const width = Math.max(1, x1 - x0), height = Math.max(1, y1 - y0), data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) data.set(img.data.subarray(((y0 + y) * img.width + x0) * 4, ((y0 + y) * img.width + x0 + width) * 4), y * width * 4);
  return { data, width, height };
}

/** Bilinear resize into the planar BGR floats (-1 to 1) that the text models expect. `padded` leaves empty space on the right. */
export function tensorOf(img, w, h, padded = w) {
  const { data, width: W, height: H } = img, out = new Float32Array(3 * h * padded);
  const at = (i, from, to) => { const p = Math.max(0, Math.min(from - 1, ((i + 0.5) * from) / to - 0.5)), a = Math.floor(p); return [a, Math.min(from - 1, a + 1), p - a]; };
  const cols = Array.from({ length: w }, (_, x) => at(x, W, w));
  for (let y = 0; y < h; y++) {
    const [ya, yb, fy] = at(y, H, h);
    for (let x = 0; x < w; x++) {
      const [xa, xb, fx] = cols[x];
      for (let c = 0; c < 3; c++) {
        const v = (data[(ya * W + xa) * 4 + c] * (1 - fx) + data[(ya * W + xb) * 4 + c] * fx) * (1 - fy)
                + (data[(yb * W + xa) * 4 + c] * (1 - fx) + data[(yb * W + xb) * 4 + c] * fx) * fy;
        out[(2 - c) * h * padded + y * padded + x] = v / 127.5 - 1;
      }
    }
  }
  return out;
}

/** Grow (or shrink, with `grow` false) the marked cells of a mask by a square of size 2r+1. */
export function spread(mask, w, h, r, grow = true) {
  const want = grow ? 1 : 0, pass = (src, step, across, lines, jump) => {
    const out = new Uint8Array(src.length).fill(1 - want);
    for (let l = 0; l < lines; l++)
      for (let i = 0; i < across; i++)
        if (src[l * jump + i * step] === want)
          for (let k = Math.max(0, i - r); k <= Math.min(across - 1, i + r); k++) out[l * jump + k * step] = want;
    return out;
  };
  return pass(pass(mask, 1, w, h, w), w, h, w, 1);
}

/** A quarter turn, so text that runs upwards reads left to right. */
export function turned({ data, width: W, height: H }) {
  const out = new Uint32Array(W * H), from = new Uint32Array(data.buffer, data.byteOffset, W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) out[x * H + H - 1 - y] = from[y * W + x];
  return { data: new Uint8ClampedArray(out.buffer), width: H, height: W };
}
