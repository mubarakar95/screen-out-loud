import { LISTENING, PICTURES } from "./models.js";
import { SAID } from "./narrate.js";
import { Speaker } from "./speaker.js";
import { saidShare } from "./text.js";

const $ = (id) => document.getElementById(id);
const settings = { pictures: false, listening: false, who: "voice", voice: "", speed: "1", ...JSON.parse(localStorage.getItem("settings") ?? "{}") };
const keep = (change) => { Object.assign(settings, change); localStorage.setItem("settings", JSON.stringify(settings)); };
const start = (name) => new Worker(new URL(`./${name}.worker.js`, import.meta.url), { type: "module" });

const screen = start("screen");
const extra = {                                     // the two optional downloads
  pictures: { worker: null, state: "off", name: "picture", megabytes: PICTURES.megabytes, ready: "Ready. Pictures are described on this computer." },
  listening: { worker: null, state: "off", name: "listen", megabytes: LISTENING.megabytes, ready: "Ready. Nothing is recorded." },
};
let session = null, waiting = null, count = 0, ready = false;

function status(text, bad = false) { $("status").textContent = text; $("status").classList.toggle("bad", bad); }

// ---- speaking ----
const voices = () => speechSynthesis.getVoices().filter((v) => v.lang.startsWith("en"));
function voice(text, done) {
  if (settings.who === "reader") { setTimeout(done, 400); return; }        // the page itself tells the screen reader
  const words = new SpeechSynthesisUtterance(text);
  words.lang = "en"; words.rate = Number(settings.speed);
  const chosen = voices().find((v) => v.voiceURI === settings.voice) ?? voices().find((v) => v.localService && v.default) ?? voices().find((v) => v.localService);
  if (chosen) { words.voice = chosen; words.lang = chosen.lang; }
  let over = false;
  const end = () => { if (!over) { over = true; clearTimeout(limit); done(); } }, limit = setTimeout(end, 6000 + (text.length * 110) / words.rate);   // some voices never report that they finished
  words.onend = words.onerror = end;
  speechSynthesis.speak(words);
}
voice.stop = () => speechSynthesis.cancel();
const recent = () => (session?.heard ?? []).filter((h) => h.at > Date.now() - 20000).map((h) => h.text).join(" ");
const speaker = new Speaker(voice, { heard: recent, onSpoken: (text) => { $("latest").textContent = text; $("again").disabled = false; } });

function fillVoices() {
  $("voice").replaceChildren(...voices().map((v) => new Option(v.localService ? v.name : `${v.name} (online)`, v.voiceURI, false, v.voiceURI === settings.voice)));
  if (!voices().length) $("voice").append(new Option("Computer's own voice", ""));
  if (!settings.voice) { const v = voices().find((v) => v.localService && v.default) ?? voices().find((v) => v.localService); if (v) $("voice").value = v.voiceURI; }
}
speechSynthesis.onvoiceschanged = fillVoices;

function who() {
  const reader = settings.who === "reader";
  $("latest").setAttribute("aria-live", reader ? "polite" : "off");
  $("voices").hidden = reader;
}

