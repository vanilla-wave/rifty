import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { STATUS_CODES as HTTP_STATUS_CODES } from '../http.ts';
import { globalAgent as httpsGlobalAgent } from '../https.ts';
import { STATUS_CODES as ROOT_STATUS_CODES } from '../index.ts';
import { listPorts, unregisterPort } from '../registry.ts';
import { get, request, transportDecodedHeaders } from './client.ts';
import { createServer } from './server.ts';
import { STATUS_CODES } from './status-codes.ts';

const decoder = new TextDecoder();

function readClientResponse(opts: Parameters<typeof request>[0]): Promise<{
  statusCode: number;
  body: string;
}> {
  const req = request(opts);
  return new Promise((resolve, reject) => {
    req.on('response', (res: unknown) => {
      const chunks: string[] = [];
      const msg = res as {
        statusCode: number;
        on(event: 'data', cb: (chunk: Uint8Array) => void): void;
        on(event: 'end', cb: () => void): void;
        on(event: 'error', cb: (err: Error) => void): void;
      };
      msg.on('data', (chunk) => chunks.push(decoder.decode(chunk)));
      msg.on('end', () => resolve({ statusCode: msg.statusCode, body: chunks.join('') }));
      msg.on('error', reject);
    });
    req.on('error', reject);
    req.end();
  });
}

function listenOn(server: ReturnType<typeof createServer>, port: number): Promise<void> {
  return new Promise((resolve) => server.listen(port, () => resolve()));
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  for (const port of listPorts()) unregisterPort(port);
});

