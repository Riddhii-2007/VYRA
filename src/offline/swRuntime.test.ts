import { describe, expect, it, vi } from 'vitest';
import { generateServiceWorkerScript } from './swScript';

type SwListener = (event: unknown) => void;

function createSwSandbox(opts: {
  initialCaches?: Record<string, Record<string, Response>>;
  fetchImpl: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  origin?: string;
}) {
  const origin = opts.origin ?? 'http://localhost:4173';
  const listeners = new Map<string, SwListener[]>();
  const store = new Map<string, Map<string, Response>>();
  for (const [name, entries] of Object.entries(opts.initialCaches ?? {})) {
    const m = new Map<string, Response>();
    for (const [k, v] of Object.entries(entries)) {
      m.set(k, v);
    }
    store.set(name, m);
  }

  let skipWaitingCalls = 0;
  let claimCalls = 0;

  const cachesApi = {
    async open(name: string) {
      let bucket = store.get(name);
      if (!bucket) {
        bucket = new Map();
        store.set(name, bucket);
      }
      return {
        async put(req: string | Request, res: Response) {
          const key = typeof req === 'string' ? new URL(req, origin).href : req.url;
          bucket!.set(key, res);
        },
        async match(req: string | Request) {
          const key = typeof req === 'string' ? new URL(req, origin).href : req.url;
          return bucket!.get(key);
        },
      };
    },
    async keys() {
      return Array.from(store.keys());
    },
    async delete(name: string) {
      return store.delete(name);
    },
  };

  const selfMock = {
    location: { origin },
    clients: {
      claim: async () => {
        claimCalls += 1;
      },
    },
    skipWaiting: () => {
      skipWaitingCalls += 1;
    },
    addEventListener(type: string, fn: SwListener) {
      const list = listeners.get(type) ?? [];
      list.push(fn);
      listeners.set(type, list);
    },
  };

  const script = generateServiceWorkerScript({
    version: 'testver01',
    precacheUrls: ['/', '/index.html', '/assets/app-123.js', '/assets/lazy-456.js'],
    coreUrls: ['/', '/index.html'],
  });

  // Compile generated SW script in an isolated function scope (no eval of user data).
  const runner = new Function('self', 'caches', 'fetch', 'URL', 'Response', script);
  runner(selfMock, cachesApi, opts.fetchImpl, URL, Response);

  const dispatch = (type: string, event: unknown) => {
    for (const fn of listeners.get(type) ?? []) {
      fn(event);
    }
  };

  return {
    store,
    dispatch,
    getSkipWaitingCalls: () => skipWaitingCalls,
    getClaimCalls: () => claimCalls,
  };
}

function makeBasicResponse(body: string, contentType: string): Response {
  const res = new Response(body, {
    status: 200,
    headers: { 'Content-Type': contentType },
  });
  Object.defineProperty(res, 'type', { value: 'basic' });
  return res;
}

