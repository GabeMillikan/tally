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
    event.respondWith(networkFirstShell());
  } else if (url.pathname.startsWith("/assets/")) {
    // Hashed filenames never change, so cache-first is safe.
    event.respondWith(caches.match(request, { ignoreVary: true }).then((hit) => hit || fetchAndCache(request)));
  } else {
    event.respondWith(caches.match(request, { ignoreVary: true }).then((hit) => hit || fetchAndCache(request)).catch(() => fetch(request)));
  }
});

async function networkFirstShell() {
  const cache = await caches.open(CACHE);
  try {
    const response = await Promise.race([
      fetch("/"),
      new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), 4000)),
    ]);
    if (response.ok) {
      const html = await response.clone().text();
      await cache.put("/", response.clone());
      // Cache the new build's assets and drop the old ones.
      void cacheAssetsOf(cache, html, true);
    }
    return response;
  } catch {
    return (await cache.match("/", { ignoreVary: true })) || Response.error();
  }
}

async function cacheAssetsOf(cache, html, prune = false) {
  const assets = new Set([...html.matchAll(/\/assets\/[^"'\s>]+/g)].map((m) => m[0]));
  await Promise.all([...assets].map(async (path) => (await cache.match(path, { ignoreVary: true })) || cache.add(path)));
  if (prune) {
    for (const request of await cache.keys()) {
      const path = new URL(request.url).pathname;
      if (path.startsWith("/assets/") && !assets.has(path)) await cache.delete(request);
    }
  }
}

async function fetchAndCache(request) {
  const response = await fetch(request);
  if (response.ok) (await caches.open(CACHE)).put(request, response.clone());
  return response;
}
