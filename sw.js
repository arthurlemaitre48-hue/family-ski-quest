const VERSION = 'fsq-shell-15';
const SHELL = ['./', 'index.html', 'app.css', 'manifest.webmanifest', 'js/app.js', 'js/util.js', 'js/i18n.js', 'js/route.js', 'js/station.js', 'js/track.js', 'js/path.js', 'js/daymap.js', 'js/official.js', 'js/game.js', 'js/slopes.js', 'js/ask.js', 'js/guide.js', 'js/native.js', 'js/recap.js',
  'vendor/leaflet.js', 'vendor/leaflet.css', 'icons/icon-192.png',
  ...['400', '500', '600', '700'].map((w) => `fonts/barlow-latin-${w}-normal.woff2`),
  ...['700-normal', '800-normal', '700-italic', '800-italic'].map((w) => `fonts/barlow-condensed-latin-${w}.woff2`)];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('fsq-shell-') && k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

async function tile(request) {
  const cache = await caches.open('fsq-tiles');
  const hit = await cache.match(request);
  if (hit) return hit;
  const res = await fetch(request);
  if (res.ok) {
    await cache.put(request, res.clone());
    const keys = await cache.keys();
    if (keys.length > 400) await Promise.all(keys.slice(0, keys.length - 400).map((k) => cache.delete(k)));
  }
  return res;
}

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (url.hostname === 'tile.openstreetmap.org') e.respondWith(tile(e.request));
  else if (url.origin === location.origin) e.respondWith(caches.match(e.request, { ignoreSearch: true }).then((hit) => hit || fetch(e.request)));
});
