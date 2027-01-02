import { describe, expect, it } from 'vitest';
import {
  buildCacheName,
  getObsoleteCacheNames,
  isSafeCacheableRequest,
  isSafeCacheableResponse,
  isStaticPrecacheAsset,
} from './swPolicy';
import { generateServiceWorkerScript } from './swScript';

const ORIGIN = 'http://localhost:4173';

describe('swPolicy (P-A2)', () => {
  it('allows only same-origin GET static shell assets and root navigation', () => {
    expect(
      isSafeCacheableRequest({
        method: 'GET',
        url: `${ORIGIN}/`,
        selfOrigin: ORIGIN,
        mode: 'navigate',
      })
    ).toBe(true);
    expect(
      isSafeCacheableRequest({
        method: 'GET',
        url: `${ORIGIN}/index.html`,
        selfOrigin: ORIGIN,
        mode: 'navigate',
      })
    ).toBe(true);
    expect(
      isSafeCacheableRequest({
        method: 'GET',
        url: `${ORIGIN}/assets/CaseScreen-abc123.js`,
        selfOrigin: ORIGIN,
      })
    ).toBe(true);
    expect(
      isSafeCacheableRequest({
        method: 'GET',
        url: `${ORIGIN}/assets/detection.worker-xyz789.js`,
        selfOrigin: ORIGIN,
      })
    ).toBe(true);
    expect(
      isSafeCacheableRequest({
        method: 'GET',
        url: `${ORIGIN}/assets/newsreader-latin-500-normal-123.woff2`,
        selfOrigin: ORIGIN,
      })
    ).toBe(true);
    expect(
      isSafeCacheableRequest({
        method: 'GET',
        url: `${ORIGIN}/sample-test-image.png`,
        selfOrigin: ORIGIN,
      })
    ).toBe(true);
  });

  it('strictly excludes sensitive paths, APIs, cross-origin URLs, query strings, non-GET, sw.js, and auth headers', () => {
    const blockedCases = [
      // Sensitive / API routes
      { method: 'GET', url: `${ORIGIN}/telegram/messages` },
      { method: 'GET', url: `${ORIGIN}/telegram/status` },
      { method: 'GET', url: `${ORIGIN}/timestamp` },
      { method: 'GET', url: `${ORIGIN}/verify` },
      { method: 'GET', url: `${ORIGIN}/ai-review` },
      { method: 'GET', url: `${ORIGIN}/api/cases` },
      { method: 'GET', url: `${ORIGIN}/auth/login` },
      { method: 'GET', url: `${ORIGIN}/evidence/rec-1` },
      { method: 'GET', url: `${ORIGIN}/media/photo.png` },
      { method: 'GET', url: `${ORIGIN}/export/pack.json` },
      { method: 'GET', url: `${ORIGIN}/complaint/draft` },
      // Never cache SW script itself
      { method: 'GET', url: `${ORIGIN}/sw.js` },
      // Cross-origin services
      { method: 'GET', url: 'http://127.0.0.1:8002/telegram/messages' },
      { method: 'GET', url: 'http://127.0.0.1:8000/timestamp' },
      { method: 'GET', url: 'https://openrouter.ai/api/v1/chat/completions' },
      { method: 'GET', url: 'https://identitytoolkit.googleapis.com/v1/accounts' },
      // Query strings
      { method: 'GET', url: `${ORIGIN}/assets/index-abc.js?token=secret` },
      { method: 'GET', url: `${ORIGIN}/?code=1234` },
      // Non-GET methods
      { method: 'POST', url: `${ORIGIN}/assets/index-abc.js` },
      { method: 'PUT', url: `${ORIGIN}/index.html` },
      { method: 'DELETE', url: `${ORIGIN}/index.html` },
      // Sensitive / partial headers
      { method: 'GET', url: `${ORIGIN}/assets/index-abc.js`, headerNames: ['Authorization'] },
      { method: 'GET', url: `${ORIGIN}/assets/index-abc.js`, headerNames: ['X-VYRA-Local-Token'] },
      { method: 'GET', url: `${ORIGIN}/assets/index-abc.js`, headerNames: ['Range'] },
      // Non-HTTP schemes
      { method: 'GET', url: 'blob:http://localhost:4173/abc-123' },
      { method: 'GET', url: 'data:image/png;base64,AAAA' },
      // Arbitrary navigated subpath
      { method: 'GET', url: `${ORIGIN}/telegram/callback`, mode: 'navigate' },
    ];

    for (const item of blockedCases) {
      expect(
        isSafeCacheableRequest({ ...item, selfOrigin: ORIGIN }),
        `${item.method} ${item.url}`
      ).toBe(false);
    }
  });

  it('validates response safety and rejects no-store, private, opaque, non-200, and Set-Cookie', () => {
    expect(isSafeCacheableResponse({ status: 200, type: 'basic' })).toBe(true);
    expect(
      isSafeCacheableResponse({
        status: 200,
        type: 'basic',
        cacheControl: 'public, max-age=31536000, immutable',
      })
    ).toBe(true);
    expect(isSafeCacheableResponse({ status: 404, type: 'basic' })).toBe(false);
    expect(isSafeCacheableResponse({ status: 200, type: 'opaque' })).toBe(false);
    expect(
      isSafeCacheableResponse({ status: 200, type: 'basic', cacheControl: 'no-store' })
    ).toBe(false);
    expect(
      isSafeCacheableResponse({ status: 200, type: 'basic', cacheControl: 'private, max-age=0' })
    ).toBe(false);
    expect(
      isSafeCacheableResponse({ status: 200, type: 'basic', hasSetCookie: true })
    ).toBe(false);
  });

  it('versions caches cleanly and removes only obsolete vyra-static-* caches', () => {
    const active = buildCacheName('abc123def456');
    expect(active).toBe('vyra-static-abc123def456');
    expect(
      getObsoleteCacheNames(
        [
          'vyra-static-old1',
          'vyra-static-abc123def456',
          'vyra-static-old2',
          'unrelated-app-cache',
        ],
        active
      )
    ).toEqual(['vyra-static-old1', 'vyra-static-old2']);
    expect(() => buildCacheName('   ')).toThrow();
  });

  it('strips unsafe URLs from generated precache manifest and never auto-calls skipWaiting on install', () => {
    expect(isStaticPrecacheAsset('/telegram/messages')).toBe(false);
    const script = generateServiceWorkerScript({
      version: 'v1test',
      precacheUrls: [
        '/',
        '/index.html',
        '/assets/index-123.js',
        '/telegram/messages',
        '/sw.js',
        '/api/secret',
      ],
    });
    expect(script).toContain('"vyra-static-v1test"');
    expect(script).toContain('"/assets/index-123.js"');
    expect(script).not.toContain('"/telegram/messages"');
    expect(script).not.toContain('"/api/secret"');
    // Message handler gates skipWaiting on explicit user message.
    expect(script).toContain("event.data.type === 'SKIP_WAITING'");
  });
});
