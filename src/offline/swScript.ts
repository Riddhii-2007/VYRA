import {
  SW_CACHE_PREFIX,
  SENSITIVE_PATH_PREFIXES,
  buildCacheName,
  isStaticPrecacheAsset,
} from './swPolicy.ts';

export interface ServiceWorkerBuildConfig {
  version: string;
  precacheUrls: readonly string[];
  coreUrls?: readonly string[];
}

/**
 * Generates a self-contained classic Service Worker script (`dist/sw.js`).
 * Zero external imports so it loads and operates reliably offline.
 */
export function generateServiceWorkerScript(
  config: ServiceWorkerBuildConfig
): string {
  const cacheName = buildCacheName(config.version);
  const safePrecache = Array.from(
    new Set(config.precacheUrls.filter((u) => isStaticPrecacheAsset(u)))
  ).sort();
  const safeCore = Array.from(
    new Set(
      (config.coreUrls ?? ['/', '/index.html']).filter((u) =>
        isStaticPrecacheAsset(u)
      )
    )
  ).sort();

  const serializedCacheName = JSON.stringify(cacheName);
  const serializedPrefix = JSON.stringify(SW_CACHE_PREFIX);
  const serializedPrecache = JSON.stringify(safePrecache, null, 2);
  const serializedCore = JSON.stringify(safeCore, null, 2);
  const serializedSensitivePrefixes = JSON.stringify(SENSITIVE_PATH_PREFIXES);

  return `/* VYRA offline static shell Service Worker (generated at build time). */
'use strict';

const CACHE_NAME = ${serializedCacheName};
const CACHE_PREFIX = ${serializedPrefix};
const CORE_URLS = ${serializedCore};
const PRECACHE_URLS = ${serializedPrecache};
const SENSITIVE_PATH_PREFIXES = ${serializedSensitivePrefixes};
const SAFE_STATIC_ASSET_RE = /^\\/assets\\/[A-Za-z0-9._-]+\\.(?:js|mjs|css|woff2|woff|png|jpg|jpeg|webp|svg)$/;
const PRECACHE_ROOT_FILES = new Set(['/', '/index.html', '/sample-test-image.png']);
const SENSITIVE_HEADERS = ['authorization', 'x-vyra-local-token', 'range'];

const OFFLINE_SHELL_HTML = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>VYRA</title><style>body{margin:0;padding:24px;font-family:system-ui,sans-serif;background:#020A0A;color:#F0FFFF;line-height:1.5}main{max-width:480px;margin:10vh auto;padding:20px;border:1px solid #1C3A3A;background:#071717}h1{font-size:22px;margin:0 0 8px}p{color:#9CC4C4;margin:0 0 12px}button{background:#00FFFF;color:#020A0A;border:0;padding:8px 14px;font-weight:700;cursor:pointer}</style></head><body><main><h1>VYRA is offline</h1><p>This app shell has not been cached on this device yet. Reconnect to load VYRA once; after that, on-device features remain available offline.</p><button type="button" onclick="location.reload()">Try again</button></main></body></html>';

function isSensitivePathname(pathname) {
  const lower = pathname.toLowerCase();
  return SENSITIVE_PATH_PREFIXES.some(
    (prefix) => lower === prefix || lower.startsWith(prefix)
  );
}

function isStaticAsset(pathname) {
  if (pathname === '/sw.js' || isSensitivePathname(pathname)) {
    return false;
  }
  return PRECACHE_ROOT_FILES.has(pathname) || SAFE_STATIC_ASSET_RE.test(pathname);
}

function isSafeRequest(request) {
  if (request.method !== 'GET') {
    return false;
  }
  for (let i = 0; i < SENSITIVE_HEADERS.length; i++) {
    if (request.headers.has(SENSITIVE_HEADERS[i])) {
      return false;
    }
  }
  let parsed;
  try {
    parsed = new URL(request.url);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return false;
  }
  if (parsed.origin !== self.location.origin) {
    return false;
  }
  if (parsed.search.length > 0) {
    return false;
  }
  if (parsed.pathname === '/sw.js' || isSensitivePathname(parsed.pathname)) {
    return false;
  }
  if (request.mode === 'navigate') {
    return parsed.pathname === '/' || parsed.pathname === '/index.html';
  }
  return isStaticAsset(parsed.pathname);
}

function isSafeResponse(response) {
  if (!response || response.status !== 200 || response.type !== 'basic') {
    return false;
  }
  if (response.headers.has('set-cookie')) {
    return false;
  }
  const cc = (response.headers.get('cache-control') || '').toLowerCase();
  if (cc.includes('no-store') || cc.includes('private')) {
    return false;
  }
  return true;
}

async function precacheOne(cache, url) {
  const response = await fetch(url, { cache: 'reload', credentials: 'same-origin' });
  if (!isSafeResponse(response)) {
    throw new Error('Unsafe or non-200 precache response');
  }
  await cache.put(url, response.clone());
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      const coreSet = new Set(CORE_URLS);

      // Core shell must succeed or installation aborts so a broken cache never activates.
      for (const url of CORE_URLS) {
        await precacheOne(cache, url);
      }

      // Cache remaining static hashed chunks/fonts; if any fail, abort only if fatal
      // so partial installs never silently advertise offline readiness for broken chunks.
      for (const url of PRECACHE_URLS) {
        if (coreSet.has(url)) {
          continue;
        }
        await precacheOne(cache, url);
      }
    })()
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      );
      await self.clients.claim();
    })()
  );
});

self.addEventListener('message', (event) => {
  // Only activate a waiting update after the user explicitly chooses to reload.
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (!isSafeRequest(request)) {
    return;
  }

  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          const networkResponse = await fetch(request);
          if (isSafeResponse(networkResponse)) {
            const cache = await caches.open(CACHE_NAME);
            cache.put('/index.html', networkResponse.clone()).catch(() => {});
          }
          return networkResponse;
        } catch {
          const cache = await caches.open(CACHE_NAME);
          const cached =
            (await cache.match('/index.html')) || (await cache.match('/'));
          if (cached) {
            return cached;
          }
          return new Response(OFFLINE_SHELL_HTML, {
            status: 503,
            headers: { 'Content-Type': 'text/html; charset=utf-8' },
          });
        }
      })()
    );
    return;
  }

  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      const cached = await cache.match(request);
      if (cached) {
        return cached;
      }
      try {
        const networkResponse = await fetch(request);
        if (isSafeResponse(networkResponse)) {
          cache.put(request, networkResponse.clone()).catch(() => {});
        }
        return networkResponse;
      } catch {
        // Never substitute index.html for a missing JS/CSS chunk.
        return new Response('Offline: resource not cached.', {
          status: 503,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        });
      }
    })()
  );
});
`;
}
