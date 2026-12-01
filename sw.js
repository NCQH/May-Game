const CACHE = 'bangbang-web-v42';
const MANIFEST = '/games/bangbang/html5/cache-manifest.json';
const ENTRY = '/games/bangbang/html5/';
const BOOT = ENTRY + 'index.html';

function cacheKey(url, origin) {
  const u = new URL(url);
  if (u.origin !== origin) return null;
  if (u.pathname.startsWith('/html5/')) return origin + '/games/bangbang/html5/' + u.pathname.slice(7) + u.search;
  if (u.pathname.startsWith('/rez/')) return origin + '/games/bangbang/rez/' + u.pathname.slice(5) + u.search;
  if (u.pathname.startsWith('/games/bangbang/')) return u.href;
  return null;
}

self.addEventListener('install', (event) => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const { pathname } = new URL(request.url);
  if (pathname === MANIFEST || request.headers.has('X-BangBang-Install')) return; // Installer writes its own verified responses.
  if (request.mode === 'navigate') {
    if (pathname !== ENTRY && pathname !== BOOT && pathname !== ENTRY.slice(0, -1)) return;
    // Online redirects must resolve normally; only an offline fallback uses the cache.
    event.respondWith(fetch(request).catch(async () => {
      const hit = await (await caches.open(CACHE)).match(BOOT);
      return hit ? new Response(hit.body, { headers: hit.headers }) : Response.error();
    }));
    return;
  }
  const key = cacheKey(request.url, location.origin);
  if (!key) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(key) || (/[?](?:v=[^&]+|boot\d+)$/.test(key) && await cache.match(key.replace(/[?](?:v=[^&]+|boot\d+)$/, '')));
    return hit || fetch(request);
  })());
});
