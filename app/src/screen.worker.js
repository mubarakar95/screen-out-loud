// Watches the shared screen. It runs in a worker because browsers slow down the timers of a page you aren't looking at.
import * as ort from "onnxruntime-web/wasm";
import { engine, threads } from "./models.js";
import { Narrator } from "./narrate.js";
import { Reader } from "./ocr.js";
import { ScreenWatcher } from "./watch.js";

const FPS = 2, WIDEST = 1600;
let reader, session = null;

async function load() {
  const file = async (name) => { const r = await fetch(new URL(`./ocr/${name}`, self.location)); if (!r.ok) throw new Error(`${name} didn't load (${r.status})`); return r; };
  const buffer = async (name) => new Uint8Array(await (await file(name)).arrayBuffer());
  const [wasm, det, rec, characters] = await Promise.all([engine("ort-wasm-simd-threaded"), buffer("det.onnx"), buffer("rec.onnx"), file("characters.txt").then((r) => r.text())]);
  ort.env.wasm.wasmBinary = wasm;
  ort.env.wasm.wasmPaths = { mjs: new URL("./engine/ort-wasm-simd-threaded.mjs", self.location).href };
  ort.env.wasm.numThreads = await threads();
  const open = (bytes) => ort.InferenceSession.create(bytes, { executionProviders: ["wasm"] });
  reader = new Reader(ort, await open(det), await open(rec), characters.split("\n"));
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function watch(frames, me) {
  const watcher = new ScreenWatcher({ fps: FPS }), narrator = new Narrator(reader), from = frames.getReader(), began = performance.now();
  const canvas = new OffscreenCanvas(1, 1), pen = canvas.getContext("2d", { willReadFrequently: true });
  let next = null, image = null, over = false;
  // A screen that isn't changing sends no pictures at all, so keep the last one and look at it again.
  (async () => {
    for (;;) {
      const { value, done } = await from.read();
      if (done) { over = true; return; }
      next?.close();
      next = value;
    }
  })().catch(() => { over = true; });
  me.stop = () => { over = true; from.cancel().catch(() => {}); };
  for (let tick = 0; !over; tick++) {
    const due = began + (tick * 1000) / FPS, late = performance.now() - due;
    if (late < 0) await wait(-late); else tick += Math.floor((late * FPS) / 1000);   // after slow work, skip the looks that were missed
    if (over) break;
    if (next) {
      const frame = next; next = null;
      const scale = Math.min(1, WIDEST / frame.displayWidth), w = Math.round(frame.displayWidth * scale), h = Math.round(frame.displayHeight * scale);
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      pen.drawImage(frame, 0, 0, w, h);
      frame.close();
      image = pen.getImageData(0, 0, w, h);
    }
    if (!image || Math.min(image.width, image.height) < 72) continue;
    const change = watcher.feed(image, (performance.now() - began) / 1000);
    if (!change) continue;
    const start = performance.now(), told = await narrator.tell(change, me.speech, me.describes);
    if (over) break;
    me.screen = change.screen;
    me.title = told.title;
    postMessage({ type: "told", at: Date.now(), took: Math.round(performance.now() - start), ...told });
  }
  next?.close();
}

self.onmessage = async ({ data }) => {
  try {
    if (data.type === "load") { await load(); postMessage({ type: "ready" }); }
    if (data.type === "watch") {
      session?.stop?.();
      const me = (session = { speech: "", describes: data.describes, screen: null, title: "", stop: null });
      await watch(data.frames, me);
      if (session === me) postMessage({ type: "ended" });
    }
    if (data.type === "stop") { session?.stop?.(); session = null; }
    if (data.type === "heard" && session) session.speech = data.text;
    if (data.type === "describes" && session) session.describes = data.on;
    if (data.type === "look") postMessage({ type: "look", image: session?.screen ?? null, title: session?.title ?? "" });
  } catch (error) { postMessage({ type: "failed", what: data.type, message: String(error?.message ?? error) }); }
};
