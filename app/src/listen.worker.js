// Listens to the speaker, so the app doesn't repeat what was just said and can wait for a pause. Nothing is uploaded or saved.
import { LISTENING, library, progress } from "./models.js";
import { Downsampler, RATE, SpeechCutter } from "./sound.js";

let hear, stop = null, busy = false, waiting = null;

async function load() {
  const lib = await library("ort-wasm-simd-threaded.asyncify");
  hear = await lib.pipeline("automatic-speech-recognition", LISTENING.id, { device: "wasm", dtype: "q8", progress_callback: progress(LISTENING.megabytes, (share) => postMessage({ type: "progress", share })) });
}

/** One stretch at a time. If the computer can't keep up, older speech is dropped, not queued. */
async function transcribe(sound) {
  if (busy) { waiting = sound; return; }
  busy = true;
  const peak = sound.reduce((a, v) => Math.max(a, Math.abs(v)), 0);
  if (peak < 0.4) sound = sound.map((v) => (v * 0.4) / peak);      // quiet speakers
  try {
    const start = performance.now(), { text } = await hear(sound);
    if (/\p{L}/u.test(text)) postMessage({ type: "heard", at: Date.now(), text: text.trim(), seconds: sound.length / RATE, took: Math.round(performance.now() - start) });
  } catch (error) { postMessage({ type: "failed", what: "listen", message: String(error?.message ?? error) }); }
  busy = false;
  if (waiting) { const next = waiting; waiting = null; transcribe(next); }
}

async function listen(stream) {
  const from = stream.getReader(), cutter = new SpeechCutter();
  let down = null, speaking = null, over = false;
  stop = () => { over = true; from.cancel().catch(() => {}); };
  while (!over) {
    const { value, done } = await from.read();
    if (done) break;
    const n = value.numberOfFrames, mono = new Float32Array(n), one = new Float32Array(n);
    for (let c = 0; c < value.numberOfChannels; c++) {
      value.copyTo(one, { planeIndex: c, format: "f32-planar" });
      for (let i = 0; i < n; i++) mono[i] += one[i] / value.numberOfChannels;
    }
    down ??= new Downsampler(value.sampleRate);
    value.close();
    for (const sound of cutter.feed(down.feed(mono))) if (hear) transcribe(sound);
    if (cutter.speaking !== speaking) postMessage({ type: "speaking", on: (speaking = cutter.speaking) });
  }
}

self.onmessage = async ({ data }) => {
  try {
    if (data.type === "load") { await load(); postMessage({ type: "ready" }); }
    if (data.type === "listen") { stop?.(); await listen(data.sound); }
    if (data.type === "stop") { stop?.(); stop = null; }
  } catch (error) { postMessage({ type: "failed", what: data.type, message: String(error?.message ?? error) }); }
};