describe('http.request — local registered port loopback', () => {
  it('routes localhost URL requests through the in-process port registry', async () => {
    const port = 4301;
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('fetch must not handle loopback'));
    await listenOn(
      createServer((req, res) => {
        res.writeHead(200, { 'content-type': 'text/plain' });
        res.end(`local ${req.url}`);
      }),
      port,
    );

    const response = await readClientResponse(`http://localhost:${port}/health?ready=1`);

    expect(response).toEqual({ statusCode: 200, body: 'local /health?ready=1' });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('delivers response body chunks as Buffers so the canonical `b += chunk` idiom yields utf8 (Node parity)', async () => {
    const port = 4320;
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('loopback must not hit fetch'));
    await listenOn(
      createServer((_req, res) => {
        res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
        res.end('héllo wörld'); // multi-byte utf8 — a Uint8Array would stringify to CSV bytes
      }),
      port,
    );

    const body = await new Promise<string>((resolve, reject) => {
      const req = get(`http://localhost:${port}/`, (res) => {
        let b = '';
        // The canonical Node http-client idiom: concatenate chunks with `+=`, no
        // explicit decode. It yields utf8 only because chunks are Buffers (whose
        // toString is utf8) — a raw Uint8Array stringifies to CSV byte values.
        res.on('data', (chunk) => {
          b += String(chunk);
        });
        res.on('end', () => resolve(b));
        res.on('error', reject);
      });
      req.on('error', reject);
    });

    expect(body).toBe('héllo wörld');
  });

  it('routes loopback option requests for 127.0.0.1 and 0.0.0.0', async () => {
    const port = 4302;
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('fetch must not handle loopback'));
    await listenOn(
      createServer((req, res) => {
        res.end(`hit ${req.url}`);
      }),
      port,
    );

    await expect(
      readClientResponse({ hostname: '127.0.0.1', port, path: '/ipv4' }),
    ).resolves.toEqual({ statusCode: 200, body: 'hit /ipv4' });
    await expect(
      readClientResponse({ hostname: '0.0.0.0', port, path: '/wildcard' }),
    ).resolves.toEqual({ statusCode: 200, body: 'hit /wildcard' });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('routes IPv6 loopback option requests through the in-process port registry', async () => {
    const port = 4307;
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('fetch must not handle loopback'));
    await listenOn(
      createServer((req, res) => {
        res.end(`ipv6 ${req.url}`);
      }),
      port,
    );

    const response = await readClientResponse({ hostname: '::1', port, path: '/ipv6' });

    expect(response).toEqual({ statusCode: 200, body: 'ipv6 /ipv6' });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('routes IPv4-mapped IPv6 loopback through the registry instead of fetch egress', async () => {
    const port = 4309;
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('fetch must not handle loopback'));
    await listenOn(
      createServer((req, res) => {
        res.end(`mapped ${req.url}`);
      }),
      port,
    );

    const response = await readClientResponse({
      hostname: '::ffff:127.0.0.1',
      port,
      path: '/mapped',
    });

    expect(response).toEqual({ statusCode: 200, body: 'mapped /mapped' });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('keeps external hosts on fetch even when the port is registered', async () => {
    const port = 4303;
    await listenOn(
      createServer((_req, res) => {
        res.end('local');
      }),
      port,
    );
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('external'));

    const response = await readClientResponse(`http://example.com:${port}/health`);

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(response).toEqual({ statusCode: 200, body: 'external' });
  });

  it('keeps option-object host aliases on fetch when the host is external', async () => {
    const port = 4306;
    await listenOn(
      createServer((_req, res) => {
        res.end('local');
      }),
      port,
    );
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('external host'));

    const response = await readClientResponse({
      host: 'example.com',
      port,
      path: '/health',
    });

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(response).toEqual({ statusCode: 200, body: 'external host' });
  });

  it('fails unregistered loopback ports with Node-shaped ECONNREFUSED (no host egress)', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('no listener'));

    const err = await readClientResponse('http://localhost:4399/health').then(
      () => null,
      (e: Error & { code?: string; errno?: number; syscall?: string; port?: number }) => e,
    );

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(err).toMatchObject({
      code: 'ECONNREFUSED',
      errno: -111,
      syscall: 'connect',
      address: '127.0.0.1',
      port: 4399,
    });
    expect(err?.message).toBe('connect ECONNREFUSED 127.0.0.1:4399');
  });

  it('routes the whole 127.0.0.0/8 block through the registry', async () => {
    const port = 4308;
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('fetch must not handle loopback'));
    await listenOn(
      createServer((req, res) => {
        res.end(`block ${req.url}`);
      }),
      port,
    );

    const response = await readClientResponse({ hostname: '127.1.2.3', port, path: '/block' });

    expect(response).toEqual({ statusCode: 200, body: 'block /block' });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('an https: protocol on node:http is ERR_INVALID_PROTOCOL, as in Node (`_http_client.js:246`)', () => {
    // Was: routed to fetch (no-agent path). Node: http.globalAgent speaks http: only.
    expect(() => request({ protocol: 'https:', hostname: 'localhost', port: 4305 })).toThrow(
      expect.objectContaining({ code: 'ERR_INVALID_PROTOCOL' }),
    );
  });

  it('a path with unescaped characters is ERR_UNESCAPED_CHARACTERS before the protocol check (`_http_client.js:232`)', () => {
    // node v24.16.0: `http.request({ host, port, path: '/a b', protocol: 'https:' })` →
    // TypeError ERR_UNESCAPED_CHARACTERS 'Request path contains unescaped characters'.
    for (const path of ['/a b', '/a\u0100']) {
      expect(() =>
        request({ protocol: 'https:', hostname: 'localhost', port: 4305, path }),
      ).toThrow(
        expect.objectContaining({
          name: 'TypeError',
          code: 'ERR_UNESCAPED_CHARACTERS',
          message: 'Request path contains unescaped characters',
        }),
      );
    }
  });
});

