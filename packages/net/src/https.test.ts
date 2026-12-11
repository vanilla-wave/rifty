import { afterEach, describe, expect, it, vi } from 'vitest';
import https from './https.ts';

const decoder = new TextDecoder();

/** The request's `'error'` (Node: a connect error arrives there, ADR-0600). */
function errorOf(req: { on(event: 'error', cb: (e: unknown) => void): unknown }): Promise<Error> {
  return new Promise((resolve) => req.on('error', (e) => resolve(e as Error)));
}

async function waitFor(predicate: () => boolean): Promise<void> {
  const deadline = Date.now() + 1000;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('timed out waiting for condition');
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('node:https client request/get over the page fetch (ADR-0181)', () => {
  it('https.get(url, cb) routes over fetch and yields a Node-shaped IncomingMessage', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(
        new Response('hello-tls', { status: 200, headers: { 'content-type': 'text/plain' } }),
      );

    const result = await new Promise<{
      statusCode: number;
      statusMessage: string;
      headers: Record<string, string | string[]>;
      body: string;
      isReadable: boolean;
    }>((resolve, reject) => {
      const req = https.get('https://api.example.com/resource', (res) => {
        const chunks: string[] = [];
        res.on('data', (chunk) => chunks.push(decoder.decode(chunk as Uint8Array)));
        res.on('end', () =>
          resolve({
            statusCode: res.statusCode,
            statusMessage: res.statusMessage,
            headers: res.headers,
            body: chunks.join(''),
            isReadable: typeof (res as { pipe?: unknown }).pipe === 'function',
          }),
        );
        res.on('error', reject);
      });
      req.on('error', reject);
    });

    expect(result.statusCode).toBe(200);
    expect(result.headers['content-type']).toBe('text/plain');
    expect(result.body).toBe('hello-tls');
    expect(result.isReadable).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(new URL(String(fetchSpy.mock.calls[0]![0])).protocol).toBe('https:');
  });

  it('https.request(options, cb) forces https: egress and fires response === callback arg', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('ok', { status: 200 }));

    const { cbRes, evRes, statusCode } = await new Promise<{
      cbRes: unknown;
      evRes: unknown;
      statusCode: number;
    }>((resolve, reject) => {
      let cbRes: unknown;
      let evRes: unknown;
      const req = https.request(
        { hostname: 'api.example.com', path: '/x', method: 'GET' },
        (res) => {
          cbRes = res;
          res.on('data', () => {});
          res.on('end', () => resolve({ cbRes, evRes, statusCode: res.statusCode }));
          res.on('error', reject);
        },
      );
      req.on('response', (res: unknown) => {
        evRes = res;
      });
      req.on('error', reject);
      req.end();
    });

    expect(cbRes).toBe(evRes);
    expect(statusCode).toBe(200);
    const calledUrl = new URL(String(fetchSpy.mock.calls[0]![0]));
    expect(calledUrl.protocol).toBe('https:');
    expect(calledUrl.hostname).toBe('api.example.com');
  });

  it('supports request(url, options, cb) 3-arg merge, forwarding method + headers over https fetch', async () => {
    let seenInit: RequestInit | undefined;
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      seenInit = init;
      return new Response('ok', { status: 200 });
    });

    await new Promise<void>((resolve, reject) => {
      const req = https.request(
        'https://api.example.com/data',
        { method: 'POST', headers: { 'x-probe': 'yes' } },
        (res) => {
          res.on('data', () => {});
          res.on('end', () => resolve());
          res.on('error', reject);
        },
      );
      req.on('error', reject);
      req.end();
    });

    expect(seenInit?.method).toBe('POST');
    expect(new Headers(seenInit?.headers).get('x-probe')).toBe('yes');
    expect(new URL(String(fetchSpy.mock.calls[0]![0])).protocol).toBe('https:');
  });

  it('streams a POST body over https fetch and signals backpressure with drain', async () => {
    const drains: string[] = [];
    let received = '';
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      const body = (init as RequestInit | undefined)?.body;
      if (body instanceof ReadableStream) {
        const reader = body.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) received += decoder.decode(value);
        }
      }
      return new Response('server-ok', { status: 200 });
    });

    const statusCode = await new Promise<number>((resolve, reject) => {
      const req = https.request(
        { hostname: 'api.example.com', path: '/upload', method: 'POST' },
        (res) => {
          res.on('data', () => {});
          res.on('end', () => resolve(res.statusCode));
          res.on('error', reject);
        },
      );
      req.on('error', reject);
      req.on('drain', () => drains.push('drain'));
      // Node's 64 KiB high-water mark (parity: client-write-backpressure).
      expect(req.write('a')).toBe(true);
      expect(req.write('b'.repeat(64 * 1024))).toBe(false);
      void waitFor(() => drains.length >= 1)
        .then(() => req.end())
        .catch(reject);
    });

    expect(statusCode).toBe(200);
    expect(received).toBe(`a${'b'.repeat(64 * 1024)}`);
    expect(drains).toEqual(['drain']);
  });

  it('delivers a 204 null-body response without emitting invalid data', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 204 }));

    const { statusCode, dataChunks } = await new Promise<{
      statusCode: number;
      dataChunks: number;
    }>((resolve, reject) => {
      let dataChunks = 0;
      const req = https.get('https://api.example.com/empty', (res) => {
        res.on('data', () => {
          dataChunks += 1;
        });
        res.on('end', () => resolve({ statusCode: res.statusCode, dataChunks }));
        res.on('error', reject);
      });
      req.on('error', reject);
    });

    expect(statusCode).toBe(204);
    expect(dataChunks).toBe(0);
  });

  it('throws ERR_INVALID_PROTOCOL for an http: string URL instead of silently upgrading it', () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    expect(() => https.get('http://example.com/x')).toThrow(
      expect.objectContaining({ code: 'ERR_INVALID_PROTOCOL' }),
    );
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('https.request(URL, cb) preserves the URL host/port/path while forcing https dispatch', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('ok'));

    await new Promise<void>((resolve, reject) => {
      const req = https.request(new URL('https://api.example.com:9443/path?q=1'), (res) => {
        res.on('data', () => {});
        res.on('end', () => resolve());
        res.on('error', reject);
      });
      req.on('error', reject);
      req.end();
    });

    const calledUrl = new URL(String(fetchSpy.mock.calls[0]![0]));
    expect(calledUrl.protocol).toBe('https:');
    expect(calledUrl.hostname).toBe('api.example.com');
    expect(calledUrl.port).toBe('9443');
    expect(calledUrl.pathname).toBe('/path');
    expect(calledUrl.search).toBe('?q=1');
  });
});

