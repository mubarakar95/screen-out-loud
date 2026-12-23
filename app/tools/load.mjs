import { readFileSync } from "node:fs";
import * as ort from "onnxruntime-node";
import { Reader } from "../src/ocr.js";

const at = (name) => new URL(`../public/ocr/${name}`, import.meta.url);
export async function nodeReader(threads = 2) {
  const open = (name) => ort.InferenceSession.create(at(name).pathname.replaceAll("%20", " "), { intraOpNumThreads: threads });
  return new Reader(ort, await open("det.onnx"), await open("rec.onnx"), readFileSync(at("characters.txt"), "utf8").split("\n"));
}
