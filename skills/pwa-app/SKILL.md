---
name: pwa-app
description: Build an installable Progressive Web App (manifest, service worker, offline support, add-to-home-screen) from HTML/JS or Next.js. Use for "app that works on any phone", offline tools, or when a native app is not required.
---
# Progressive Web App

## Required pieces
1. `manifest.webmanifest`: `name`, `short_name`, `start_url: "/"`, `display: "standalone"`, `background_color`, `theme_color`, `icons` (192 and 512 PNG, plus a maskable one).
2. `<link rel="manifest" href="/manifest.webmanifest">` and `<meta name="theme-color">` in every page.
3. A **service worker** registered from the page (`navigator.serviceWorker.register('/sw.js')`) - HTTPS or `localhost` only.
4. Responsive layout, safe-area padding (`env(safe-area-inset-*)`), no hover-only controls.

## Minimal service worker (cache-first shell, network-first data)
```js
const SHELL = 'shell-v1';
const FILES = ['/', '/index.html', '/style.css', '/app.js', '/manifest.webmanifest'];
self.addEventListener('install', (e) => e.waitUntil(caches.open(SHELL).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== SHELL).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (url.pathname.startsWith('/api/')) {            // network first for data
    e.respondWith(fetch(e.request).catch(() => caches.match(e.request)));
  } else {                                           // cache first for the shell
    e.respondWith(caches.match(e.request).then((hit) => hit || fetch(e.request)));
  }
});
```
Bump `SHELL` every release so users get updates; show an "Update available" toast when a new worker is waiting.

## Data
`localStorage` for tiny settings, IndexedDB (via `idb`) for real data, a sync queue for offline writes (retry when `online` fires).

## Verify
- `browser` open the app; `eval` `navigator.serviceWorker.getRegistrations().then(r=>r.length)` is >= 1.
- Reload while offline (stop the server) - the shell must still load.
- Check manifest icons return 200 and sizes are right.
- Next.js: use a maintained PWA plugin or hand-write `public/sw.js`; make sure the service worker is not cached forever.