describe('node:https TLS/socket controls throw, never silently honored (ADR-0181 D3)', () => {
  // Node: these reach `tls.connect` through `https.globalAgent` (`createConnection`); rifty
  // refuses them there, as the request's error (was a synchronous throw before ADR-0600).
  it('rejectUnauthorized:false is the request error naming the refused option', async () => {
    const err = await errorOf(
      https.request({ hostname: 'api.example.com', rejectUnauthorized: false }),
    );
    expect(err.name).toBe('NotImplementedError');
    expect(err.message).toContain('node:https.rejectUnauthorized');
  });

  // `passphrase` alone: Node reads it only with `key`/`pfx` (no effect; boundary matrix).
  it.each(['cert', 'key', 'ca', 'pfx', 'ciphers', 'secureProtocol', 'servername'])(
    'TLS option %s is the request error naming it',
    async (option) => {
      const err = await errorOf(
        https.request({ hostname: 'api.example.com', [option]: 'value' } as Record<
          string,
          unknown
        >),
      );
      expect(err.message).toMatch(new RegExp(`node:https\\.${option}`));
    },
  );

  it('an agent object without addRequest is ERR_INVALID_ARG_TYPE (Node)', () => {
    expect(() =>
      https.request({ hostname: 'api.example.com', agent: { maxSockets: 1 } } as Record<
        string,
        unknown
      >),
    ).toThrow(expect.objectContaining({ code: 'ERR_INVALID_ARG_TYPE' }));
  });

  it("an https.Agent's TLS option is refused where it connects (parity http/agent-matrix)", async () => {
    const agent = new https.Agent({ ca: 'x' });
    const req = https.request({ hostname: 'api.example.com', agent });
    const error = new Promise<Error>((resolve) => req.on('error', (e) => resolve(e as Error)));
    req.end();
    expect((await error).message).toMatch(/node:https\.Agent\.ca/);
  });

  it('does NOT throw for rejectUnauthorized:true — the browser already validates TLS', () => {
    // The TLS guard runs synchronously at creation, so no dispatch is needed to
    // prove the option is honoured (it matches the browser) rather than refused.
    expect(() =>
      https.request({ hostname: 'api.example.com', rejectUnauthorized: true }),
    ).not.toThrow();
  });

  it('does NOT throw when agent is the globalAgent, a new https.Agent or false', () => {
    const req = https.request({
      hostname: 'api.example.com',
      agent: new https.Agent({ keepAlive: true }),
    });
    req.on('error', () => {});
    req.destroy();
    expect(() =>
      https.request({ hostname: 'api.example.com', agent: https.globalAgent } as Record<
        string,
        unknown
      >),
    ).not.toThrow();
    expect(() =>
      https.request({ hostname: 'api.example.com', agent: false } as Record<string, unknown>),
    ).not.toThrow();
  });
});

