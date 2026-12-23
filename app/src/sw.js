// Keeps the app on this computer, so it opens without a connection. FILES (path to fingerprint) is filled in by build.mjs.
const CACHE = "app", key = (path) => new URL(`${path}?v=${FILES[path]}`, self.registration.scope).href;

self.addEventListener("install", (event) => event.waitUntil((async () => {
  const cache = await caches.open(CACHE);
  for (const path of Object.keys(FILES)) {
    if (await cache.match(key(path))) continue;
    const got = await fetch(key(path), { cache: "reload" });
    if (!got.ok) throw new Error(`${path || "The page"} didn't load (${got.status})`);
    // browsers refuse to open a page from a stored answer that was redirected, so store a plain copy
    await cache.put(key(path), got.redirected ? new Response(got.body, { status: got.status, headers: got.headers }) : got);
  }
})()));

self.addEventListener("activate", (event) => event.waitUntil((async () => {
  const cache = await caches.open(CACHE), wanted = new Set(Object.keys(FILES).map(key));
  for (const old of await cache.keys()) if (!wanted.has(old.url)) await cache.delete(old);
})()));

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url), scope = new URL(self.registration.scope);
  if (event.request.method !== "GET" || url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) return;
  const path = url.pathname.slice(scope.pathname.length).replace(/^index\.html$/, "");      // the page is stored under its real address, "/"
  if (Object.hasOwn(FILES, path)) event.respondWith((async () => (await (await caches.open(CACHE)).match(key(path))) ?? fetch(event.request))());
});
