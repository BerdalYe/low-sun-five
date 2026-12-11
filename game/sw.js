// Low Sun: the installed app's service worker. The game plays offline once loaded a first time.
// - The page, the code and the data (html, js, json, manifest): network first (an update arrives right away), the saved copy
//   otherwise (offline).
// - The rest (sounds, car, characters, images, font): the saved copy first, the network the first time. These files change
//   name (or ?v=) when they change.
// - Never: the leaderboards (/api/), anything that isn't a GET, partial requests (the streamed radio).
const CACHE = 'lowsun-v3';      // v2: the game moved to /game/ (every path is relative to this file); v3: no redirected index.html in the cache
const BASE = ['./', './manifest.webmanifest', './icons/icon-192.png', './icons/icon-512.png'];      // (not ./index.html: the server redirects it to ./, and a redirected copy can't answer a page load offline)

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(BASE)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('lowsun-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

const frais = (url, req) => req.mode === 'navigate' || /\.(html|js|mjs|json|webmanifest)$/.test(url.pathname) || url.pathname.endsWith('/');

self.addEventListener('fetch', (e) => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin || url.pathname.includes('/api/') || req.headers.has('range')) return;
  if (frais(url, req)) {
    e.respondWith(fetch(req).then((r) => {
      if (r.ok && r.status === 200) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
      return r;
    }).catch(() => caches.match(req, { ignoreSearch: req.mode === 'navigate' }).then((r) => r || caches.match(new URL('./', self.location).href))));
    return;
  }
  e.respondWith(caches.match(req).then((kept) => kept || fetch(req).then((r) => {
    if (r.ok && r.status === 200) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
    return r;
  })));
});
