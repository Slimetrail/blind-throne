// Blind Throne Service Worker — offline shell & asset cache (Build 3 · Version 1)
const CACHE_NAME = "blind-throne-b3v1-vc16-fix2";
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
  "./src/firebase-config.js",
  "./src/online-gate.js",
  "./src/online.js",
  "./vendor/firebase/firebase-app.js",
  "./vendor/firebase/firebase-auth.js",
  "./vendor/firebase/firebase-database.js",
  "./src/flavor.js",
  "./src/adaptive-bridge.js",
  "./src/internal-features.js",
  "./assets/art/card-back.webp",
  "./assets/art/joker-high.webp",
  "./assets/art/joker-low.webp",
  "./assets/art/table/table-topdown.webp",
  "./assets/slimetrail-intro-landscape.mp4",
  "./assets/intro.mp4",
  "./assets/art/menu-bg.webp",
  "./assets/art/cards/10C.webp",
  "./assets/art/cards/10D.webp",
  "./assets/art/cards/10H.webp",
  "./assets/art/cards/10S.webp",
  "./assets/art/cards/2C.webp",
  "./assets/art/cards/2D.webp",
  "./assets/art/cards/2H.webp",
  "./assets/art/cards/2S.webp",
  "./assets/art/cards/3C.webp",
  "./assets/art/cards/3D.webp",
  "./assets/art/cards/3H.webp",
  "./assets/art/cards/3S.webp",
  "./assets/art/cards/4C.webp",
  "./assets/art/cards/4D.webp",
  "./assets/art/cards/4H.webp",
  "./assets/art/cards/4S.webp",
  "./assets/art/cards/5C.webp",
  "./assets/art/cards/5D.webp",
  "./assets/art/cards/5H.webp",
  "./assets/art/cards/5S.webp",
  "./assets/art/cards/6C.webp",
  "./assets/art/cards/6D.webp",
  "./assets/art/cards/6H.webp",
  "./assets/art/cards/6S.webp",
  "./assets/art/cards/7C.webp",
  "./assets/art/cards/7D.webp",
  "./assets/art/cards/7H.webp",
  "./assets/art/cards/7S.webp",
  "./assets/art/cards/8C.webp",
  "./assets/art/cards/8D.webp",
  "./assets/art/cards/8H.webp",
  "./assets/art/cards/8S.webp",
  "./assets/art/cards/9C.webp",
  "./assets/art/cards/9D.webp",
  "./assets/art/cards/9H.webp",
  "./assets/art/cards/9S.webp",
  "./assets/art/cards/AC.webp",
  "./assets/art/cards/AD.webp",
  "./assets/art/cards/AH.webp",
  "./assets/art/cards/AS.webp",
  "./assets/art/cards/JC.webp",
  "./assets/art/cards/JD.webp",
  "./assets/art/cards/JH.webp",
  "./assets/art/cards/JS.webp",
  "./assets/art/cards/KC.webp",
  "./assets/art/cards/KD.webp",
  "./assets/art/cards/KH.webp",
  "./assets/art/cards/KS.webp",
  "./assets/art/cards/QC.webp",
  "./assets/art/cards/QD.webp",
  "./assets/art/cards/QH.webp",
  "./assets/art/cards/QS.webp",
  "./assets/art/opponents/opponent-01.webp",
  "./assets/art/opponents/opponent-02.webp",
  "./assets/art/opponents/opponent-03.webp",
  "./assets/art/opponents/opponent-04.webp",
  "./assets/art/opponents/opponent-05.webp",
  "./assets/art/opponents/opponent-06.webp",
  "./assets/art/opponents/opponent-07.webp",
  "./assets/art/opponents/opponent-08.webp",
  "./assets/art/opponents/opponent-09.webp",
  "./assets/art/opponents/opponent-10.webp",
  "./assets/art/opponents/opponent-11.webp",
  "./assets/art/opponents/opponent-12.webp",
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
