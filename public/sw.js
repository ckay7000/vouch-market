/* Vouch service worker: keeps the app shell available through signal drops.
 * API calls are never cached here — sale pages persist their own last-known
 * snapshot in localStorage and clearly label it as offline. */
const CACHE = 'vouch-shell-v2';
const CORE = ['/', '/index.html', '/favicon.svg', '/og.jpg'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(CORE).catch(() => null)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;       // tunnel API etc. pass through
  if (url.pathname.startsWith('/api')) return;            // sale data handled by the app
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put('/index.html', copy)).catch(() => null); }
          return res;
        })
        .catch(async () => (await caches.match('/index.html')) || (await caches.match('/')) || Response.error())
    );
    return;
  }
  // Same-origin static assets (hashed JS/CSS/fonts/images): cache-first, then network.
  event.respondWith(
    caches.match(req).then((hit) => hit || fetch(req).then((res) => {
      if (res && res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => null); }
      return res;
    }).catch(() => hit || Response.error()))
  );
});
