// Keeps the app working offline. Template: vite.config.ts fills in VERSION and PRECACHE (every file
// of this build) and writes it out as /sw.js.
//
// - Install: save every file of this build, so the app opens offline even right after the first
//   visit. Hashed files under /assets never change, so a copy an older version already has is reused
//   rather than downloaded again.
// - Pages (navigations) go to the network first, so a new deploy shows up when online. Offline, or if
//   the server doesn't answer within 4 s, they get this version's saved page, whose files are all saved
//   with it. The saved page is never replaced by a fetched one, which could need files not saved yet.
// - /api is never cached: data goes through the app's own local database and sync.
const VERSION = '__VERSION__';
const PRECACHE = __PRECACHE__;
const CACHE = `macros-${VERSION}`;

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await Promise.all(PRECACHE.map(async (url) => {
      if (url.startsWith('/assets/')) {
        const old = await caches.match(url);
        if (old) return cache.put(url, old);
      }
      const res = await fetch(url, { cache: 'reload' });
      if (!res.ok) throw new Error(`${url}: ${res.status}`);
      await cache.put(url, res);
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key !== CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});

function timeout(ms) {
  return new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), ms));
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;

  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        return await Promise.race([fetch(req), timeout(4000)]);
      } catch {
        return (await caches.match('/', { cacheName: CACHE })) ?? Response.error();
      }
    })());
    return;
  }

  event.respondWith((async () => {
    const hit = await caches.match(req, { ignoreSearch: true });
    if (hit) return hit;
    const res = await fetch(req);
    if (res.ok && url.pathname.startsWith('/assets/')) {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(req, copy));
    }
    return res;
  })());
});
