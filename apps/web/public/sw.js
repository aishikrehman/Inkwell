const VERSION = 'ink-v1';
const SHELL = `${VERSION}-shell`;
const ASSETS = `${VERSION}-assets`;
const PAGES = `${VERSION}-pages`;
const WIKICSS = `${VERSION}-wikicss`;
const MAX_PAGES = 150;
const MAX_ASSETS = 400;
const MAX_CSS = 25;
const READER_API = /^\/api\/reader\/(page|diff|history|wiki)$/;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL)
      .then((c) => c.addAll(['/', '/mark.svg', '/theme.js']))
      .catch(() => undefined),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => !k.startsWith(`${VERSION}-`)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

async function trim(name, max) {
  const cache = await caches.open(name);
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - max; i++) await cache.delete(keys[i]);
}

async function shellFirst(request) {
  try {
    const res = await fetch(request);
    if (res.ok && !res.redirected && (res.headers.get('content-type') || '').includes('text/html')) {
      const copy = res.clone();
      caches.open(SHELL).then((c) => c.put('/', copy));
    }
    return res;
  } catch {
    const cached = await caches.match('/', { cacheName: SHELL });
    return cached || new Response('<!doctype html><meta charset="utf-8"><title>Offline</title><p>Offline.</p>', { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
  }
}

async function cacheFirst(request, name, max) {
  const cached = await caches.match(request, { cacheName: name });
  if (cached) return cached;
  const res = await fetch(request);
  if (res.ok) {
    const copy = res.clone();
    caches.open(name).then((c) => c.put(request, copy)).then(() => trim(name, max));
  }
  return res;
}

const OFFLINE_JSON = () => new Response(JSON.stringify({ error: 'You are offline and this page is not saved on this device.', code: 'offline' }), {
  status: 503,
  headers: { 'Content-Type': 'application/json' },
});

async function networkFirst(request, name, max, wait) {
  const cache = await caches.open(name);
  const live = fetch(request);
  live.catch(() => undefined);
  try {
    const res = await Promise.race([
      live,
      new Promise((_, reject) => setTimeout(() => reject(new Error('slow')), wait)),
    ]);
    if (res.ok) cache.put(request, res.clone()).then(() => trim(name, max));
    if (res.ok || res.status === 404) return res;
    return (await cache.match(request)) || res;
  } catch {
    return (await cache.match(request)) || live.catch(() => OFFLINE_JSON());
  }
}

async function staleWhileRevalidate(event, name, max, opaque) {
  const { request } = event;
  const cache = await caches.open(name);
  const cached = await cache.match(request);
  const network = fetch(request)
    .then((res) => {
      if (res.ok || (opaque && res.type === 'opaque')) cache.put(request, res.clone()).then(() => trim(name, max));
      return res;
    })
    .catch(() => undefined);
  if (cached) {
    event.waitUntil(network);
    return cached;
  }
  return (await network) || OFFLINE_JSON();
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  if ((request.headers.get('accept') || '').includes('text/event-stream')) return;
  const url = new URL(request.url);

  if (url.origin === self.location.origin) {
    const p = url.pathname;
    if (/^\/(auth|login|logout|gadget)(\/|$)/.test(p)) return;
    if (READER_API.test(p)) { event.respondWith(networkFirst(request, PAGES, MAX_PAGES, 8000)); return; }
    if (p.startsWith('/api/')) return;
    if (request.mode === 'navigate') {
      if (url.search.includes('oauth_verifier') || (url.searchParams.has('code') && url.searchParams.has('state'))) return;
      event.respondWith(shellFirst(request));
      return;
    }
    if (p.startsWith('/assets/') || p.startsWith('/fonts/') || p.startsWith('/icons/')) { event.respondWith(cacheFirst(request, ASSETS, MAX_ASSETS)); return; }
    if (p === '/theme.js' || p === '/mark.svg') { event.respondWith(staleWhileRevalidate(event, SHELL, 20, false)); return; }
    return;
  }

  if (url.pathname.endsWith('/load.php') && url.searchParams.get('only') === 'styles') {
    event.respondWith(staleWhileRevalidate(event, WIKICSS, MAX_CSS, true));
  }
});

self.addEventListener('message', (event) => {
  if (event.data === 'skipWaiting') self.skipWaiting();
});
