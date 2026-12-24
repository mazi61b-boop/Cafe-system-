// Service worker: caches the app shell so the shop opens instantly and shows a friendly screen offline.
// API calls are never cached (menu, stock and payments must always be live).
const CACHE = 'cafe-shop-v3';
const SHELL = ['/shop/', '/shop/shop.css', '/shop/shop.js', '/shop/gear.js', '/shop/bulk.js', '/weight.js', '/shop/manifest.webmanifest', '/shop/icons/icon-192.png', '/shop/icons/apple-touch-icon.png'];

self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/') || !url.pathname.startsWith('/shop/')) return;
  // network first, fall back to cache (so updates show up as soon as the user is online)
  e.respondWith(fetch(e.request).then((res) => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
    return res;
  }).catch(() => caches.match(e.request).then((r) => r || caches.match('/shop/'))));
});
