/* 다음열차 서비스 워커
 * 전략: 같은 출처 요청은 network-first (성공 시 캐시 갱신, 실패 시 캐시 폴백)
 *  - 항상 최신 코드/데이터를 우선 사용하고, 오프라인에서는 마지막 버전으로 동작
 *  - 지도 타일/폰트 등 외부 출처 요청은 캐시하지 않는다 (용량·정책)
 */
const CACHE_NAME = 'next-train-v4'; // v4: 앱/PWA 아이콘 교체

const PRECACHE = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/variables.css',
  './css/layout.css',
  './css/components.css',
  './js/main.js',
  './js/state.js',
  './js/app-config.js',
  './js/config.js',
  './js/graph.js',
  './js/route.js',
  './js/map.js',
  './js/map-adapter.js',
  './js/trains.js',
  './js/board.js',
  './js/geo.js',
  './js/ui.js',
  './js/combobox.js',
  './js/history.js',
  './stations.json',
  './edges.json',
  './line_colors.json',
  './icons/icon-192.png',
  './icons/icon-512.png',
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(PRECACHE))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;

  event.respondWith(
    fetch(event.request)
      .then(res => {
        const copy = res.clone();
        caches.open(CACHE_NAME).then(cache => cache.put(event.request, copy));
        return res;
      })
      .catch(() =>
        caches.match(event.request).then(hit => hit || caches.match('./index.html'))
      )
  );
});
