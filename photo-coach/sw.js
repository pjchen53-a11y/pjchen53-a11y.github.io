// 離線支援：有網路時抓最新版並更新快取，沒網路時用快取。
const CACHE = 'photo-coach-v10';
const SHELL = [
  './',
  './index.html',
  './css/style.css',
  './js/app.js',
  './js/angle.js',
  './js/scenes.js',
  './js/tips.js',
  './js/detect.js',
  './js/portrait.js',
  './js/filters.js',
  './js/subject.js',
  './js/skin.js',
  './js/reshape.js',
  './js/poses.js',
  './manifest.webmanifest',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const { request } = e;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  e.respondWith(
    fetch(request)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(request, copy));
        }
        return res;
      })
      .catch(() => caches.match(request, { ignoreSearch: true }).then((hit) => hit || caches.match('./index.html'))),
  );
});
