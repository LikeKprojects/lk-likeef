// LikeEF вЂ” service worker. РљСЌС€РёСЂСѓРµС‚ РѕР±РѕР»РѕС‡РєСѓ, С‡С‚РѕР±С‹ РїСЂРёР»РѕР¶РµРЅРёРµ РѕС‚РєСЂС‹РІР°Р»РѕСЃСЊ
// Р±РµР· СЃРµС‚Рё Рё СЂР°Р±РѕС‚Р°Р»Рё РёРЅСЃС‚СЂСѓРјРµРЅС‚С‹ Р±РµР· РјРѕРґРµР»Рё. Р—Р°РїСЂРѕСЃС‹ С‡Р°С‚Р° (РґСЂСѓРіРѕР№ РґРѕРјРµРЅ) РЅРµ С‚СЂРѕРіР°РµС‚.

const CACHE = "likeef-shell-v2";

const SHELL = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./assets/style.css",
  "./assets/app.js",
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
            // РѕРґРёРЅ РЅРµРґРѕСЃС‚СѓРїРЅС‹Р№ С„Р°Р№Р» РЅРµ РґРѕР»Р¶РµРЅ Р»РѕРјР°С‚СЊ СѓСЃС‚Р°РЅРѕРІРєСѓ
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

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put(request, copy)).catch(() => {});
          return response;
        })
        .catch(() =>
          caches.match(request).then((hit) => hit || caches.match("./index.html"))
        )
    );
    return;
  }

  event.respondWith(
    caches.match(request).then((hit) => {
      if (hit) return hit;
      return fetch(request).then((response) => {
        if (response && response.status === 200) {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put(request, copy)).catch(() => {});
        }
        return response;
      });
    })
  );
});

