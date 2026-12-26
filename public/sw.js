/* KHAS BOOK service worker: repeat visits come from the device, not from the network.
   - /_next/static/ (file names carry a hash, never change): cache first.
   - covers, photos, pattern, pdf.js files: from the cache at once, refreshed in the background.
   - pages, router data, stock.json: network first, the cached copy only when offline.
   - library PDFs and audio are not touched (big files, range requests). */
const VERSION = "v2";
const STATIC = `static-${VERSION}`;
const MEDIA = `media-${VERSION}`;
const PAGES = `pages-${VERSION}`;
const KEEP = [STATIC, MEDIA, PAGES];
const LIMIT = { [STATIC]: 400, [MEDIA]: 200, [PAGES]: 400 };

self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (!KEEP.includes(key)) await caches.delete(key);
    if (self.registration.navigationPreload) await self.registration.navigationPreload.enable();
    await self.clients.claim();
  })());
});

async function put(cacheName, request, response) {
  if (!response || !response.ok || response.type !== "basic" || response.redirected) return;
  const cache = await caches.open(cacheName);
  await cache.put(request, response);
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - LIMIT[cacheName]; i++) await cache.delete(keys[i]);
}

async function cacheFirst(event, cacheName) {
  const hit = await caches.match(event.request);
  if (hit) return hit;
  const res = await fetch(event.request);
  event.waitUntil(put(cacheName, event.request, res.clone()));
  return res;
}

async function staleWhileRevalidate(event, cacheName) {
  const hit = await caches.match(event.request);
  const fresh = fetch(event.request).then((res) => { event.waitUntil(put(cacheName, event.request, res.clone())); return res; });
  if (hit) { event.waitUntil(fresh.catch(() => {})); return hit; }
  return fresh;
}

async function networkFirst(event) {
  try {
    const res = (await event.preloadResponse) || (await fetch(event.request));
    event.waitUntil(put(PAGES, event.request, res.clone()));
    return res;
  } catch (err) {
    const hit = await caches.match(event.request, { ignoreVary: true });
    if (hit) return hit;
    throw err;
  }
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET" || req.headers.has("range")) return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  const path = url.pathname;
  if (/\/library\/[^/]+\.(pdf|mp3)$/.test(path) || /\/library\/audio\//.test(path)) return;

  if (path.includes("/_next/static/")) return event.respondWith(cacheFirst(event, STATIC));
  if (/\/(covers|photos|pdfjs)\//.test(path) || /\.(webp|png|jpe?g|svg|woff2)$/.test(path)) return event.respondWith(staleWhileRevalidate(event, MEDIA));
  if (req.mode === "navigate" || path.endsWith(".txt") || path.endsWith("/stock.json")) return event.respondWith(networkFirst(event));
});
