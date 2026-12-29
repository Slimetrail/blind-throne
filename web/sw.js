// Blind Throne Service Worker — offline shell & asset cache (Build 2 · Version 1)
const CACHE_NAME = "blind-throne-b2v1-vc10";
const CORE_ASSETS = [
  "./",
  "./index.html",
  "./styles.css",
  "./manifest.webmanifest",
  "./src/main.js",
  "./src/ui.js",
  "./src/rules.js",
  "./src/bots.js",
  "./src/cards.js",
  "./src/names.js",
  "./src/config.js",
  "./src/audio.js",
  "./src/rng.js",
  "./src/flavor.js",
  "./src/adaptive-bridge.js",
  "./src/internal-features.js",
  "./assets/art/card-back.webp",
  "./assets/art/joker-high.webp",
  "./assets/art/joker-low.webp",
  "./assets/art/table/table-topdown.webp",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(CORE_ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== self.location.origin) return;
  // Always hit network for version.json so the update button sees new releases
  if (url.pathname.endsWith("/version.json")) {
    event.respondWith(fetch(event.request, { cache: "no-store" }));
    return;
  }
  event.respondWith(
    caches.match(event.request).then((cached) => {
      if (cached) return cached;
      return fetch(event.request).then((resp) => {
        if (resp && resp.ok && resp.type === "basic") {
          const copy = resp.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
        }
        return resp;
      });
    })
  );
});
