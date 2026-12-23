// node build.mjs            builds dist/
// node build.mjs --serve --hosted   the same, but with models from the internet and offline support, as online
// node build.mjs --serve    builds and serves it on http://localhost:8092 with the same security headers as online
import { build } from "esbuild";
import { createHash } from "node:crypto";
import { createReadStream, cpSync, existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const here = fileURLToPath(new URL(".", import.meta.url)), dist = join(here, "dist"), serving = process.argv.includes("--serve");
const models = join(here, "../data/models"), changes = join(here, "../out/changes"), local = serving && !process.argv.includes("--hosted") && existsSync(join(models, "onnx-community"));

rmSync(dist, { recursive: true, force: true });
cpSync(join(here, "public"), dist, { recursive: true });
const engine = join(here, "node_modules/onnxruntime-web/dist");
for (const name of ["ort-wasm-simd-threaded", "ort-wasm-simd-threaded.asyncify"]) {
  cpSync(join(engine, `${name}.mjs`), join(dist, "engine", `${name}.mjs`));
  writeFileSync(join(dist, "engine", `${name}.wasm.gz`), gzipSync(readFileSync(join(engine, `${name}.wasm`)), { level: 9 }));
}
const common = { bundle: true, minify: true, format: "esm", target: "es2022", conditions: ["onnxruntime-web-use-extern-wasm"], define: { LOCAL_MODELS: String(local) }, logLevel: "warning", legalComments: "linked" };
await build({ ...common, splitting: true, outdir: dist, chunkNames: "code/[hash]", entryPoints: ["main.js", "screen.worker.js", "picture.worker.js", "listen.worker.js"].map((f) => join(here, "src", f)) });
const walk = (dir) => readdirSync(dir).flatMap((f) => { const p = join(dir, f); return statSync(p).isDirectory() ? walk(p) : [p]; });
const files = Object.fromEntries(walk(dist).map((p) => [relative(dist, p).replaceAll("\\", "/"), p]).filter(([n]) => !/^(_headers|sample\.mp4|.*\.txt\.map)$/.test(n)).map(([n, p]) => [n === "index.html" ? "" : n, createHash("sha256").update(readFileSync(p)).digest("hex").slice(0, 12)]));
await build({ ...common, format: "iife", outfile: join(dist, "sw.js"), entryPoints: [join(here, "src/sw.js")], define: { FILES: JSON.stringify(files) } });
const size = walk(dist).reduce((a, p) => a + statSync(p).size, 0), biggest = Math.max(...walk(dist).map((p) => statSync(p).size));
console.log(`dist: ${(size / 1e6).toFixed(1)} MB in ${walk(dist).length} files, biggest ${(biggest / 1048576).toFixed(1)} MiB`);
if (biggest > 25 * 1048576) throw new Error("Cloudflare doesn't take files over 25 MiB");

if (serving) {
  const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".webmanifest": "application/manifest+json", ".png": "image/png", ".woff2": "font/woff2", ".mp4": "video/mp4", ".txt": "text/plain; charset=utf-8" };
  const headers = Object.fromEntries(readFileSync(join(here, "public/_headers"), "utf8").split("\n").filter((l) => /^\s+\S/.test(l)).map((l) => l.trim().split(/:\s*(.*)/s).slice(0, 2)));
  createServer((req, res) => {
    const path = normalize(decodeURIComponent(new URL(req.url, "http://x").pathname)), inModels = local && path.startsWith("/models/");
    if (path === "/meeting.html" && local) { res.writeHead(200, { "Content-Type": "text/html" }); return res.end(`<!doctype html><title>Fake meeting</title><body style="margin:0;background:#000"><video src="/sample.mp4" id="v" style="width:100vw;height:100vh"></video>`); }
    const pictures = local && path.startsWith("/changes/");
    const file = pictures ? join(changes, path.slice(9)) : inModels ? join(models, path.slice(8)) : join(dist, path === "/" ? "index.html" : path);
    if (!file.startsWith(pictures ? changes : inModels ? models : dist) || !existsSync(file) || statSync(file).isDirectory()) { res.writeHead(404, headers); return res.end(); }
    if (path === "/index.html") { res.writeHead(307, { ...headers, Location: "/" }); return res.end(); }        // as Cloudflare does
    const total = statSync(file).size, range = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? ""), from = range ? +range[1] : 0, to = range?.[2] ? +range[2] : total - 1;
    res.writeHead(range ? 206 : 200, { ...headers, "Content-Type": types[extname(file)] ?? "application/octet-stream", "Content-Length": to - from + 1, "Accept-Ranges": "bytes", "Cache-Control": "no-cache", ...(range && { "Content-Range": `bytes ${from}-${to}/${total}` }) });
    createReadStream(file, { start: from, end: to }).pipe(res);
  }).listen(8092, "127.0.0.1", () => console.log(`http://localhost:8092${local ? "  (models from data/models)" : ""}`));
}