describe('http.get — request sugar', () => {
  it('ends the request immediately and routes registered loopback ports', async () => {
    const port = 4304;
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('fetch must not handle loopback'));
    await listenOn(
      createServer((req, res) => {
        res.end(`get ${req.url}`);
      }),
      port,
    );

    const response = await new Promise<{ statusCode: number; body: string }>((resolve, reject) => {
      const req = get(`http://localhost:${port}/via-get`, (res) => {
        const chunks: string[] = [];
        res.on('data', (chunk) => chunks.push(decoder.decode(chunk as Uint8Array)));
        res.on('end', () => resolve({ statusCode: res.statusCode, body: chunks.join('') }));
        res.on('error', reject);
      });
      req.on('error', reject);
    });

    expect(response).toEqual({ statusCode: 200, body: 'get /via-get' });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
});

describe('node:http named exports', () => {
  it('re-exports STATUS_CODES through the compatibility barrels', () => {
    expect(HTTP_STATUS_CODES).toBe(STATUS_CODES);
    expect(ROOT_STATUS_CODES).toBe(STATUS_CODES);
  });
});

describe('http.request — Node ClientRequest call shapes', () => {
  it('supports the 3-arg request(url, options, cb) form with method/header overrides', async () => {
    const port = 4310;
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('fetch must not handle loopback'));
    await listenOn(
      createServer((req, res) => {
        res.end(`${req.method} ${req.url} x=${req.headers['x-probe']}`);
      }),
      port,
    );

    const response = await new Promise<{ statusCode: number; body: string }>((resolve, reject) => {
      const req = request(
        `http://localhost:${port}/three-arg`,
        { method: 'POST', headers: { 'x-probe': 'yes' } },
        (res) => {
          const chunks: string[] = [];
          res.on('data', (chunk) => chunks.push(decoder.decode(chunk as Uint8Array)));
          res.on('end', () => resolve({ statusCode: res.statusCode, body: chunks.join('') }));
          res.on('error', reject);
        },
      );
      req.on('error', reject);
      req.end();
    });

    expect(response).toEqual({ statusCode: 200, body: 'POST /three-arg x=yes' });
  });

  it('treats end(callback) as a finish callback, not a body chunk', async () => {
    const port = 4311;
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('fetch must not handle loopback'));
    const bodies: string[] = [];
    await listenOn(
      createServer((req, res) => {
        const chunks: string[] = [];
        req.on('data', (chunk) => chunks.push(decoder.decode(chunk as Uint8Array)));
        req.on('end', () => {
          bodies.push(chunks.join(''));
          res.end('ok');
        });
      }),
      port,
    );

    let finishCalled = false;
    const response = await new Promise<{ statusCode: number }>((resolve, reject) => {
      const req = request({ hostname: 'localhost', port, method: 'POST', path: '/' }, (res) => {
        res.on('data', () => {});
        res.on('end', () => resolve({ statusCode: res.statusCode }));
      });
      req.on('error', reject);
      req.write('payload');
      req.end(() => {
        finishCalled = true;
      });
    });

    expect(response.statusCode).toBe(200);
    expect(finishCalled).toBe(true);
    expect(bodies).toEqual(['payload']);
  });

  it('write() returns true and a bare repeated end() does not double-dispatch', async () => {
    const port = 4312;
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('fetch must not handle loopback'));
    let hits = 0;
    await listenOn(
      createServer((_req, res) => {
        hits += 1;
        res.end('once');
      }),
      port,
    );

    const statusCode = await new Promise<number>((resolve, reject) => {
      const req = request({ hostname: 'localhost', port, method: 'POST', path: '/' }, (res) => {
        res.on('data', () => {});
        res.on('end', () => resolve(res.statusCode));
      });
      req.on('error', reject);
      expect(req.write('chunk')).toBe(true);
      req.end();
      req.end();
    });
    // Drain microtasks so a buggy double-dispatch would have landed.
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(statusCode).toBe(200);
    expect(hits).toBe(1);
  });

  it('emits ERR_STREAM_WRITE_AFTER_END for write()/end(chunk) after end', async () => {
    const port = 4313;
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('fetch must not handle loopback'));
    await listenOn(
      createServer((_req, res) => {
        res.end('ok');
      }),
      port,
    );

    const errors: Array<Error & { code?: string }> = [];
    await new Promise<void>((resolve) => {
      const req = request({ hostname: 'localhost', port, method: 'POST', path: '/' }, (res) => {
        res.on('data', () => {});
        res.on('end', () => resolve());
      });
      req.on('error', (err) => errors.push(err as Error & { code?: string }));
      req.end();
      expect(req.write('late')).toBe(false);
      req.end('also late');
    });
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(errors.map((e) => e.code)).toEqual([
      'ERR_STREAM_WRITE_AFTER_END',
      'ERR_STREAM_WRITE_AFTER_END',
    ]);
  });

  it('streams local request body writes before end and preserves chunk boundaries', async () => {
    const port = 4314;
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('fetch must not handle loopback'));
    const observed: string[] = [];
    await listenOn(
      createServer((req, res) => {
        req.on('data', (chunk) => observed.push(decoder.decode(chunk as Uint8Array)));
        req.on('end', () => res.end(observed.join('|')));
      }),
      port,
    );

    const response = new Promise<{ statusCode: number; body: string }>((resolve, reject) => {
      const req = request(
        { hostname: 'localhost', port, method: 'POST', path: '/stream' },
        (res) => {
          const chunks: string[] = [];
          res.on('data', (chunk) => chunks.push(decoder.decode(chunk as Uint8Array)));
          res.on('end', () => resolve({ statusCode: res.statusCode, body: chunks.join('') }));
          res.on('error', reject);
        },
      );
      req.on('error', reject);
      expect(req.write('a')).toBe(true);
      void waitFor(() => observed.length === 1)
        .then(() => {
          req.write('b');
          req.end('c');
        })
        .catch(reject);
    });

    expect(await response).toEqual({ statusCode: 200, body: 'a|b|c' });
  });

  it('returns false while the live request body stream is full and emits drain after pull', async () => {
    const port = 4315;
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('fetch must not handle loopback'));
    await listenOn(
      createServer((req, res) => {
        req.on('data', () => {});
        req.on('end', () => res.end('ok'));
      }),
      port,
    );

    const drains: string[] = [];
    await new Promise<void>((resolve, reject) => {
      const req = request(
        { hostname: 'localhost', port, method: 'POST', path: '/drain' },
        (res) => {
          res.on('data', () => {});
          res.on('end', () => resolve());
          res.on('error', reject);
        },
      );
      req.on('error', reject);
      req.on('drain', () => drains.push('drain'));
      // Node's 64 KiB high-water mark (parity: client-write-backpressure).
      expect(req.write('a')).toBe(true);
      expect(req.write('b'.repeat(64 * 1024))).toBe(false);
      void waitFor(() => drains.length === 1)
        .then(() => req.end())
        .catch(reject);
    });

    expect(drains).toEqual(['drain']);
  });
});

