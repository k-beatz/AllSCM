// Legt die App auf dem Gerät ab, damit sie ohne Internet läuft. Bei Änderungen VERSION erhöhen.
const VERSION = 'v2';
const FILES = ['./', 'index.html', 'style.css', 'app.js', 'audio.js', 'core.js', 'engrave.js', 'glyphs.js', 'detect.js', 'mic.js', 'mic-worklet.js', 'store.js',
  'manifest.webmanifest', 'icon-180.png', 'icon-192.png', 'icon-512.png', 'fonts/barlow-500.woff2', 'fonts/barlow-700.woff2'];
const NAME = `drumnotes-${VERSION}`;
self.addEventListener('install', (e) => e.waitUntil(caches.open(NAME).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys()
  .then((keys) => Promise.all(keys.filter((k) => k.startsWith('drumnotes-') && k !== NAME).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  e.respondWith(caches.open(NAME).then((c) => c.match(e.request, { ignoreSearch: true })).then((r) => r ?? fetch(e.request)));
});
