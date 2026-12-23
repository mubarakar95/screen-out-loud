// Drive a separate, temporary Chrome for tests. It never touches your own profile.
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PATHS = { darwin: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", linux: "google-chrome", win32: "C:/Program Files/Google/Chrome/Application/chrome.exe" };

export async function chrome({ profile, flags = [], head = false, loud = false } = {}) {
  const dir = profile ?? mkdtempSync(join(tmpdir(), "sol-chrome-"));
  const child = spawn(process.env.CHROME ?? PATHS[process.platform], [`--user-data-dir=${dir}`, "--remote-debugging-port=0", "--no-first-run", "--no-default-browser-check", ...(loud ? [] : ["--mute-audio"]),
    "--autoplay-policy=no-user-gesture-required", ...(head ? [] : ["--headless=new"]), ...flags, "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
  const tidyUp = () => { child.kill("SIGKILL"); if (!profile) rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); };
  process.on("exit", tidyUp);                                   // also when a test is cut short: a profile can hold a copy of the models
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => process.exit(1));
  const url = await new Promise((ok, no) => {
    let text = "";
    child.stderr.on("data", (d) => { text += d; const m = /DevTools listening on (\S+)/.exec(text); if (m) ok(m[1]); });
    child.on("exit", () => no(new Error(`Chrome stopped: ${text.slice(-500)}`)));
  });
  const socket = new WebSocket(url), waiting = new Map(), events = [];
  await new Promise((r) => (socket.onopen = r));
  let n = 0;
  socket.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.id) { const { ok, no } = waiting.get(m.id); waiting.delete(m.id); m.error ? no(new Error(m.error.message)) : ok(m.result); } else for (const e of events) e(m);
  };
  const send = (method, params = {}, sessionId) => new Promise((ok, no) => { waiting.set(++n, { ok, no }); socket.send(JSON.stringify({ id: n, method, params, sessionId })); });

  async function open(address, { log = false } = {}) {
    const { targetId } = await send("Target.createTarget", { url: "about:blank" }), { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
    const call = (method, params) => send(method, params, sessionId), problems = [];
    events.push((m) => {
      if (m.sessionId !== sessionId) return;
      const text = m.method === "Runtime.exceptionThrown" ? m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text
        : m.method === "Runtime.consoleAPICalled" && ["error", "warning"].includes(m.params.type) ? m.params.args.map((a) => a.value ?? a.description).join(" ")
        : m.method === "Log.entryAdded" && m.params.entry.level === "error" ? `${m.params.entry.text} ${m.params.entry.url ?? ""}` : null;
      if (text) { problems.push(text); if (log) console.log("  page:", text.slice(0, 300)); }
    });
    await Promise.all([call("Runtime.enable"), call("Log.enable"), call("Page.enable")]);
    await call("Page.navigate", { url: address });
    const run = async (expression, gesture = true) => {
      const r = await call("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: gesture });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
      return r.result.value;
    };
    const until = async (expression, ms = 30000) => {
      const start = Date.now();
      for (;;) {
        const v = await run(expression).catch(() => false);
        if (v) return v;
        if (Date.now() - start > ms) throw new Error(`Gave up waiting for: ${expression}`);
        await new Promise((r) => setTimeout(r, 150));
      }
    };
    return { run, until, call, problems, front: () => send("Target.activateTarget", { targetId }), close: () => send("Target.closeTarget", { targetId }) };
  }
  const close = async () => { await send("Browser.close").catch(() => {}); await new Promise((r) => (child.exitCode !== null ? r() : child.on("exit", r))); if (!profile) rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); };
  return { open, close };
}
