// Low Sun : le service worker de l'application installée. Le jeu se joue hors ligne une fois chargé une première fois.
// - La page, le code et les données (html, js, json, manifeste) : réseau d'abord (une mise à jour arrive tout de suite), la copie gardée
//   sinon (hors ligne).
// - Le reste (sons, voiture, personnages, images, police) : la copie gardée d'abord, le réseau la première fois. Ces fichiers changent de
//   nom (ou de ?v=) quand ils changent.
// - Jamais : les classements (/api/), ce qui n'est pas un GET, les requêtes partielles (la radio en flux).
const CACHE = 'lowsun-v1';
const BASE = ['/', '/index.html', '/manifest.webmanifest', '/icons/icon-192.png', '/icons/icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(BASE)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('lowsun-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

const frais = (url, req) => req.mode === 'navigate' || /\.(html|js|mjs|json|webmanifest)$/.test(url.pathname) || url.pathname === '/';

self.addEventListener('fetch', (e) => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/') || req.headers.has('range')) return;
  if (frais(url, req)) {
    e.respondWith(fetch(req).then((r) => {
      if (r.ok && r.status === 200) { const copie = r.clone(); caches.open(CACHE).then((c) => c.put(req, copie)); }
      return r;
    }).catch(() => caches.match(req, { ignoreSearch: req.mode === 'navigate' }).then((r) => r || caches.match('/index.html'))));
    return;
  }
  e.respondWith(caches.match(req).then((gardee) => gardee || fetch(req).then((r) => {
    if (r.ok && r.status === 200) { const copie = r.clone(); caches.open(CACHE).then((c) => c.put(req, copie)); }
    return r;
  })));
});
