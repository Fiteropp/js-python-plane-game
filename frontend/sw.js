// Bump this version whenever shell files change so the new worker installs a
// fresh cache and old caches are removed on activation.
const CACHE_NAME = 'plane-survival-shell-v4';
const TILE_CACHE_NAME = 'plane-survival-tile-cache-v1';
const MAX_TILES = 500;
const CACHE_DURATION = 30 * 24 * 60 * 60 * 1000; // 30 days

const SHELL_ASSETS = [
  '/',
  '/index.html',
  '/styles.css',
  '/game-data.js',
  '/app.js',
  '/map.js',
  '/routes.js',
  '/vendor/leaflet/leaflet.css',
  '/vendor/leaflet/leaflet.js',
  '/vendor/leaflet/images/layers.png',
  '/vendor/leaflet/images/layers-2x.png',
  '/vendor/leaflet/images/marker-icon.png',
  '/vendor/leaflet/images/marker-icon-2x.png',
  '/vendor/leaflet/images/marker-shadow.png',
  '/vendor/leaflet-markercluster/leaflet.markercluster.js',
  '/vendor/leaflet-markercluster/MarkerCluster.css',
  '/vendor/leaflet-markercluster/MarkerCluster.Default.css',
];

const TILE_HOSTS = [
  'tile.openstreetmap.org',
  'a.tile.openstreetmap.org',
  'b.tile.openstreetmap.org',
  'c.tile.openstreetmap.org',
  'basemaps.cartocdn.com',
  'a.basemaps.cartocdn.com',
  'b.basemaps.cartocdn.com',
  'c.basemaps.cartocdn.com',
];

function isTileRequest(url) {
  try {
    const u = new URL(url);
    return TILE_HOSTS.includes(u.hostname) && u.pathname.match(/\/\d+\/\d+\/\d+/);
  } catch {
    return false;
  }
}

async function cacheTile(request, response) {
  if (!response.ok) return response;

  const cache = await caches.open(TILE_CACHE_NAME);
  const keys = await cache.keys();

  if (keys.length >= MAX_TILES) {
    await cache.delete(keys[0]);
  }

  const headers = new Headers(response.headers);
  headers.set('sw-cached-at', Date.now().toString());
  headers.set('sw-cache-ttl', CACHE_DURATION.toString());

  // Build the cached copy from a clone so the original response body stays
  // intact for the page.
  const cachedResponse = new Response(response.clone().body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });

  await cache.put(request, cachedResponse);
  return response;
}

async function getCachedTile(request) {
  const cache = await caches.open(TILE_CACHE_NAME);
  const cached = await cache.match(request);

  if (!cached) return null;

  const cachedAt = parseInt(cached.headers.get('sw-cached-at') || '0', 10);
  const ttl = parseInt(cached.headers.get('sw-cache-ttl') || '0', 10);

  if (Date.now() - cachedAt > ttl) {
    await cache.delete(request);
    return null;
  }

  const response = new Response(cached.body, {
    status: cached.status,
    statusText: cached.statusText,
    headers: cached.headers,
  });
  response.headers.set('x-tile-cache', 'HIT');
  return response;
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      // Reload from the network instead of the browser HTTP cache so a new
      // shell version cannot be installed with stale files.
      return cache.addAll(SHELL_ASSETS.map(url => new Request(url, { cache: 'reload' })));
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((names) => {
      return Promise.all(
        names
          .filter((name) => name !== CACHE_NAME && name !== TILE_CACHE_NAME)
          .map((name) => caches.delete(name))
      );
    })
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  if (request.method !== 'GET') return;

  if (isTileRequest(request.url)) {
    event.respondWith(
      (async () => {
        const cached = await getCachedTile(request);
        if (cached) return cached;

        try {
          const response = await fetch(request);
          return cacheTile(request, response);
        } catch {
          return new Response('Tile unavailable', { status: 503 });
        }
      })()
    );
    return;
  }

  if (url.origin === location.origin && !url.pathname.startsWith('/api/')) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE_NAME);
        try {
          // Bypass the HTTP cache so shell files always refresh from the
          // server when online; the Cache Storage copy remains the fallback.
          const response = await fetch(request, { cache: 'no-store' });
          if (response.ok) cache.put(request, response.clone());
          return response;
        } catch {
          const cached = await cache.match(request);
          if (cached) return cached;
          if (request.mode === 'navigate') {
            const shell = await cache.match('/index.html') || await cache.match('/');
            if (shell) return shell;
          }
          return new Response('Offline', { status: 503 });
        }
      })()
    );
  }
});

self.addEventListener('message', (event) => {
  if (event.data === 'skipWaiting') self.skipWaiting();
  if (event.data === 'clearTileCache') {
    caches.delete(TILE_CACHE_NAME).then(() => {
      event.ports[0].postMessage({ cleared: true });
    });
  }
});
