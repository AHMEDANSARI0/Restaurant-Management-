/**
 * Phase 20 — offline shell (PWA).
 *
 * Maqsad: waiter ka phone network chala jaye to bhi POS khule, order liya jaye
 * (order pehle se IndexedDB queue mein jata hai) aur internet aane par khud sync ho.
 *
 * Nitiyan (strategies):
 *   - HTML pages (navigation)  : network pehle, 4 second wait; na mile to cache,
 *                                wo bhi na ho to /offline page.
 *   - Staff pages (/pos, /admin, /kds…) : **kabhi cache nahi**. Warna shared
 *                                tablet par logout ke baad purane bills/customers
 *                                cache se khul jate hain (aur numbers bhi purane).
 *   - /_next/static, icons     : cache pehle (ye files kabhi nahi badaltin).
 *   - Baqi same-origin GET     : pehle cache dikhao, peeche se update kar lo (SWR).
 *   - /api/ aur POST/PUT       : kabhi cache nahi — seedha network.
 */

const VERSION = "v4";
const SHELL_CACHE = `resto-shell-${VERSION}`;
const PAGE_CACHE = `resto-pages-${VERSION}`;
const ASSET_CACHE = `resto-assets-${VERSION}`;

const OFFLINE_URL = "/offline";
const PRECACHE = [
  OFFLINE_URL,
  "/icon-192.png",
  "/icon-512.png",
  "/icon-maskable-512.png",
];

const NETWORK_TIMEOUT_MS = 4000;

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      // Ek file na mile to poora install fail na ho.
      .then((cache) => Promise.allSettled(PRECACHE.map((url) => cache.add(url))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => ![SHELL_CACHE, PAGE_CACHE, ASSET_CACHE].includes(key))
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("message", (event) => {
  if (event.data === "SKIP_WAITING") self.skipWaiting();
});

/** Login ke baad wale pages — inka HTML cache nahi hota (data leak + stale numbers). */
const PRIVATE_PREFIXES = ["/admin", "/pos", "/kds", "/waiter", "/shift", "/rider", "/platform", "/print"];

function isPrivate(url) {
  return PRIVATE_PREFIXES.some(
    (prefix) => url.pathname === prefix || url.pathname.startsWith(prefix + "/"),
  );
}

function isAsset(url) {
  return (
    url.pathname.startsWith("/_next/static/") ||
    /\.(?:css|js|woff2?|ttf|otf|png|jpg|jpeg|svg|webp|ico)$/.test(url.pathname)
  );
}

/** Network pehle; slow ho to cache; kuch na ho to offline page. */
async function networkFirstPage(request) {
  const cache = await caches.open(PAGE_CACHE);
  try {
    const response = await Promise.race([
      fetch(request),
      new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), NETWORK_TIMEOUT_MS)),
    ]);
    if (response && response.ok) cache.put(request, response.clone());
    return response;
  } catch {
    const cached = await cache.match(request);
    if (cached) return cached;
    const shell = await caches.open(SHELL_CACHE);
    return (await shell.match(OFFLINE_URL)) ?? Response.error();
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(ASSET_CACHE);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) cache.put(request, response.clone());
  return response;
}

async function staleWhileRevalidate(request) {
  const cache = await caches.open(ASSET_CACHE);
  const cached = await cache.match(request);
  const network = fetch(request)
    .then((response) => {
      if (response.ok) cache.put(request, response.clone());
      return response;
    })
    .catch(() => null);
  return cached ?? (await network) ?? Response.error();
}

self.addEventListener("fetch", (event) => {
  const { request } = event;

  // Sirf GET. Order bhejna (POST) kabhi cache nahi hota — wo queue khud sambhalti hai.
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return;
  if (url.pathname === "/sw.js") return;

  if (request.mode === "navigate") {
    // Staff pages: sirf network. Net na ho to offline shell (cache se purana data nahi).
    if (isPrivate(url)) {
      event.respondWith(
        fetch(request).catch(async () => {
          const shell = await caches.open(SHELL_CACHE);
          return (await shell.match(OFFLINE_URL)) ?? Response.error();
        }),
      );
      return;
    }
    event.respondWith(networkFirstPage(request));
    return;
  }

  if (isAsset(url)) {
    event.respondWith(cacheFirst(request));
    return;
  }

  event.respondWith(staleWhileRevalidate(request));
});
