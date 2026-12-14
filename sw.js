// LikeEF — service worker. Оболочка приложения доступна офлайн,
// но свежие файлы всегда берутся из сети (network-first), чтобы обновления применялись сразу.

const CACHE = "likeef-shell-v3";

const SHELL = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./assets/style.css?v=2",
  "./assets/app.js?v=2",
  "./assets/icon-192.png",
  "./assets/icon-512.png",
  "./docs/terms.html",
  "./docs/privacy.html",
  "./docs/disclaimer.html",
  "./docs/methods.html"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) =>
      Promise.all(
        SHELL.map((url) =>
          cache.add(url).catch(() => {
            // один недоступный файл не должен ломать установку
          })
        )
      )
    ).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;

  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response && response.status === 200) {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put(request, copy)).catch(() => {});
        }
        return response;
      })
      .catch(() =>
        caches.match(request).then((hit) => {
          if (hit) return hit;
          if (request.mode === "navigate") return caches.match("./index.html");
          return new Response("", { status: 503 });
        })
      )
  );
});
