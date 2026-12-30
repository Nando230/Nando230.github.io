/* Delux Gutters offline cache. Bump CACHE when shipping a new version. */
var CACHE = "delux-gutters-v4";
var ASSETS = [
  "./",
  "./index.html",
  "./app.css",
  "./app.js",
  "./field.js",
  "./preview.js",
  "./manifest.json",
  "./vendor/leaflet/leaflet.css",
  "./vendor/leaflet/leaflet.js",
  "./fonts/fonts.css",
  "./fonts/Archivo-italic-800.woff2",
  "./fonts/Archivo-italic-900.woff2",
  "./fonts/Archivo-normal-600.woff2",
  "./fonts/Archivo-normal-700.woff2",
  "./fonts/Archivo-normal-800.woff2",
  "./fonts/Archivo-normal-900.woff2",
  "./fonts/Barlow-normal-400.woff2",
  "./fonts/Barlow-normal-500.woff2",
  "./fonts/Barlow-normal-600.woff2",
  "./fonts/Barlow-normal-700.woff2",
  "./fonts/BarlowCondensed-normal-500.woff2",
  "./fonts/BarlowCondensed-normal-600.woff2",
  "./fonts/BarlowCondensed-normal-700.woff2",
  "./icons/apple-touch-icon.png",
  "./icons/icon-192.png",
  "./icons/icon-256.png",
  "./icons/icon-512.png",
  "./img/logo.png",
  "./img/gutter.png",
  "./img/shield.png",
  "./vendor/html2canvas.min.js",
  "./vendor/jspdf.umd.min.js"
];

self.addEventListener("install", function (event) {
  event.waitUntil(
    caches.open(CACHE).then(function (cache) {
      return cache.addAll(ASSETS);
    }).then(function () {
      return self.skipWaiting();
    })
  );
});

self.addEventListener("activate", function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) {
        return caches.delete(k);
      }));
    }).then(function () {
      return self.clients.claim();
    })
  );
});

self.addEventListener("fetch", function (event) {
  if (event.request.method !== "GET") return;
  var url = event.request.url;
  if (url.indexOf("tile.openstreetmap.org") >= 0 || url.indexOf("nominatim.openstreetmap.org") >= 0) return;
  event.respondWith(
    caches.match(event.request).then(function (cached) {
      var fetched = fetch(event.request).then(function (res) {
        if (res && res.ok && event.request.url.indexOf(self.location.origin) === 0) {
          var copy = res.clone();
          caches.open(CACHE).then(function (cache) { cache.put(event.request, copy); });
        }
        return res;
      }).catch(function () {
        return cached || caches.match("./index.html");
      });
      return cached || fetched;
    })
  );
});