describe('Generated Service Worker lifecycle and offline behaviour (P-A2)', () => {
  it('precaches shell + hashed chunks, cleans obsolete caches only, serves offline navigation, and gates skipWaiting', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/') || url.endsWith('/index.html')) {
        return makeBasicResponse('<html>VYRA shell</html>', 'text/html');
      }
      return makeBasicResponse('console.log("ok")', 'application/javascript');
    });

    const sw = createSwSandbox({
      initialCaches: {
        'vyra-static-old': {},
        'other-origin-cache': {},
      },
      fetchImpl: fetchMock,
    });

    // Install
    let installPromise: Promise<unknown> | undefined;
    sw.dispatch('install', {
      waitUntil: (p: Promise<unknown>) => {
        installPromise = p;
      },
    });
    await installPromise;
    expect(sw.store.has('vyra-static-testver01')).toBe(true);
    expect(sw.getSkipWaitingCalls()).toBe(0);

    // Explicit SKIP_WAITING message triggers activation
    sw.dispatch('message', { data: { type: 'SKIP_WAITING' } });
    expect(sw.getSkipWaitingCalls()).toBe(1);

    // Activate removes only obsolete vyra-static-* caches
    let activatePromise: Promise<unknown> | undefined;
    sw.dispatch('activate', {
      waitUntil: (p: Promise<unknown>) => {
        activatePromise = p;
      },
    });
    await activatePromise;
    expect(sw.store.has('vyra-static-old')).toBe(false);
    expect(sw.store.has('vyra-static-testver01')).toBe(true);
    expect(sw.store.has('other-origin-cache')).toBe(true);
    expect(sw.getClaimCalls()).toBe(1);

    // Simulate going offline: cached JS chunk hits cache without calling fetch
    fetchMock.mockClear();
    fetchMock.mockRejectedValue(new TypeError('Offline'));
    let assetRes: Promise<Response> | undefined;
    sw.dispatch('fetch', {
      request: new Request('http://localhost:4173/assets/app-123.js', {
        method: 'GET',
      }),
      respondWith: (p: Promise<Response>) => {
        assetRes = p;
      },
    });
    expect(await (await assetRes!).text()).toBe('console.log("ok")');
    expect(fetchMock).not.toHaveBeenCalled();

    // Missing uncached chunk returns 503 plain-text (NEVER index.html)
    let missingRes: Promise<Response> | undefined;
    sw.dispatch('fetch', {
      request: new Request('http://localhost:4173/assets/uncached-999.js', {
        method: 'GET',
      }),
      respondWith: (p: Promise<Response>) => {
        missingRes = p;
      },
    });
    const missing = await missingRes!;
    expect(missing.status).toBe(503);
    expect(missing.headers.get('Content-Type')).toContain('text/plain');

    // Offline root navigation falls back to cached index.html
    let navRes: Promise<Response> | undefined;
    const navReq = new Request('http://localhost:4173/', { method: 'GET' });
    Object.defineProperty(navReq, 'mode', { value: 'navigate' });
    sw.dispatch('fetch', {
      request: navReq,
      respondWith: (p: Promise<Response>) => {
        navRes = p;
      },
    });
    expect(await (await navRes!).text()).toBe('<html>VYRA shell</html>');

    // Sensitive requests are completely ignored (never respondWith)
    const sensitiveRequests = [
      new Request('http://localhost:4173/telegram/messages', { method: 'GET' }),
      new Request('http://127.0.0.1:8002/telegram/messages', { method: 'GET' }),
      new Request('http://localhost:4173/assets/app-123.js', {
        method: 'GET',
        headers: { Authorization: 'Bearer secret' },
      }),
      new Request('http://localhost:4173/assets/app-123.js?token=abc', {
        method: 'GET',
      }),
      new Request('http://localhost:4173/index.html', { method: 'POST' }),
    ];
    for (const req of sensitiveRequests) {
      let intercepted = false;
      sw.dispatch('fetch', {
        request: req,
        respondWith: () => {
          intercepted = true;
        },
      });
      expect(intercepted, `${req.method} ${req.url}`).toBe(false);
    }
  });

  it('aborts installation cleanly when core shell precache fails and returns 503 HTML offline fallback when uncached', async () => {
    const sw = createSwSandbox({
      fetchImpl: async () => {
        throw new TypeError('Network failed');
      },
    });

    let installPromise: Promise<unknown> | undefined;
    sw.dispatch('install', {
      waitUntil: (p: Promise<unknown>) => {
        installPromise = p;
      },
    });
    await expect(installPromise).rejects.toThrow('Network failed');

    let navRes: Promise<Response> | undefined;
    const navReq = new Request('http://localhost:4173/', { method: 'GET' });
    Object.defineProperty(navReq, 'mode', { value: 'navigate' });
    sw.dispatch('fetch', {
      request: navReq,
      respondWith: (p: Promise<Response>) => {
        navRes = p;
      },
    });
    const fallback = await navRes!;
    expect(fallback.status).toBe(503);
    expect(await fallback.text()).toContain('VYRA is offline');
  });
});
