/**
 * Pure, testable caching policy shared between the generated Service Worker
 * (`dist/sw.js`) and unit tests. Zero DOM/Node dependencies.
 *
 * PRIVACY CONTRACT: Only versioned static application shell assets on the
 * same origin may ever enter Cache Storage. API payloads, Telegram relay data,
 * evidence/media blobs, auth endpoints, cross-origin requests, query-string
 * URLs, and private user-generated data are strictly excluded.
 */

export const SW_CACHE_PREFIX = 'vyra-static-';

export const SENSITIVE_PATH_PREFIXES: readonly string[] = Object.freeze([
  '/api/',
  '/telegram/',
  '/timestamp',
  '/verify',
  '/ai-review',
  '/auth/',
  '/__/',
  '/evidence',
  '/media',
  '/uploads/',
  '/blob',
  '/export',
  '/complaint',
]);

const SAFE_STATIC_ASSET_RE =
  /^\/assets\/[A-Za-z0-9._-]+\.(?:js|mjs|css|woff2|woff|png|jpg|jpeg|webp|svg)$/;

const PRECACHE_ROOT_FILES: ReadonlySet<string> = new Set([
  '/',
  '/index.html',
  '/sample-test-image.png',
]);

const SENSITIVE_HEADER_NAMES: readonly string[] = Object.freeze([
  'authorization',
  'x-vyra-local-token',
  'range',
]);

export interface CacheableRequestCheck {
  method: string;
  url: string;
  selfOrigin: string;
  mode?: string;
  headerNames?: readonly string[];
}

export interface CacheableResponseCheck {
  status: number;
  type: string;
  cacheControl?: string | null;
  hasSetCookie?: boolean;
}

export function buildCacheName(version: string): string {
  const safeVersion = version.trim().replace(/[^A-Za-z0-9._-]/g, '');
  if (!safeVersion) {
    throw new Error('Service Worker cache version must be non-empty.');
  }
  return `${SW_CACHE_PREFIX}${safeVersion}`;
}

export function isSensitivePathname(pathname: string): boolean {
  const lower = pathname.toLowerCase();
  return SENSITIVE_PATH_PREFIXES.some(
    (prefix) => lower === prefix || lower.startsWith(prefix)
  );
}

export function isStaticPrecacheAsset(pathname: string): boolean {
  if (pathname === '/sw.js' || isSensitivePathname(pathname)) {
    return false;
  }
  if (PRECACHE_ROOT_FILES.has(pathname)) {
    return true;
  }
  return SAFE_STATIC_ASSET_RE.test(pathname);
}

/**
 * Strict allowlist gate deciding whether a request may be served from or stored
 * in the static Service Worker cache. Rejects any ambiguous or sensitive request.
 */
export function isSafeCacheableRequest(input: CacheableRequestCheck): boolean {
  if (input.method.toUpperCase() !== 'GET') {
    return false;
  }

  if (input.headerNames) {
    for (const name of input.headerNames) {
      if (SENSITIVE_HEADER_NAMES.includes(name.toLowerCase())) {
        return false;
      }
    }
  }

  let parsed: URL;
  try {
    parsed = new URL(input.url);
  } catch {
    return false;
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return false;
  }

  if (parsed.origin !== input.selfOrigin) {
    return false;
  }

  // Never cache URLs containing query parameters (tokens, codes, or dynamic filters).
  if (parsed.search.length > 0) {
    return false;
  }

  if (parsed.pathname === '/sw.js' || isSensitivePathname(parsed.pathname)) {
    return false;
  }

  // Allow root app-shell navigation (served from cached /index.html), never arbitrary subpaths.
  if (input.mode === 'navigate') {
    return parsed.pathname === '/' || parsed.pathname === '/index.html';
  }

  return isStaticPrecacheAsset(parsed.pathname);
}

/**
 * Strictly validates that a network response is safe to store in Cache Storage.
 */
export function isSafeCacheableResponse(input: CacheableResponseCheck): boolean {
  if (input.status !== 200 || input.type !== 'basic') {
    return false;
  }
  if (input.hasSetCookie) {
    return false;
  }
  const cc = (input.cacheControl ?? '').toLowerCase();
  if (cc.includes('no-store') || cc.includes('private')) {
    return false;
  }
  return true;
}

/**
 * Returns ONLY obsolete VYRA static cache names so unrelated caches are never touched.
 */
export function getObsoleteCacheNames(
  existingNames: readonly string[],
  activeCacheName: string
): string[] {
  return existingNames.filter(
    (name) => name.startsWith(SW_CACHE_PREFIX) && name !== activeCacheName
  );
}
