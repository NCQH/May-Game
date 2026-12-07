/* Main-site shell cache. Game origins and heavy runtimes keep their own SW. */
const CACHE = "may-game-shell-v1";
const SHELL = [
  "./",
  "./index.html",
  "./games.json",
  "./assets/css/typography.css",
  "./assets/css/fonts.css",
  "./assets/css/arcade.css?v=8",
  "./assets/css/viewport.css?v=6",
  "./src/app.js?v=8",
  "./assets/js/catalog.js",
  "./assets/js/settings.js",
  "./assets/js/game-kit.js",
  "./assets/js/game-sdk.js",
  "./assets/js/game-menu.js",
  "./assets/css/shared.css",
  "./assets/favicon.ico?v=1",
  "./assets/favicon.svg?v=1",
];
const PATHS = new Set(SHELL.map((url) => new URL(url, self.location).pathname));
// Light games cache after first visit; heavy/PvZ/Bang Bang keep their own strategy.
const FONTS = /^\/assets\/fonts\//;
const LIGHT = /^\/games\/(tetris|pikachu|flappy-bird|o-an-quan|co-caro|co-tuong|snake|2048|do-min|pha-gach)\//;

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(
    keys.filter((key) => key.startsWith("may-game-shell-") && key !== CACHE).map((key) => caches.delete(key)),
  )).then(() => self.clients.claim()));
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  const light = LIGHT.test(url.pathname);
  if (request.mode === "navigate") {
    if (url.pathname !== "/" && url.pathname !== "/index.html" && !light) return;
    const key = light ? url.pathname : "/index.html";
    event.respondWith(fetch(request).then(async (response) => {
      const cache = await caches.open(CACHE);
      await cache.put(key, response.clone());
      return response;
    }).catch(() => caches.match(key)));
    return;
  }
  if (FONTS.test(url.pathname) || light) {
    event.respondWith(fetch(request).then(async (response) => {
      const cache = await caches.open(CACHE);
      await cache.put(request.url, response.clone());
      return response;
    }).catch(() => caches.match(request.url)));
    return;
  }
  if (!PATHS.has(url.pathname)) return;
  // Network-first keeps shell updates fresh; cache is the offline fallback.
  event.respondWith(fetch(request).then(async (response) => {
    const cache = await caches.open(CACHE);
    await cache.put(request, response.clone());
    return response;
  }).catch(() => caches.match(request)));
});
