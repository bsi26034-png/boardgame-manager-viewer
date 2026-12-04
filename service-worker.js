const CACHE_PREFIX = 'boardgame-viewer-';
const SHELL_CACHE = `${CACHE_PREFIX}shell-v1`;
const DATA_CACHE = `${CACHE_PREFIX}public-v1`;
const SHELL_FILES = [
  './',
  'index.html',
  'manifest.webmanifest',
  'viewer.css',
  'viewer-app.js',
  'public-data.js',
  'storage.js',
  'pwa.js',
  'catalog.js',
  'style.css',
  'vendor/qrcode-generator.js',
  'icons/apple-touch-icon.png',
  'icons/icon-192.png',
  'icons/icon-512.png'
];
const SHELL_URLS = new Set(SHELL_FILES.map(file =>
  new URL(file, self.registration.scope).href));
const INDEX_URL = new URL('index.html', self.registration.scope).href;
const CURRENT_URL = new URL('current.json', self.registration.scope).href;
const GAMES_URL = new URL('games.json', self.registration.scope).href;
const SCOPE_PATH = new URL('./', self.registration.scope).pathname;

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL_CACHE);
    await cache.addAll(SHELL_FILES.map(file =>
      new Request(new URL(file, self.registration.scope), { cache: 'reload' })));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter(name =>
      name.startsWith(CACHE_PREFIX) && name !== SHELL_CACHE && name !== DATA_CACHE)
      .map(name => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' || request.mode === 'navigate' &&
      new URL(request.url).pathname !== SCOPE_PATH &&
      new URL(request.url).pathname !== new URL(INDEX_URL).pathname) return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin ||
      !(url.pathname === SCOPE_PATH || url.pathname.startsWith(SCOPE_PATH))) return;
  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const response = await fetch(request);
        if (response.ok) {
          const cache = await caches.open(SHELL_CACHE);
          await cache.put(INDEX_URL, response.clone());
        }
        return response;
      } catch {
        const cache = await caches.open(SHELL_CACHE);
        const cached = await cache.match(INDEX_URL);
        if (!cached) throw new Error('閲覧用アプリのキャッシュがありません。');
        return cached;
      }
    })());
    return;
  }
  if (SHELL_URLS.has(url.href)) {
    event.respondWith((async () => {
      const cache = await caches.open(SHELL_CACHE);
      return await cache.match(request) || fetch(request);
    })());
    return;
  }
  if (url.href === CURRENT_URL || url.href === GAMES_URL) {
    event.respondWith((async () => {
      const cache = await caches.open(DATA_CACHE);
      try {
        const response = await fetch(request);
        if (response.ok) await cache.put(request, response.clone());
        return response;
      } catch {
        const cached = await cache.match(request);
        if (!cached) throw new Error('公開データの保存済みコピーがありません。');
        const headers = new Headers(cached.headers);
        headers.set('X-BoardGame-Viewer-Cache', 'true');
        return new Response(cached.body, {
          status: cached.status,
          statusText: cached.statusText,
          headers
        });
      }
    })());
    return;
  }
  if (url.pathname.startsWith(`${SCOPE_PATH}images/`)) {
    event.respondWith((async () => {
      const cache = await caches.open(DATA_CACHE);
      const cached = await cache.match(request);
      if (cached) return cached;
      const response = await fetch(request);
      if (response.ok) await cache.put(request, response.clone());
      return response;
    })());
  }
});
