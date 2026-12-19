const CACHE_NAME = "qsr-o2o-vite-shell-v2";
const PRECACHE_PATHS = ["/", "/index.html", "/manifest.webmanifest", "/icon.svg"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_PATHS))
      .catch(() => undefined)
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k !== CACHE_NAME)
            .map((oldKey) => caches.delete(oldKey))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (
    url.pathname.startsWith("/api/") ||
    url.pathname.startsWith("/ws/") ||
    url.pathname.startsWith("/uploads/")
  ) {
    return;
  }

  // Immutable hashed Vite bundles: cache-first after fetch
  if (url.pathname.startsWith("/assets/")) {
    event.respondWith(
      caches.match(req).then((cached) => {
        if (cached) return cached;
        return fetch(req).then((res) => {
          if (res.ok) {
            const clone = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, clone)).catch(() => undefined);
          }
          return res;
        });
      })
    );
    return;
  }

  // SPA HTML navigations: network-first, falling back to cached /index.html offline
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok && (req.mode === "navigate" || url.pathname === "/index.html")) {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put("/index.html", clone)).catch(() => undefined);
        }
        return res;
      })
      .catch(() =>
        req.mode === "navigate"
          ? caches.match("/index.html")
          : caches.match(req)
      )
  );
});
