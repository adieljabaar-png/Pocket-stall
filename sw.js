// Pocket Stall — Production Service Worker (sw.js)
// Resilient offline-first caching and notification handling for HTTPS and localhost PWA deployments.

const CACHE_NAME = 'pocket-stall-cache-v3';
const CORE_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './icon-180.png',
  './icon-192.png',
  './icon-512.png'
];

// Install: Pre-cache each asset independently so one missing file never blocks offline caching
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      const results = await Promise.allSettled(
        CORE_ASSETS.map(async (url) => {
          const response = await fetch(url, { cache: 'reload' });
          if (!response || !response.ok) {
            throw new Error(`HTTP ${response ? response.status : 'ERR'} for ${url}`);
          }
          await cache.put(url, response.clone());
          return url;
        })
      );

      results
        .filter((r) => r.status === 'rejected')
        .forEach((r) => console.warn('[Pocket Stall SW] Pre-cache skipped:', r.reason));
    })
  );
  self.skipWaiting();
});

// Activate: Remove outdated caches (including v1/v2) and take immediate control of open clients
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((cacheNames) =>
      Promise.all(
        cacheNames
          .filter((name) => name !== CACHE_NAME)
          .map((name) => caches.delete(name))
      )
    ).then(() => self.clients.claim())
  );
});

// Allow the page to trigger immediate activation of an updated Service Worker
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

// Notification click: Close alert and focus or reopen Pocket Stall
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) {
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow('./');
      }
    })
  );
});

// Fetch: Network-first for navigation (fresh app updates), stale-while-revalidate for assets
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || !req.url.startsWith('http')) {
    return;
  }

  // Only cache same-origin requests
  const reqUrl = new URL(req.url);
  if (reqUrl.origin !== self.location.origin) {
    return;
  }

  // Navigation requests (HTML shell): Network-first with cached ./index.html fallback
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200 && networkResponse.type === 'basic') {
            const copy = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put('./index.html', copy));
          }
          return networkResponse;
        })
        .catch(async () => {
          const cachedExact = await caches.match(req);
          if (cachedExact) return cachedExact;
          return (await caches.match('./index.html')) || (await caches.match('./'));
        })
    );
    return;
  }

  // Static same-origin assets: Cache-first with background refresh
  event.respondWith(
    caches.match(req).then((cachedResponse) => {
      const fetchAndUpdate = fetch(req)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200 && networkResponse.type === 'basic') {
            const copy = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
          }
          return networkResponse;
        })
        .catch(() => cachedResponse);

      return cachedResponse || fetchAndUpdate;
    })
  );
});