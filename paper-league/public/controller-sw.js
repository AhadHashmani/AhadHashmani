const cacheName = 'paper-controller-v1';
const files = new Set([
  '/controller.html', '/controller.webmanifest', '/phone-192.png', '/phone-512.png',
  '/js/controller.js', '/js/phone-feedback.js', '/css/phone-tokens.css', '/css/cardstock.css',
  '/fonts/baloo-2.woff2', '/fonts/nunito.woff2',
]);
self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll([...files])));
});
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', event => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.search || !files.has(url.pathname)) return;
  event.respondWith(fetch(request).catch(() => caches.open(cacheName).then(cache => cache.match(request))));
});