describe('node:https server stays a loud throw (ADR-0010 ceiling)', () => {
  it('createServer throws NotImplementedError naming createServer + TLS termination', () => {
    let caught: Error | undefined;
    try {
      https.createServer();
    } catch (err) {
      caught = err as Error;
    }
    expect(caught?.name).toBe('NotImplementedError');
    expect(caught?.message).toContain('node:https.createServer');
    expect(caught?.message).toContain('TLS termination');
  });
});

describe('node:https.globalAgent is an https.Agent (Node `https.js:634`)', () => {
  it("is an Agent with Node's default options", () => {
    expect(https.globalAgent).toBeInstanceOf(https.Agent);
    expect(https.globalAgent.keepAlive).toBe(true);
    expect(typeof https.globalAgent).toBe('object');
    expect(https.globalAgent).toBeTruthy();
    expect(() => https.globalAgent.maxSockets).not.toThrow();
    expect(https.globalAgent.maxSockets).toBe(Number.POSITIVE_INFINITY);
    expect(https.globalAgent.protocol).toBe('https:');
  });
});

describe('loopback https has no in-browser TLS server (pairs with ADR-0180 D4)', () => {
  const LOOPBACK = /node:https\.loopback/;

  it('is the request error naming the loopback gap instead of leaking to the real loopback', async () => {
    expect((await errorOf(https.get('https://localhost:8443/x'))).message).toMatch(LOOPBACK);
    expect(
      (await errorOf(https.request({ hostname: '127.0.0.1', port: 8443, path: '/' }))).message,
    ).toMatch(LOOPBACK);
  });

  it.each(['2130706433', '0177.0.0.1', '127.1'])(
    'refuses a non-canonical IPv4 loopback encoding (%s → 127.0.0.1)',
    async (hostname) => {
      const req = https.request({ hostname, port: 8443, path: '/' });
      req.end();
      expect((await errorOf(req)).message).toMatch(LOOPBACK);
    },
  );

  it('refuses an unbracketed IPv6 loopback host option', async () => {
    const req = https.request({ host: '::1', port: 8443, path: '/' } as Record<string, unknown>);
    req.end();
    expect((await errorOf(req)).message).toMatch(LOOPBACK);
  });

  it('refuses IPv4-mapped IPv6 loopback hosts after WHATWG canonicalization', async () => {
    const req = https.request({ hostname: '::ffff:127.0.0.1', port: 8443, path: '/' });
    req.end();
    expect((await errorOf(req)).message).toMatch(LOOPBACK);
    expect((await errorOf(https.get('https://[::ffff:7f00:1]:8443/x'))).message).toMatch(LOOPBACK);
  });

  it('does NOT refuse an external hostname when a host override is loopback (dispatch precedence)', () => {
    // `buildRequestUrl` gives `hostname` precedence over `host`, so this request
    // dispatches to api.example.com — the loopback guard must agree, not refuse.
    expect(() =>
      https.request('https://api.example.com/x', { host: 'localhost' } as Record<string, unknown>),
    ).not.toThrow();
  });

  it('does not call fetch for a loopback https target', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('leak'));
    await errorOf(https.get('https://localhost:8443/x'));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('node:https module surface', () => {
  it('imports with the expected client + ceiling surface', () => {
    expect(https).toBeDefined();
    expect(typeof https.request).toBe('function');
    expect(typeof https.get).toBe('function');
    expect(typeof https.createServer).toBe('function');
    expect(typeof https.Agent).toBe('function');
  });
});
