const CACHE_NAME = "p5-phone-v37";
const ASSETS = [
  "./",
  "./index.html",
  "./styles.css",
  "./app.js",
  "./map-svg.js",
  "./sns-ai.js",
  "./native-bridge.js",
  "./manifest.webmanifest",
  "./icon.svg",
  "./apple-touch-icon.png",
  "./icon-512.png",
  "./assets/map-bg.jpg",
  "./assets/navi-avatar.png",
  "./assets/config-collage.png",
  "./assets/today-brush-ink.png",
  "./assets/landmarks/dorm.png",
  "./assets/landmarks/academic.png",
  "./assets/landmarks/canteen.png",
  "./assets/landmarks/stadium.png",
  "./assets/landmarks/street.png",
  "./data/schedule.json",
  "./data/locations.json",
  "./data/landmarks-catalog.json",
  "./data/quests.json"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  event.respondWith(
    caches.match(event.request).then((cached) => {
      const network = fetch(event.request)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
          }
          return res;
        })
        .catch(() => cached);
      return cached || network;
    })
  );
});
