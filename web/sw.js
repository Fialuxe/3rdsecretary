/**
 * @fileoverview 圏外でも画面を開けるように、画面のファイルだけを端末に置く。
 * いつも先にサーバーへ取りに行き、つながらない時だけ写しを使う。中身（/api）と、鍵の入った住所は置かない。
 */

const CACHE = 'acasic-page';
const FILES = [
  '/',
  '/app.js',
  '/care.js',
  '/core.js',
  '/path.js',
  '/wire.js',
  '/quick.js',
  '/people.js',
  '/overview.js',
  '/remote.js',
  '/river.js',
  '/style.css',
  '/water.js',
  '/surface.js',
  '/dig.js',
  '/ground.js',
  '/relay.js',
  '/welcome.js',
];

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)));
});
self.addEventListener('activate', (event) =>
  event.waitUntil(self.clients.claim()),
);
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (
    event.request.method !== 'GET' ||
    url.origin !== location.origin ||
    !FILES.includes(url.pathname)
  ) {
    return;
  }
  // 住所の # の後に鍵が付いていることがあるので、写しの名前には道だけを使う
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      try {
        const response = await fetch(event.request);
        if (response.ok) {
          event.waitUntil(cache.put(url.pathname, response.clone()));
        }
        return response;
      } catch (error) {
        const copy = await cache.match(url.pathname);
        if (copy) {
          return copy;
        }
        throw error;
      }
    })(),
  );
});