describe('http.request — external WebSocket client upgrade', () => {
  it('opens a native WebSocket for non-local hosts and bridges RFC6455 data frames', async () => {
    FakeNativeWebSocket.instances.length = 0;
    vi.stubGlobal('WebSocket', FakeNativeWebSocket);
    const key = 'AQIDBAUGBwgJCgsMDQ4PEA==';

    const upgraded = new Promise<WebSocketClientShape>((resolve, reject) => {
      const req = request({
        hostname: 'example.com',
        path: '/socket',
        headers: {
          connection: 'Upgrade',
          upgrade: 'websocket',
          'sec-websocket-version': '13',
          'sec-websocket-key': key,
          'sec-websocket-protocol': 'chat',
        },
      });
      req.on('upgrade', (res: unknown, socket: unknown) => {
        const response = res as {
          statusCode: number;
          headers: Record<string, string>;
        };
        expect(response.statusCode).toBe(101);
        expect(response.headers['sec-websocket-accept']).toBe(acceptKey(key));
        expect(response.headers['sec-websocket-protocol']).toBe('chat');
        resolve(socket as WebSocketClientShape);
      });
      req.on('error', reject);
      req.end();
    });

    await waitFor(() => FakeNativeWebSocket.instances.length === 1);
    const native = FakeNativeWebSocket.instances[0]!;
    expect(native.url).toBe('ws://example.com/socket');
    expect(native.protocols).toEqual(['chat']);
    native.open('chat');

    const socket = await upgraded;
    const inbound: string[] = [];
    socket.on('data', (chunk) => {
      inbound.push(parseServerFrame(Buffer.from(chunk)).payload.toString('utf8'));
    });
    expect(socket.write(encodeClientFrame(0x1, Buffer.from('hello')))).toBe(true);
    await waitFor(() => native.sent.length === 1);
    expect(native.sent[0]).toBe('hello');

    native.receive('world');
    await waitFor(() => inbound.includes('world'));
    socket.destroy();
  });
});

interface WebSocketClientShape {
  write(chunk: Uint8Array): boolean;
  destroy(): void;
  on(event: 'data', cb: (chunk: Uint8Array) => void): void;
}

