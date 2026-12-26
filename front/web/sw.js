// Cache only the public interface. No API requests, messages or personal data.
const version = 'baby-ui-v16';
const captureScript = '/speech/capture.js';
const assets = ['/', '/styles.css', '/app.js', '/library.js', '/growth-chart.js', '/who-growth.js', '/speech/input.js', captureScript, '/manifest.webmanifest', '/icon-180.png', '/icon-192.png','/icon-512.png','/baby-portraits.webp'];
self.addEventListener('install', event => event.waitUntil((async () => {
  const cache = await caches.open(version);
  await cache.addAll(assets);
  await self.skipWaiting();
})()));
self.addEventListener('activate', event => event.waitUntil((async () => {
  const keys = await caches.keys();
  await Promise.all(keys.filter(key => key.startsWith('baby-ui-') && key !== version).map(key => caches.delete(key)));
  await self.clients.claim();
})()));
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin || event.request.method !== 'GET' || !assets.includes(url.pathname) || url.search) return;
  event.respondWith((async () => {
    const cache = await caches.open(version);
    if (url.pathname === captureScript) {
      const cached = await cache.match(captureScript);
      if (cached) return cached;
    }
    try {
      const response = await fetch(event.request);
      if (response.ok && !response.redirected) await cache.put(url.pathname, response.clone()).catch(() => {});
      return response;
    } catch {
      return (await cache.match(url.pathname)) || Response.error();
    }
  })());
});
