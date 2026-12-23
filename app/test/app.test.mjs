import assert from "node:assert/strict";
import { test } from "node:test";
import { question, tidy } from "../src/describe.js";
import { crop, shrink, spread, turned } from "../src/image.js";
import { Narrator, place, shorten } from "../src/narrate.js";
import { Downsampler, RATE, SpeechCutter } from "../src/sound.js";
import { Speaker } from "../src/speaker.js";
import { added, joined, saidShare, titleOf, words } from "../src/text.js";
import { ScreenWatcher } from "../src/watch.js";

const paint = (width, height, rects = []) => {
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  for (const [x0, y0, x1, y1, r, g, b] of rects) for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) data.set([r, g, b, 255], (y * width + x) * 4);
  return { data, width, height };
};
const line = (text, y, h = 40, x = 100) => ({ text, box: [x, y, x + text.length * h * 0.5, y + h], score: 1, rows: 1 });

test("shrinking averages, cropping stays inside, turning keeps every pixel", () => {
  assert.deepEqual([...shrink(paint(4, 2, [[0, 0, 2, 2, 0, 0, 0]]), 2, 1)], [0, 0, 0, 255, 255, 255]);
  assert.deepEqual([...shrink(paint(2, 1, [[0, 0, 1, 1, 1, 1, 1]]), 1, 1)], [128, 128, 128]);
  assert.deepEqual((({ width, height }) => [width, height])(crop(paint(10, 10), -5, 4, 50, 8)), [10, 4]);
  const t = turned(paint(3, 2, [[0, 1, 1, 2, 9, 9, 9]]));           // bottom left goes to the top left
  assert.deepEqual([t.width, t.height, t.data[0]], [2, 3, 9]);
});

test("spreading grows and shrinks a mask", () => {
  const m = new Uint8Array(25); m[12] = 1;
  const big = spread(m, 5, 5, 1);
  assert.equal(big.reduce((a, b) => a + b), 9);
  assert.equal(spread(big, 5, 5, 1, false).reduce((a, b) => a + b), 1);
});

test("a new slide is reported once, a small addition as an update, and stillness not at all", () => {
  const w = new ScreenWatcher(), seen = [], a = paint(640, 360, [[0, 0, 640, 360, 20, 20, 20]]), b = paint(640, 360, [[0, 0, 640, 360, 240, 200, 90]]), c = paint(640, 360, [[0, 0, 640, 360, 240, 200, 90], [400, 200, 500, 260, 0, 0, 200]]);
  for (let i = 0; i < 60; i++) { const got = w.feed(i < 20 ? a : i < 40 ? b : c, i / 2); if (got) seen.push([got.kind, got.time]); }
  assert.deepEqual(seen, [["new", 0], ["new", 10], ["update", 20]]);
});

test("someone moving in a camera tile isn't a change", () => {
  const w = new ScreenWatcher(), seen = [];
  for (let i = 0; i < 120; i++) {
    const got = w.feed(paint(640, 360, [[180, 0, 640, 360, 30, 60, 90], [20 + (i % 3) * 20, 100, 90 + (i % 3) * 20, 260, 200, 120, 80]]), i / 2);
    if (got && i > 40) seen.push(got);
  }
  assert.equal(seen.length, 0);
});

test("words, repeats and headings", () => {
  assert.deepEqual(words("The Polygons are fixed"), ["polygon", "fix"]);
  assert.equal(saidShare("Wrapped polygons", "we have these wrapped polygons here"), 1);
  assert.equal(titleOf([line("Big heading", 40, 60), line("body text here", 200, 24)], 720), "Big heading");
  assert.deepEqual(joined([line("A long line that", 100), line("goes on", 145)]).map((l) => l.text), ["A long line that goes on"]);
  assert.deepEqual(added([line("One thing", 10)], [line("One thing", 10), line("Second point", 80)]).map((l) => l.text), ["Second point"]);
  assert.equal(shorten(["one two three", "four five six", "seven"], 6), "one two three. four five six. And 1 more line");
  assert.equal(place([900, 600, 1000, 700], { width: 1000, height: 720 }), "the bottom right");
});

const slide = (kind = "new", rects = []) => ({ kind, screen: paint(1280, 720, rects), box: [0, 0, 1280, 720] });
const narrator = (...reads) => new Narrator({ read: async () => reads.shift() });

