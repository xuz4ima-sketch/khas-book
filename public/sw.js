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

// the installed app has no browser error page to fall back on: say it ourselves
const OFFLINE = `<!DOCTYPE html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#203d4d"><title>Нет интернета — KHAS BOOK</title>
<style>body{margin:0;min-height:100vh;display:grid;place-content:center;justify-items:center;gap:14px;padding:24px;box-sizing:border-box;text-align:center;background:#203d4d;color:#eef3f5;font:16px/1.5 system-ui,sans-serif}h1{margin:0;font-size:24px}p{margin:0;color:#a8bcc7}a{margin-top:10px;padding:14px 28px;border-radius:14px;background:#eef3f5;color:#14232c;font-weight:600;text-decoration:none}</style>
<h1>Нет интернета</h1><p>Эта страница ещё не открывалась на вашем устройстве. Проверьте связь и попробуйте снова.</p><a href="">Обновить</a></html>`;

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
    if (event.request.mode === "navigate") return new Response(OFFLINE, { status: 503, headers: { "Content-Type": "text/html; charset=utf-8" } });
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
