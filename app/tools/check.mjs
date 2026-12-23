// Check a running copy of the app like a visitor: first visit, second visit, and a visit without internet.
//   node tools/check.mjs https://screen-out-loud.mubarakar95.workers.dev
import { chrome } from "./chrome.mjs";

const address = process.argv[2] ?? "http://localhost:8092", browser = await chrome();
let failed = false;
const say = (ok, text) => { failed ||= !ok; console.log(ok ? "ok    " : "FAILED", text); };
try {
  const page = await browser.open(address), ready = `!!document.getElementById("start") && !document.getElementById("start").disabled`;
  const again = async () => {
    await page.run("window.old = true");
    await page.call("Page.reload");
    return page.until(`!window.old && ${ready} && !!navigator.serviceWorker.controller`, 25000).catch(() => false);
  };
  say(await page.until(ready, 90000).catch(() => false), "opens on a first visit");
  say(await page.run("crossOriginIsolated"), "may use several processor cores");
  say(await page.until(`navigator.serviceWorker.getRegistration().then((r) => r?.active?.state === "activated")`, 60000).catch(() => false), "keeps a copy for later");
  const { installabilityErrors } = await page.call("Page.getInstallabilityErrors");
  say(!installabilityErrors.length, `can be installed ${installabilityErrors.map((e) => e.errorId).join()}`);
  say(await again(), "opens on a second visit");
  await page.call("Network.enable");
  await page.call("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  say(await again(), "opens without internet");
} catch (error) { say(false, error.message); } finally { await browser.close(); }
process.exit(failed ? 1 : 0);
