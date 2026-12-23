// Describes pictures with a small vision model on this computer's graphics chip. Nothing is uploaded.
import { question, tidy } from "./describe.js";
import { PICTURES, library, progress } from "./models.js";

const LARGEST = 640;
let lib, processor, model, stopper, queue = Promise.resolve();

async function load(id = PICTURES.id) {
  const adapter = await navigator.gpu?.requestAdapter();
  if (!adapter) throw new Error("This browser can't use the graphics chip, so pictures can't be described here.");
  lib = await library("ort-wasm-simd-threaded.asyncify");
  const progress_callback = progress(PICTURES.megabytes, (share) => postMessage({ type: "progress", share })), dtype = adapter.features.has("shader-f16") ? "q4f16" : "q4";
  processor = await lib.AutoProcessor.from_pretrained(id, { progress_callback });
  model = await lib.AutoModelForImageTextToText.from_pretrained(id, { device: "webgpu", dtype, progress_callback });
  stopper = new lib.InterruptableStoppingCriteria();
  // the first answer is slow while the graphics chip prepares itself, so get that over with before saying "ready"
  await describe({ image: { data: new Uint8ClampedArray(640 * 480 * 4).fill(200), width: 640, height: 480 }, title: "", part: false }, 4);
}

async function describe({ image, title, part }, words = 70) {
  const raw = new lib.RawImage(new Uint8ClampedArray(image.data), image.width, image.height, 4).rgb();
  const scale = part ? Math.min(3, 420 / Math.max(raw.width, raw.height)) : Math.min(1, LARGEST / Math.max(raw.width, raw.height));
  const small = await raw.resize(Math.max(32, Math.round(raw.width * scale)), Math.max(32, Math.round(raw.height * scale)));
  const chat = [{ role: "user", content: [{ type: "image" }, { type: "text", text: question(title, part) }] }];
  const t0 = performance.now(), marks = [];
  const inputs = await processor(processor.apply_chat_template(chat, { add_generation_prompt: true, enable_thinking: false }), small);
  stopper.reset();
  const out = await model.generate({ ...inputs, max_new_tokens: words, do_sample: false, stopping_criteria: stopper, streamer: { put() { marks.push(performance.now()); }, end() {} } });
  const [prepared, first] = marks, tokens = marks.length - 1;    // the first mark is the question itself
  postMessage({ type: "timing", tokens, question: inputs.input_ids.dims.at(-1), prepare: Math.round(prepared - t0), first: Math.round((first ?? prepared) - prepared), each: Math.round((marks.at(-1) - first) / Math.max(1, tokens - 1)) });
  return processor.batch_decode(out.slice(null, [inputs.input_ids.dims.at(-1), null]), { skip_special_tokens: true })[0];
}

self.onmessage = ({ data }) => {
  if (data.type === "drop") return stopper?.interrupt();       // the screen has moved on
  queue = queue.then(async () => {
    try {
      if (data.type === "load") { await load(data.id); postMessage({ type: "ready" }); }
      if (data.type === "describe") {
        const start = performance.now(), raw = await describe(data);
        postMessage({ type: "described", id: data.id, text: tidy(raw), raw, took: Math.round(performance.now() - start) });
      }
    } catch (error) { postMessage({ type: "failed", what: data.type, id: data.id, message: String(error?.message ?? error) }); }
  });
};