class FakeNativeWebSocket extends EventTarget {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  static readonly instances: FakeNativeWebSocket[] = [];

  readonly url: string;
  readonly protocols: readonly string[];
  readyState = FakeNativeWebSocket.CONNECTING;
  binaryType: BinaryType = 'blob';
  protocol = '';
  readonly sent: Array<string | ArrayBufferLike | Blob | ArrayBufferView> = [];

  constructor(url: string, protocols?: string | readonly string[]) {
    super();
    this.url = url;
    this.protocols =
      typeof protocols === 'string' ? [protocols] : protocols === undefined ? [] : [...protocols];
    FakeNativeWebSocket.instances.push(this);
  }

  send(data: string | ArrayBufferLike | Blob | ArrayBufferView): void {
    this.sent.push(data);
  }

  close(code?: number, reason?: string): void {
    if (this.readyState === FakeNativeWebSocket.CLOSED) return;
    this.readyState = FakeNativeWebSocket.CLOSED;
    this.dispatchEvent(closeEvent(code ?? 1005, reason ?? ''));
  }

  open(protocol = ''): void {
    this.protocol = protocol;
    this.readyState = FakeNativeWebSocket.OPEN;
    this.dispatchEvent(new Event('open'));
  }

  receive(data: string | ArrayBuffer): void {
    this.dispatchEvent(messageEvent(data));
  }
}

function messageEvent(data: string | ArrayBuffer): MessageEvent {
  if (typeof MessageEvent !== 'undefined') return new MessageEvent('message', { data });
  const event = new Event('message') as MessageEvent & { data: string | ArrayBuffer };
  Object.defineProperty(event, 'data', { value: data });
  return event;
}

function closeEvent(code: number, reason: string): CloseEvent {
  if (typeof CloseEvent !== 'undefined') return new CloseEvent('close', { code, reason });
  const event = new Event('close') as CloseEvent & { code: number; reason: string };
  Object.defineProperties(event, {
    code: { value: code },
    reason: { value: reason },
  });
  return event;
}

function acceptKey(key: string): string {
  return createHash('sha1').update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
}

function encodeClientFrame(opcode: number, payload: Buffer): Buffer {
  if (payload.length >= 126) throw new Error('test frame helper only supports short payloads');
  const mask = Buffer.from([1, 2, 3, 4]);
  const masked = Buffer.from(payload);
  for (let i = 0; i < masked.length; i++) masked[i] = masked[i]! ^ mask[i % 4]!;
  return Buffer.concat([Buffer.from([0x80 | opcode, 0x80 | payload.length]), mask, masked]);
}

function parseServerFrame(buf: Buffer): { opcode: number; payload: Buffer } {
  const opcode = buf[0]! & 0x0f;
  const len = buf[1]! & 0x7f;
  return { opcode, payload: Buffer.from(buf.subarray(2, 2 + len)) };
}

async function waitFor(predicate: () => boolean): Promise<void> {
  const deadline = Date.now() + 1000;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('timed out waiting for condition');
}