test("the title and text are read, then only what was added", async () => {
  const n = narrator([line("Our plan", 40, 60), line("Buy flour", 200)], [line("Our plan", 40, 60), line("Buy flour", 200), line("Bake bread", 280)]);
  assert.equal((await n.tell(slide())).text, "New slide: Our plan. Buy flour.");
  assert.equal((await n.tell(slide("update"))).text, "Added: Bake bread.");
});

test("what the speaker just said is left out", async () => {
  const told = await narrator([line("Our plan", 40, 60), line("Buy flour", 200)]).tell(slide(), "so our plan is that we buy some flour");
  assert.equal(told.text, "");
  assert.match(told.detail, /Buy flour/);
});

test("a picture is described when possible, and admitted to when not", async () => {
  const drawn = [[300, 200, 1000, 650, 200, 30, 30]], lines = () => [line("Sales", 40, 60)];
  const yes = await narrator(lines()).tell(slide("new", drawn), "", true), no = await narrator(lines()).tell(slide("new", drawn), "", false);
  assert.equal(yes.text, "New slide: Sales.");
  assert.equal(yes.picture.part, false);
  assert.equal(no.text, "New slide: Sales. There is a picture I can't describe.");
  assert.equal(no.picture, null);
});

test("a tiny mark is located, not guessed at", async () => {
  const n = narrator([line("Sales", 40, 60)], [line("Sales", 40, 60)]), drawn = [[300, 200, 1000, 650, 200, 30, 30]];
  await n.tell(slide("new", drawn), "", true);
  const told = await n.tell({ ...slide("update", drawn), box: [1150, 640, 1200, 690] }, "", true);
  assert.equal(told.text, "Something small was marked in the bottom right of the screen.");
  assert.equal(told.picture, null);
});

test("guesses, filler and repeats are cut from a description", () => {
  assert.equal(tidy("The image shows a brown stripe on yellow, likely a pipe or tube. It is a diagram. It suggests progress."), "A brown stripe on yellow. It is a diagram.");
  assert.equal(tidy("It appears to be a chart."), "");
  assert.equal(tidy("A map at 170.5 degrees. A map at 170.5 degrees."), "A map at 170.5 degrees.");
  assert.equal(tidy("The image shows a 3D model of a horizontal structure with brown lines."), "A horizontal structure with brown lines.");
  assert.equal(tidy("A blue 3D model of a landmass. A 3D model of a house."), "A blue landmass. A house.");
  assert.equal(tidy("A purple shape with the numbers 41, 42, 4"), "A purple shape with the numbers 41, 42.");
  assert.match(question("Sales", false), /"Sales"/);
});

const tone = (seconds, loud) => Float32Array.from({ length: Math.round(seconds * RATE) }, (_, i) => loud * Math.sin(i / 5));
test("speech is cut at pauses, and long speech is cut anyway", () => {
  const c = new SpeechCutter(), all = [];
  for (const s of [tone(1, 0.0005), tone(2, 0.3), tone(1, 0.0005), tone(20, 0.3), tone(1, 0.0005)]) all.push(...c.feed(s));
  assert.ok(all.length >= 3 && Math.abs(all[0].length / RATE - 2.4) < 0.3, all.map((a) => a.length / RATE).join());
  assert.ok(all.every((a) => a.length / RATE <= 8.2));
  assert.equal(c.speaking, false);
});

test("sound is brought to 16 kHz without losing its place between pieces", () => {
  const d = new Downsampler(44100);
  let n = 0;
  for (let i = 0; i < 100; i++) n += d.feed(new Float32Array(441).fill(0.5)).length;
  assert.ok(Math.abs(n - RATE) <= 2, String(n));
});

test("the voice waits for a pause, drops old news and skips what was said meanwhile", async () => {
  let time = 0, heard = "";
  const said = [], ends = [], voice = (t, done) => { said.push(t); ends.push(done); };
  voice.stop = () => {};
  const s = new Speaker(voice, { now: () => time, heard: () => heard });
  s.speaking(true); s.add("New slide: Bread."); s.add("New slide: Flour.", { replaces: true });
  assert.deepEqual(said, []);
  s.speaking(false);
  assert.deepEqual(said, ["New slide: Flour."]);
  s.add("Added: Buy yeast."); heard = "and then we buy yeast"; ends[0]();
  assert.deepEqual(said, ["New slide: Flour."]);
  s.add("Asked for", { urgent: true });
  assert.equal(said.at(-1), "Asked for");
  s.clear();
});
