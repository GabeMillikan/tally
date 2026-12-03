// Offline support: serve the app shell from cache when the network is unavailable.
// API and auth requests always go to the network.
// Bump to replace cached non-hashed files (icons, manifest); older caches are deleted on activate.
const CACHE = "tally-shell-3";
const SHELL = ["/", "/manifest.webmanifest", "/icons/icon-192.png", "/icons/favicon.svg"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      await cache.addAll(SHELL);
      await cacheAssetsOf(cache, await (await cache.match("/", { ignoreVary: true })).text());
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener("activate", (event) =>
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) if (key !== CACHE) await caches.delete(key);
      await self.clients.claim();
    })(),
  ),
);

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== location.origin) return;
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/auth/")) return;

  if (request.mode === "navigate") {
    event.respondWith(networkFirstShell(event));
  } else if (url.pathname === "/") {
    // The app checking for a new version: always ask the network.
    return;
  } else if (url.pathname.startsWith("/assets/")) {
    // Hashed filenames never change, so cache-first is safe.
    event.respondWith(caches.match(request, { ignoreVary: true }).then((hit) => hit || fetchAndCache(request)));
  } else {
    event.respondWith(caches.match(request, { ignoreVary: true }).then((hit) => hit || fetchAndCache(request)).catch(() => fetch(request)));
  }
});

async function networkFirstShell(event) {
  const cache = await caches.open(CACHE);
  const cached = () => cache.match("/", { ignoreVary: true });
  try {
    const response = await Promise.race([
      fetch("/"),
      new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), 4000)),
    ]);
    if (!response.ok) return (await cached()) || response;
    event.waitUntil(updateShell(cache, response.clone()));
    return response;
  } catch {
    return (await cached()) || Response.error();
  }
}

/**
 * Caches a new build: its assets first, then the page that needs them, then drops the old build's
 * assets. If an asset can't be fetched, the cached page stays the old one, which still works.
 */
async function updateShell(cache, response) {
  const html = await response.clone().text();
  await cacheAssetsOf(cache, html);
  await cache.put("/", response);
  const keep = new Set(assetPaths(html));
  for (const request of await cache.keys()) {
    const path = new URL(request.url).pathname;
    if (path.startsWith("/assets/") && !keep.has(path)) await cache.delete(request);
  }
}

async function cacheAssetsOf(cache, html) {
  await Promise.all(
    assetPaths(html).map(async (path) => {
      if (await cache.match(path, { ignoreVary: true })) return;
      const response = await fetch(path);
      if (!cacheable(path, response)) throw new Error(`Couldn't fetch ${path}`);
      await cache.put(path, response);
    }),
  );
}

function assetPaths(html) {
  return [...new Set([...html.matchAll(/\/assets\/[^"'\s>]+/g)].map((m) => m[0]))];
}

/** A missing asset gets the app's page (the single-page fallback), which mustn't be cached as JS or CSS. */
function cacheable(path, response) {
  return response.ok && !(path.startsWith("/assets/") && (response.headers.get("Content-Type") || "").includes("text/html"));
}

async function fetchAndCache(request) {
  const response = await fetch(request);
  if (cacheable(new URL(request.url).pathname, response)) {
    const copy = response.clone();
    void caches.open(CACHE).then((cache) => cache.put(request, copy));
  }
  return response;
}