describe('http.request over fetch egress — what the guest is shown and what is sent', () => {
  function respond(response: Response, method = 'GET'): Promise<Record<string, string | string[]>> {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(response);
    return new Promise((resolve, reject) => {
      const req = request({ hostname: 'example.com', path: '/r', method }, (res) => {
        res.resume();
        resolve(res.headers);
      });
      req.on('error', reject);
      req.end();
    });
  }

  it.each([
    ['gzip', true],
    ['x-gzip', true],
    ['deflate', true],
    ['br', true],
    ['zstd', true],
    ['GZIP', true],
    ['gzip, br', true],
    [' br ', true],
    ['identity', false],
    ['x-custom', false],
    ['gzip, x-custom', false],
    ['', false],
    // Neither undici nor Chromium decodes a list with an empty element.
    ['gzip,', false],
    [', gzip', false],
    ['gzip,,gzip', false],
  ])('content-encoding %j → transport decoded: %s', (coding, decoded) => {
    const response = new Response('body', {
      headers: { 'content-encoding': coding, 'content-length': '99', 'x-kept': '1' },
    });
    const shown = transportDecodedHeaders('GET', response);
    if (!decoded) {
      expect(shown).toBeUndefined();
      return;
    }
    expect(shown?.has('content-encoding')).toBe(false);
    expect(shown?.has('content-length')).toBe(false);
    expect(shown?.get('x-kept')).toBe('1');
  });

  // Chromium's CORS filter (absent from Node): `type` 'cors', `content-encoding`
  // hidden unless exposed, `content-length` always visible (measured, Chromium 148).
  function corsResponse(headers: Record<string, string>): Response {
    const response = new Response('decoded', { headers });
    Object.defineProperty(response, 'type', { value: 'cors' });
    return response;
  }

  it('a CORS response with no coding visible: the length is not shown, the rest is', () => {
    const shown = transportDecodedHeaders(
      'GET',
      corsResponse({ 'content-length': '34', 'content-type': 'text/plain' }),
    );
    expect(shown?.has('content-length')).toBe(false);
    expect(shown?.get('content-type')).toBe('text/plain');
  });

  it('a CORS response whose coding is exposed: both headers dropped as when same-origin', () => {
    const shown = transportDecodedHeaders(
      'GET',
      corsResponse({ 'content-encoding': 'gzip', 'content-length': '34' }),
    );
    expect(shown?.has('content-encoding')).toBe(false);
    expect(shown?.has('content-length')).toBe(false);
  });

  it('a same-origin (basic) response with no coding keeps its length', () => {
    expect(
      transportDecodedHeaders('GET', new Response('hello', { headers: { 'content-length': '5' } })),
    ).toBeUndefined();
  });

  it('keeps both headers where nothing was decoded: HEAD, null-body status, no body', () => {
    const headers = { 'content-encoding': 'gzip', 'content-length': '99' };
    expect(transportDecodedHeaders('HEAD', new Response('x', { headers }))).toBeUndefined();
    expect(
      transportDecodedHeaders('GET', new Response(null, { status: 204, headers })),
    ).toBeUndefined();
    expect(
      transportDecodedHeaders('GET', new Response(null, { status: 304, headers })),
    ).toBeUndefined();
    expect(transportDecodedHeaders('GET', new Response(null, { headers }))).toBeUndefined();
  });

  it('shows a fetch-decoded response without content-encoding/content-length', async () => {
    const headers = await respond(
      new Response('{"a":1}', { headers: { 'content-encoding': 'gzip', 'content-length': '27' } }),
    );
    expect(headers['content-encoding']).toBeUndefined();
    expect(headers['content-length']).toBeUndefined();
  });

  it('does not touch a local-port response (no transport decoding there)', async () => {
    const port = 4321;
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('fetch must not handle loopback'));
    await listenOn(
      createServer((_req, res) => {
        res.setHeader('content-encoding', 'gzip');
        res.end('raw');
      }),
      port,
    );
    const headers = await new Promise<Record<string, string | string[]>>((resolve, reject) => {
      const req = request({ port, path: '/' }, (res) => {
        res.resume();
        resolve(res.headers);
      });
      req.on('error', reject);
      req.end();
    });
    expect(headers['content-encoding']).toBe('gzip');
  });

  it('sends the uppercased method and one header line per array element', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('ok'));
    await new Promise<void>((resolve, reject) => {
      const req = request(
        {
          hostname: 'example.com',
          path: '/m',
          method: 'patch',
          headers: { 'X-Arr': ['a', 'b'], 'X-Num': 5 },
        },
        (res) => {
          res.resume();
          res.on('end', () => resolve());
        },
      );
      req.on('error', reject);
      req.end();
    });
    const init = fetchSpy.mock.calls[0]?.[1] as RequestInit;
    expect(init.method).toBe('PATCH');
    expect(init.headers).toEqual([
      ['X-Arr', 'a'],
      ['X-Arr', 'b'],
      ['X-Num', '5'],
      ['Host', 'example.com'],
      // Node: the default agent (keepAlive) adds it (`_http_outgoing.js:484`).
      ['Connection', 'keep-alive'],
    ]);
  });
});

