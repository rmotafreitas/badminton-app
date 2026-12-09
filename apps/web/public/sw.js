/*
 * Badminton Buddy service worker.
 *
 * The app opens from this phone, not from the network:
 * - Installing downloads the shell (index.html and what it loads) and then every screen's code, so opening the app and
 *   moving between screens never waits on a connection. Files a build didn't change are copied from the previous
 *   version's cache instead of downloaded again.
 * - Navigations answer with the stored shell at once. A deploy arrives as a new worker: it downloads in the
 *   background and the app offers "Reload" when it is ready (see src/app/service-worker.ts).
 * - Hashed build assets are cache-first (their URL changes with their content).
 * - Photos (/api/media/…) are cache-first too: their URL carries the content version. They are a signed-in person's
 *   data, so they live in their own cache, which the app deletes on sign-out.
 * - The rest of /api is NEVER cached: user data lives in the persisted query cache (IndexedDB), revalidated by the app.
 * - Rally Analysis keeps its own caches (model weights) across updates.
 *
 * `self.__BB_BUILD` is written by the build (vite.config.ts, `precacheManifest`); without it (a dev copy) nothing is
 * downloaded ahead and everything else still works.
 */
const BUILD = self.__BB_BUILD || { id: "dev", shell: [], rest: [] };
const CACHE = `badminton-buddy-${BUILD.id}`;
const MEDIA = "bb-media-v1";
const MEDIA_MAX_ENTRIES = 600;
const KEEP_PREFIX = "rally-";
const SKIP = ["/models/", "/lab/"];
/** Small files outside /assets that every start asks for: answered from the cache, refreshed behind. */
const REFRESHED = ["/manifest.json", "/favicon.ico", "/fonts/", "/icon-"];

const isHtml = (response) => (response.headers.get("content-type") || "").includes("text/html");
/** A missing asset must not be stored as the page a catch-all rewrite answers with. */
const storable = (request, response) => response.ok && (request.mode === "navigate" || !isHtml(response));

/** Stores `url` in this version's cache: from any older cache when it is a hashed asset, otherwise from the network. */
async function precache(cache, url) {
  if (url.startsWith("/assets/")) {
    const copy = await caches.match(url, { ignoreVary: true });
    if (copy) return cache.put(url, copy);
  }
  const response = await fetch(url, { cache: url === "/" ? "no-cache" : "default", credentials: "same-origin" });
  if (!response.ok || (url !== "/" && isHtml(response))) throw new Error(`${url}: ${response.status}`);
  return cache.put(url, response);
}

/** Every screen's code, a few files at a time. One that fails is fetched when it is first needed instead. */
async function precacheRest(cache) {
  // Someone who asked their phone to save data gets each screen when they open it, not all of them up front.
  if (self.navigator.connection && self.navigator.connection.saveData) return;
  const queue = [...BUILD.rest];
  const worker = async () => {
    for (let url = queue.shift(); url; url = queue.shift()) await precache(cache, url).catch(() => undefined);
  };
  await Promise.all(Array.from({ length: 6 }, worker));
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE).then(async (cache) => {
      // The shell is the version: without all of it there is nothing to install.
      await Promise.all(["/", ...BUILD.shell].map((url) => precache(cache, url)));
      await precacheRest(cache);
    }),
  );
});

async function trimMedia() {
  const cache = await caches.open(MEDIA);
  const keys = await cache.keys();
  // Oldest first (insertion order): a changed photo has a new URL, so old ones are only ever dead weight.
  await Promise.all(keys.slice(0, Math.max(0, keys.length - MEDIA_MAX_ENTRIES)).map((key) => cache.delete(key)));
}

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== MEDIA && !k.startsWith(KEEP_PREFIX)).map((k) => caches.delete(k))))
      .then(trimMedia)
      .then(() => self.clients.claim()),
  );
});

/**
 * These URLs name one version of one file, so the stored copy is the answer whatever headers the request carries: a
 * server's `Vary: Origin` must not make a module import miss the copy a plain fetch stored.
 */
const stored = (request) => caches.match(request, { ignoreVary: true });

/** From the cache; otherwise from the network, keeping a copy. */
function cacheFirst(event, cacheName) {
  const request = event.request;
  event.respondWith(
    stored(request).then(
      (cached) =>
        cached ||
        fetch(request).then((response) => {
          if (storable(request, response)) {
            const copy = response.clone();
            event.waitUntil(caches.open(cacheName).then((cache) => cache.put(request, copy)));
          }
          return response;
        }),
    ),
  );
}

/** From the cache at once, and the network's copy replaces it for next time. */
function refreshed(event) {
  const request = event.request;
  const network = fetch(request).then((response) => {
    if (storable(request, response)) {
      const copy = response.clone();
      event.waitUntil(caches.open(CACHE).then((cache) => cache.put(request, copy)));
    }
    return response;
  });
  event.waitUntil(network.catch(() => undefined));
  event.respondWith(stored(request).then((cached) => cached || network));
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (request.headers.has("range")) return;
  if (SKIP.some((p) => url.pathname.startsWith(p))) return;

  if (url.pathname.startsWith("/api/")) {
    if (url.pathname.startsWith("/api/media/")) cacheFirst(event, MEDIA);
    return;
  }

  if (request.mode === "navigate") {
    // A file opened in its own tab (the manifest, an icon) is that file, not the app.
    if (/\.[a-z0-9]+$/i.test(url.pathname)) return;
    event.respondWith(
      caches
        .open(CACHE)
        .then((cache) => cache.match("/"))
        .then((shell) => shell || fetch(request))
        .catch(() => caches.match("/").then((any) => any || new Response("Offline", { status: 503, headers: { "content-type": "text/plain" } }))),
    );
    return;
  }

  if (url.pathname.startsWith("/assets/")) return cacheFirst(event, CACHE);
  if (REFRESHED.some((p) => url.pathname.startsWith(p))) refreshed(event);
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") self.skipWaiting();
});
