// Service worker of the station desk (SRS 6.2.3 B "Service Worker Caching", SRS 3.5): keeps the
// desk's pages and the app's static files so the desk opens and works while the connection is down.
// Its scope is /station only. API answers are never cached: offline data lives in IndexedDB and
// localStorage (lib/parcel-offline.ts, lib/desk-offline.ts) and is sent back when the connection returns.

const CACHE = "fika-desk-v1";

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) {
        if (key.startsWith("fika-desk-") && key !== CACHE) await caches.delete(key);
      }
      await self.clients.claim();
    })(),
  );
});

/** Static files carry a content hash in their name: the cached copy is always right. */
async function cacheFirst(request) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) cache.put(request, response.clone());
  return response;
}

/** Pages: always the network's when there is one; the last copy only offline. */
async function networkFirst(request) {
  const cache = await caches.open(CACHE);
  try {
    const response = await fetch(request);
    if (response.ok && response.type === "basic") cache.put(request, response.clone());
    return response;
  } catch (err) {
    const cached =
      (await cache.match(request)) ?? (request.mode === "navigate" ? await cache.match("/station") : null);
    if (cached) return cached;
    throw err;
  }
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;
  if (url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/icons/")) {
    event.respondWith(cacheFirst(request));
  } else if (url.pathname.startsWith("/station")) {
    event.respondWith(networkFirst(request));
  }
});