describe('ClientRequest — socket controls the transport cannot apply are refused by name', () => {
  function fresh(): ReturnType<typeof request> {
    const req = request({ hostname: 'example.com', path: '/' });
    req.on('error', () => {});
    req.destroy();
    return req;
  }

  it('setNoDelay: on (the transport state) accepted, off refused', () => {
    const req = fresh();
    expect(req.setNoDelay()).toBeUndefined();
    expect(req.setNoDelay(true)).toBeUndefined();
    for (const off of [false, 0, null]) {
      expect(() => req.setNoDelay(off)).toThrow(
        expect.objectContaining({
          name: 'NotImplementedError',
          feature: 'http.ClientRequest.setNoDelay',
        }),
      );
    }
  });

  it("setSocketKeepAlive: enable accepted (the delay stays the transport's, compat), disable refused", () => {
    const req = fresh();
    expect(req.setSocketKeepAlive(true)).toBeUndefined();
    expect(req.setSocketKeepAlive(true, 60_000)).toBeUndefined();
    for (const args of [[], [false], [0, 1000]] as const) {
      expect(() => req.setSocketKeepAlive(...args)).toThrow(
        expect.objectContaining({
          name: 'NotImplementedError',
          feature: 'http.ClientRequest.setSocketKeepAlive',
        }),
      );
    }
  });
});

describe('options.agent', () => {
  it('an Agent-like object takes the request, never bypassed (Node: its addRequest runs)', () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    let taken: unknown;
    const agent = {
      addRequest: (req: unknown) => {
        taken = req;
      },
    };
    const req = request({ hostname: 'example.com', agent });
    req.end();
    expect(taken).toBe(req);
    expect(fetchSpy).not.toHaveBeenCalled();
    req.destroy();
  });

  it('https.globalAgent is the default pool on http.request too (Node: a valid agent)', () => {
    const req = request({ hostname: 'example.com', protocol: 'https:', agent: httpsGlobalAgent });
    req.on('error', () => {});
    req.destroy();
    expect(req.destroyed).toBe(true);
  });
});

describe('a fetch-egress connection lost mid-body', () => {
  // The network boundary: the host fetch's body stream errors after one chunk.
  it("is 'aborted' on the response and no 'error' on the request (Node)", async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('first'));
            setTimeout(() => controller.error(new TypeError('network error')), 10);
          },
        }),
      ),
    );
    const events: string[] = [];
    const req = get({ hostname: 'example.com', path: '/drop' }, (res) => {
      for (const name of ['aborted', 'close']) res.on(name, () => events.push(`res ${name}`));
      res.resume();
    });
    req.on('error', (err) => events.push(`req error ${(err as { code?: string }).code}`));
    // A request 'error' would come before the response's 'close' (Node's order).
    await waitFor(() => events.includes('res close'));
    expect(events).toEqual(['res aborted', 'res close']);
    expect(req.destroyed).toBe(true);
  });
});

describe('ClientRequest.flushHeaders over fetch', () => {
  it('a bodyless method goes out at once; a later write is refused by name', async () => {
    // The response stays pending: a write after a completed response meets a destroyed request.
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockReturnValue(new Promise<Response>(() => {}));
    const req = request({ hostname: 'example.com', path: '/g' });
    const errors: unknown[] = [];
    req.on('error', (err) => errors.push(err));
    req.flushHeaders();
    await waitFor(() => fetchSpy.mock.calls.length === 1);
    expect((fetchSpy.mock.calls[0]?.[1] as RequestInit).body).toBeUndefined();
    expect(req.write('late')).toBe(false);
    await waitFor(() => errors.length === 1);
    expect(errors[0]).toMatchObject({
      name: 'NotImplementedError',
      feature: 'http.ClientRequest.write',
    });
    req.destroy();
  });

  it('a method that may carry a body goes out at once; its body streams after', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('ok'));
    const req = request({ hostname: 'example.com', path: '/p', method: 'POST' });
    req.on('error', () => {});
    req.flushHeaders();
    expect(req.headersSent).toBe(true);
    await waitFor(() => fetchSpy.mock.calls.length === 1);
    expect((fetchSpy.mock.calls[0]?.[1] as RequestInit).body).toBeInstanceOf(ReadableStream);
    req.end();
  });
});
