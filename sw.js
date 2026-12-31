/* Delux Gutters offline cache.
   Bump CACHE on every release so old caches are deleted on activate.
   App shell (HTML/JS/CSS/manifest) is network-first with a 3s timeout,
   then cache fallback, so an online open gets the newest version.
   Fonts, images, and vendor libraries stay cache-first. */
var CACHE = "delux-gutters-v28";
var SHELL_TIMEOUT_MS = 3000;
var ASSETS = [
  "./",
  "./index.html",
  "./app.css",
  "./app.js",
  "./sheets.js",
  "./address.js",
  "./quo.js",
  "./field.js",
  "./preview.js",
  "./jobs.js",
  "./flow.js",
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

function isMapRequest(url) {
  return url.indexOf("tile.openstreetmap.org") >= 0 || url.indexOf("nominatim.openstreetmap.org") >= 0;
}

function isShellRequest(request) {
  if (request.mode === "navigate") return true;
  var path = new URL(request.url).pathname;
  return /\.(?:html|js|css|json)$/.test(path) || /\/$/.test(path);
}

function putCache(request, response) {
  if (!response || !response.ok) return;
  var copy = response.clone();
  caches.open(CACHE).then(function (cache) { cache.put(request, copy); });
}

function cacheFallback(request) {
  return caches.match(request).then(function (cached) {
    return cached || caches.match("./index.html");
  });
}

function networkFirst(request) {
  return new Promise(function (resolve) {
    var settled = false;
    var timer = setTimeout(function () {
      caches.match(request).then(function (cached) {
        if (!settled && cached) {
          settled = true;
          resolve(cached);
        }
      });
    }, SHELL_TIMEOUT_MS);

    fetch(request).then(function (response) {
      putCache(request, response);
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve(response);
      }
    }).catch(function () {
      if (settled) return;
      clearTimeout(timer);
      cacheFallback(request).then(function (cached) {
        settled = true;
        resolve(cached);
      });
    });
  });
}

function cacheFirst(request) {
  return caches.match(request).then(function (cached) {
    if (cached) return cached;
    return fetch(request).then(function (response) {
      putCache(request, response);
      return response;
    }).catch(function () {
      return cacheFallback(request);
    });
  });
}

self.addEventListener("fetch", function (event) {
  if (event.request.method !== "GET") return;
  if (isMapRequest(event.request.url)) return;
  if (event.request.url.indexOf(self.location.origin) !== 0) return;
  if (event.request.url.indexOf("/api/") >= 0) return;
  event.respondWith(isShellRequest(event.request) ? networkFirst(event.request) : cacheFirst(event.request));
});
