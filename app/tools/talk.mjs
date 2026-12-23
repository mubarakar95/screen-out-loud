// Run a recorded talk through the app's own code: node tools/talk.mjs talk.mp4 out.json [folder for pictures of the changes]
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { ScreenWatcher } from "../src/watch.js";
import { nodeReader } from "./load.mjs";

const [video, out, folder] = process.argv.slice(2), FPS = 2;
const [width, height] = execFileSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", video], { encoding: "utf8" }).trim().split(",").map(Number);
const pipe = spawn("ffmpeg", ["-v", "error", "-i", video, "-vf", `fps=${FPS}`, "-f", "rawvideo", "-pix_fmt", "rgba", "-"]).stdout;
const reader = await nodeReader(), watcher = new ScreenWatcher({ fps: FPS }), report = [], size = width * height * 4;
if (folder) mkdirSync(folder, { recursive: true });
let have = [], held = 0, n = 0;
for await (const chunk of pipe) {
  have.push(chunk); held += chunk.length;
  if (held < size) continue;
  let all = Buffer.concat(have);
  for (; all.length >= size; all = all.subarray(size), n++) {
    const change = watcher.feed({ data: new Uint8ClampedArray(all.subarray(0, size)), width, height }, n / FPS);
    if (!change) continue;
    const began = performance.now(), lines = change.kind === "camera" ? [] : await reader.read(change.screen);
    report.push({ time: change.time, settled: change.settled, kind: change.kind, share: change.share, box: change.box, size: [change.screen.width, change.screen.height], ms: Math.round(performance.now() - began), lines });
    if (folder) {
      const png = spawn("ffmpeg", ["-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgba", "-s", `${change.screen.width}x${change.screen.height}`, "-i", "-", `${folder}/${change.time}.png`]);
      png.stdin.end(change.screen.data);
    }
  }
  have = [all]; held = all.length;
}
writeFileSync(out, JSON.stringify(report));
