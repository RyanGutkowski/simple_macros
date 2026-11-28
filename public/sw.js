// Keeps the app working offline. The page (index.html) is network-first, so a new deploy shows up
// as soon as there's a connection, falling back to the kept copy offline. Built files under
// /assets have hashed names, so they never change and are served from the cache once fetched.
// /api is never cached: data goes through the app's own local database and sync.
const CACHE = 'macros-v2';
const SHELL = ['/', '/manifest.webmanifest', '/favicon.png', '/icon-192.png', '/icon-512.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;

  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put('/', copy));
          return res;
        })
        .catch(() => caches.match('/')),
    );
    return;
  }

  event.respondWith(
    caches.match(req).then((hit) => {
      const fetched = fetch(req).then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      });
      // Hashed build files never change: the cached copy is enough. Others refresh in the background.
      if (hit) {
        if (!url.pathname.startsWith('/assets/')) fetched.catch(() => {});
        return hit;
      }
      return fetched;
    }),
  );
});
