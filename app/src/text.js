// Tell which words on the screen matter and which the speaker has already said. Same rules as screenoutloud/text.py.
const COMMON = new Set(`a an and are as at be been but by can could did do does for from get go had has have he her here him his how i if in
into is it its just like me my no not now of on or our out she so some than that the their them then there these they this those
to too up us was we were what when where which who will with would you your`.split(/\s+/));

export const words = (text) => (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])
  .filter((w) => !COMMON.has(w)).map((w) => (w.length > 3 ? w.replace(/(ing|ed|es|s)$/, "") : w));

export function saidShare(text, speech) {
  const mine = words(text);
  if (!mine.length) return 1;
  const spoken = new Set(words(speech));
  return mine.filter((w) => spoken.has(w)).length / mine.length;
}

export const heightOf = (l) => l.box[3] - l.box[1];

/** Put wrapped lines back together: same size, same left edge, close below. */
export function joined(lines) {
  const out = [];
  for (const line of lines) {
    const i = out.findIndex((up) => {
      const each = heightOf(up) / up.rows, h = Math.min(heightOf(line), each), gap = line.box[1] - up.box[3];
      return Math.abs(heightOf(line) - each) < 0.3 * h && Math.abs(line.box[0] - up.box[0]) < 0.6 * h
        && gap > -0.4 * h && gap < 0.8 * h && /^\p{Ll}/u.test(line.text);
    });
    if (i < 0) { out.push(line); continue; }
    const up = out[i];
    out[i] = { text: `${up.text} ${line.text}`, score: Math.min(up.score, line.score), rows: up.rows + 1,
      box: [Math.min(up.box[0], line.box[0]), up.box[1], Math.max(up.box[2], line.box[2]), line.box[3]] };
  }
  return out;
}

/** The topmost of the largest text in the upper half, if it's clearly a heading. */
export function titleOf(lines, height) {
  const size = (l) => heightOf(l) / l.rows;
  const top = lines.filter((l) => l.box[1] < height / 2 && /\p{L}{3}/u.test(l.text) && l.box[2] - l.box[0] > size(l));
  if (!top.length) return "";
  const biggest = Math.max(...top.map(size));
  if (biggest < 0.03 * height) return "";
  return top.filter((l) => size(l) >= 0.75 * biggest).reduce((a, b) => (b.box[1] < a.box[1] ? b : a)).text;
}

export const ADDRESS = /\S+@\S+|https?:|www\.|[\p{L}\p{N}_]+\.(com|org|net|io|ae|gov|edu)(?![\p{L}\p{N}_])/iu;

/** Lines in `after` that weren't on the screen in `before`. */
export function added(before, after) {
  const old = before.map((l) => new Set(words(l.text)));
  return after.filter((l) => {
    const mine = [...new Set(words(l.text))];
    return mine.length && !old.some((o) => mine.filter((w) => o.has(w)).length >= 0.7 * mine.length);
  });
}
