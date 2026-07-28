const CACHE = 'manutencao-shell-v2';
const ASSETS = ['/assets/app.css', '/assets/app.js'];
const OFFLINE_PATHS = new Set(['/app', ...ASSETS]);

self.addEventListener('install', (event) => event.waitUntil(
  caches.open(CACHE).then((cache) => cache.addAll(ASSETS)).then(() => self.skipWaiting()),
));

self.addEventListener('activate', (event) => event.waitUntil(
  caches.keys().then((keys) => Promise.all(keys.filter((key) => key.startsWith('manutencao-shell-') && key !== CACHE).map((key) => caches.delete(key)))).then(() => self.clients.claim()),
));

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin || !OFFLINE_PATHS.has(url.pathname)) return;
  // network-first: evita servir uma interface antiga após uma publicação.
  event.respondWith(fetch(event.request).then((response) => {
    if (response.ok) caches.open(CACHE).then((cache) => cache.put(event.request, response.clone()));
    return response;
  }).catch(() => caches.match(event.request)));
});
