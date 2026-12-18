// Service worker: caches the app shell so the app opens instantly (and offline).
// Weather data itself is NOT handled here; the app caches its own last forecast.
const VERSION = 'wx-shell-v7';
const SHELL = [
  './', 'index.html', 'manifest.webmanifest', 'css/style.css',
  'js/main.js', 'js/api.js', 'js/consensus.js', 'js/ui.js', 'js/icons.js', 'js/util.js', 'js/store.js', 'js/radar.js', 'js/day.js', 'js/hyper.js', 'js/nowcast.js', 'js/palette.js', 'js/astro.js',
  'vendor/leaflet.js', 'vendor/leaflet.css',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

// Same-origin: stale-while-revalidate. Cross-origin (weather APIs, map tiles): not intercepted.
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  e.respondWith(
    caches.open(VERSION).then(async (cache) => {
      const cached = await cache.match(req, { ignoreSearch: true });
      const network = fetch(req).then((res) => { if (res.ok) cache.put(req, res.clone()); return res; }).catch(() => null);
      return cached || (await network) || (req.mode === 'navigate' ? cache.match('index.html') : Response.error());
    }),
  );
});