// ---- the list of what was shown ----
const clock = (at) => { const s = Math.max(0, Math.round((at - session.began) / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
function note(told) {
  const entry = { at: clock(told.at), title: told.title || (told.kind === "camera" ? "Camera only" : "Screen without a title"), said: told.text, detail: told.detail };
  session.shown.push(entry);
  const li = document.createElement("li"), h = document.createElement("h3"), t = document.createElement("time"), p = document.createElement("p");
  t.textContent = entry.at;
  h.append(t, entry.title);
  p.textContent = entry.said;
  li.append(h, p);
  if (entry.detail) {
    const d = document.createElement("details"), s = document.createElement("summary"), pre = document.createElement("pre");
    s.textContent = "All the text"; pre.textContent = entry.detail; d.append(s, pre); li.append(d);
  }
  entry.add = (text) => { entry.said = `${entry.said} ${text}`.trim(); p.textContent = entry.said; };
  $("list").prepend(li);
  $("none").hidden = true; $("save").hidden = false;
  return entry;
}

// ---- what the workers report ----
screen.onmessage = ({ data }) => {
  if (data.type === "ready") { ready = true; buttons(); status(supported() ?? "Ready.", !!supported()); }
  if (data.type === "failed") status(data.what === "load" ? `The app couldn't start: ${data.message}` : `Something went wrong: ${data.message}`, true);
  if (data.type === "ended" && session) finish("The meeting window was closed.");
  if (data.type === "look" && data.image) picture({ image: data.image, title: "", part: false, otherwise: "I couldn't describe this screen." }, null, true);
  if (data.type !== "told" || !session) return;
  const fresh = data.kind !== "update";
  if (fresh || data.picture) drop();
  session.told.push({ at: data.at, kind: data.kind, text: data.text, took: data.took });
  session.detail = data.detail;
  const entry = data.text || data.picture || fresh ? note(data) : null;
  speaker.add(data.text, { replaces: fresh });
  if (data.picture) picture(data.picture, entry);
  buttons();
};
screen.onerror = (e) => status(`The app couldn't start: ${e.message ?? "try Chrome or Edge"}`, true);

function drop() { if (waiting) { waiting = null; extra.pictures.worker?.postMessage({ type: "drop" }); } }

function picture({ image, title, part, otherwise }, entry, asked = false) {
  drop();
  waiting = { id: ++count, otherwise, entry, asked, since: Date.now() };
  extra.pictures.worker.postMessage({ type: "describe", id: count, image, title, part });
}

function described({ id, text, took }) {
  if (waiting?.id !== id || !session) return;
  const { otherwise, entry, asked } = waiting, say = text ? `Picture: ${text}` : otherwise || "There is a picture I can't describe.";
  waiting = null;
  session.told.push({ at: Date.now(), kind: "picture", text: say, took });
  entry?.add(say);
  if (asked || saidShare(say, recent()) < SAID) speaker.add(say, { urgent: asked });
}

// ---- the optional downloads ----
function option(key) {
  const it = extra[key], bar = $(`${key}-bar`), tell = $(`${key}-note`), normal = tell.textContent;
  const off = (text, bad) => { it.worker?.terminate(); it.worker = null; it.state = "off"; bar.hidden = true; $(key).checked = false; keep({ [key]: false }); tell.textContent = text; if (bad) status(text, true); };
  const on = () => {
    it.state = "loading"; it.worker = start(it.name); bar.hidden = false; bar.value = 0; tell.textContent = "Getting ready…";
    let told = -1;
    it.worker.onerror = (e) => off(`This couldn't start: ${e.message ?? "unknown problem"}`, true);
    it.worker.onmessage = ({ data }) => {
      if (data.type === "progress") {
        const percent = Math.floor(data.share * 100);
        if (percent === told) return;
        told = percent; bar.value = percent; tell.textContent = `Loading: ${percent}%`;
      }
      if (data.type === "ready") {
        it.state = "ready"; bar.hidden = true; tell.textContent = it.ready; keep({ [key]: true });
        if (key === "pictures") screen.postMessage({ type: "describes", on: true });
        if (key === "listening") hear();
        buttons();
        if (!session) status(key === "pictures" ? "Picture descriptions are ready." : "Listening is ready.");
      }
      if (data.type === "described") described(data);
      if (data.type === "speaking") speaker.speaking(data.on);
      if (data.type === "heard" && session && !(session.wholeComputer && speaker.talking)) {
        session.heard = [...session.heard.filter((h) => h.at > Date.now() - 60000), { at: data.at, text: data.text }];
        session.everHeard ??= []; session.everHeard.push(data);
        screen.postMessage({ type: "heard", text: recent() });
      }
      if (data.type === "failed") {
        if (data.what === "load") off(data.message, true);
        else if (data.what === "describe") described({ id: data.id, text: "" });
        console.warn(key, data.message);
      }
    };
    it.worker.postMessage({ type: "load" });
  };
  $(key).checked = settings[key];
  $(key).onchange = async () => {
    if ($(key).checked) {
      const { quota = Infinity, usage = 0 } = (await navigator.storage?.estimate?.()) ?? {};
      if (quota - usage < it.megabytes * 1.3e6) return off(`This computer doesn't have enough free space. It needs about ${it.megabytes} MB.`, true);
      return on();
    }
    off(normal);
    if (key === "pictures") screen.postMessage({ type: "describes", on: false });
    if (key === "listening") speaker.speaking(false);
    buttons();
  };
  if (settings[key]) on();
}

// ---- a session ----
function supported() {
  if (!navigator.mediaDevices?.getDisplayMedia) return "This device can't share a window with a web page. Use Chrome or Edge on a computer.";
  if (typeof MediaStreamTrackProcessor === "undefined") return "This browser can't be used yet. Use Chrome or Edge on a computer.";
  return null;
}

function buttons() {
  const live = !!session;
  $("start").disabled = !ready || !!supported(); $("sample").disabled = !ready || typeof MediaStreamTrackProcessor === "undefined";
  $("start").hidden = $("sample").hidden = live; $("stop").hidden = !live;
  $("all").disabled = !live; $("hush").disabled = !live;
  $("describe").disabled = !live || extra.pictures.state !== "ready";
}

function hear() {
  const track = session?.stream.getAudioTracks()[0];
  if (!track || extra.listening.state !== "ready" || session.listening) return;
  session.listening = true;
  const { readable } = new MediaStreamTrackProcessor({ track: track.clone() });
  extra.listening.worker.postMessage({ type: "listen", sound: readable }, [readable]);
}

export function begin(stream, sample = false) {
  const track = stream.getVideoTracks()[0], sound = stream.getAudioTracks().length > 0;
  session = { stream, sample, began: Date.now(), heard: [], told: [], shown: [], detail: "", wholeComputer: !sample && track.getSettings().displaySurface !== "browser" };
  window.session = session;
  $("list").replaceChildren(); $("latest").textContent = "Watching. You'll hear the next thing that's shown.";
  const { readable } = new MediaStreamTrackProcessor({ track });
  screen.postMessage({ type: "watch", frames: readable, describes: extra.pictures.state === "ready" }, [readable]);
  track.addEventListener("ended", () => session?.stream === stream && finish("The window was closed or sharing was stopped."));
  hear();
  buttons();
  const missing = settings.listening && !sound ? " No sound was shared, so it can't tell what the speaker already said." : "";
  status(sample ? "Playing the sample talk." : `Watching the shared screen.${missing}`);
  if (!sample) speaker.add(`Watching the shared screen.${missing}`, { urgent: true });
  $("stop").focus();
}

function finish(text) {
  if (!session) return;
  const { stream, sample } = session;
  stream.getTracks().forEach((t) => t.stop());
  screen.postMessage({ type: "stop" }); extra.listening.worker?.postMessage({ type: "stop" });
  drop(); speaker.clear(); speaker.speaking(false);
  if (sample) { $("film").pause(); $("stage").hidden = true; }
  const focused = document.activeElement === $("stop");
  last = session; session = null;
  buttons(); status(text);
  if (!sample) speaker.add(text, { urgent: true });
  if (focused) $("start").focus();
}
let last = null;

$("start").onclick = async () => {
  try {
    begin(await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: 5 }, audio: { restrictOwnAudio: true, echoCancellation: false, noiseSuppression: false, autoGainControl: false }, systemAudio: "include", windowAudio: "system", surfaceSwitching: "include", selfBrowserSurface: "exclude",
    }));
  } catch (error) { status(error.name === "NotAllowedError" ? "No window was chosen. If nothing appeared, allow screen recording for your browser in your computer's privacy settings." : `The window couldn't be shared: ${error.message}`, true); }
};
$("sample").onclick = async () => {
  const film = $("film");
  $("stage").hidden = false;
  try {
    film.src = "./sample.mp4"; film.currentTime = 0;
    await film.play();
    begin(film.captureStream(), true);
    film.onended = () => session?.sample && setTimeout(() => finish("The sample is over. Now try it with a meeting."), 9000);
  } catch (error) { $("stage").hidden = true; status(`The sample couldn't be played: ${error.message}`, true); }
};
$("stop").onclick = () => finish("Stopped.");
$("all").onclick = () => speaker.add(session.detail || "I can't read any words on the screen.", { urgent: true });
$("describe").onclick = () => { status("Looking at the picture."); screen.postMessage({ type: "look" }); };
$("again").onclick = () => speaker.add($("latest").textContent, { urgent: true });
$("hush").onclick = () => speaker.clear();
$("try").onclick = () => { speechSynthesis.cancel(); voice("New slide: this is how it will sound.", () => {}); };
$("voice").onchange = () => keep({ voice: $("voice").value });
$("speed").onchange = () => keep({ speed: $("speed").value });
$("save").onclick = () => {
  const from = session ?? last, text = from.shown.map((s) => `${s.at}  ${s.title}\n${s.said}\n${s.detail ? `\nText on the screen:\n${s.detail}\n` : ""}`).join("\n----\n\n");
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(new Blob([text], { type: "text/plain" })), download: `Shared screen ${new Date(from.began).toISOString().slice(0, 10)}.txt` });
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};
for (const r of document.getElementsByName("who")) { r.checked = r.value === settings.who; r.onchange = () => { keep({ who: r.value }); who(); }; }

let install = null;
window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); install = e; $("install").hidden = false; });
window.addEventListener("appinstalled", () => { $("install").hidden = true; });
$("install").onclick = async () => { await install.prompt(); $("install").hidden = true; };

$("speed").value = settings.speed;
who(); fillVoices(); buttons();
option("pictures"); option("listening");
screen.postMessage({ type: "load" });
if ("serviceWorker" in navigator && !LOCAL_MODELS) navigator.serviceWorker.register("./sw.js");
