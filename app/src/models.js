// Where the bigger models come from, and how the browser engine starts. LOCAL_MODELS is set by build.mjs while developing.
export const PICTURES = { id: "onnx-community/Qwen3.5-0.8B-ONNX-OPT", megabytes: 667 };
export const LISTENING = { id: "onnx-community/moonshine-base-ONNX", megabytes: 65 };

/** The engine is stored compressed, because hosts limit the size of a single file. */
export async function engine(name) {
  const got = await fetch(new URL(`./engine/${name}.wasm.gz`, self.location));
  if (!got.ok) throw new Error(`The app's engine didn't load (${got.status})`);
  const bytes = new Uint8Array(await got.arrayBuffer());
  if (bytes[0] !== 0x1f) return bytes.buffer;             // the server already unpacked it
  return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
}

/** How many threads the engine may use. Some browsers can't start helpers from inside a worker, and the engine would wait for them forever. */
export async function threads() {
  if (!self.crossOriginIsolated) return 1;
  const works = await new Promise((done) => {
    const helper = new Worker(new URL("./engine/ping.mjs", self.location), { type: "module" }), end = (v) => { helper.terminate(); done(v); };
    helper.onmessage = () => end(true); helper.onerror = () => end(false); setTimeout(() => end(false), 3000);
  });
  return works ? Math.max(1, Math.min(4, Math.floor(navigator.hardwareConcurrency / 2))) : 1;
}

export async function library(name) {
  const lib = await import("@huggingface/transformers"), { env } = lib, { wasm } = env.backends.onnx;
  wasm.wasmBinary = await engine(name);
  wasm.wasmPaths = { mjs: new URL(`./engine/${name}.mjs`, self.location).href };
  wasm.numThreads = await threads();
  env.allowLocalModels = false;
  if (LOCAL_MODELS) { env.remoteHost = self.location.origin; env.remotePathTemplate = "models/{model}/"; }
  return lib;
}

/** Turns the library's per-file progress into one number from 0 to 1. */
export function progress(megabytes, tell) {
  const files = new Map();
  return (p) => {
    if (p.status !== "progress" || !p.total) return;
    files.set(p.file, p.loaded);
    tell(Math.min(0.99, [...files.values()].reduce((a, b) => a + b, 0) / (megabytes * 1e6)));
  };
}
