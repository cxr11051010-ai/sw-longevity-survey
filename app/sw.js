/* ============================================================
 * sw.js — Service Worker（离线核心：缓存全部应用外壳）
 * 策略：同源静态资源 cache-first；页面离线兜底 index.html；
 *       天地图瓦片请求不经过 SW（由 maps.js 的 IndexedDB 缓存处理）。
 * 更新版本号（CACHE_NAME）即可让用户下次打开时自动更新。
 * ============================================================ */
'use strict';

const CACHE_NAME = 'cskc-v2.4.2';
const APP_SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/app.css',
  './lib/leaflet.js',
  './lib/leaflet.css',
  './js/db.js',
  './js/geo.js',
  './js/media.js',
  './js/save.js',
  './js/maps.js',
  './js/forms.js',
  './js/export.js',
  './js/app.js',
  './js/data/questionnaire.js',
  './js/data/questionnaire_202611.js',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-192.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  // 仅处理同源 GET；跨域（天地图瓦片等）直接放行网络
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;

  e.respondWith(
    caches.match(e.request, { ignoreSearch: url.pathname === '/index.html' || url.pathname.endsWith('/index.html') })
      .then((cached) => {
        if (cached) {
          // 后台静默更新
          fetch(e.request).then((resp) => {
            if (resp && resp.ok) caches.open(CACHE_NAME).then((c) => c.put(e.request, resp.clone()));
          }).catch(() => {});
          return cached;
        }
        return fetch(e.request).then((resp) => {
          if (resp && resp.ok) {
            const copy = resp.clone();
            caches.open(CACHE_NAME).then((c) => c.put(e.request, copy));
          }
          return resp;
        }).catch(() => {
          // 导航请求离线兜底
          if (e.request.mode === 'navigate') {
            return caches.match('./index.html');
          }
          return Response.error();
        });
      })
  );
});
