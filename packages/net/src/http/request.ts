/**
 * `IncomingMessage` types for server-side request handlers and client-side
 * response objects (`http.request`). Both wrap a fetch `Request`/`Response`
 * into a Node-shape `Readable`.
 *
 * Per ADR-0017 phase 1, the request body is no longer materialised through
 * `arrayBuffer()` before delivery — instead, the underlying
 * `ReadableStream<Uint8Array>` is drained chunk-by-chunk and each chunk is
 * pushed individually so chunked uploads work end-to-end.
 */

import { EventEmitter, NotImplementedError, Readable, deferTick, unpooledCopy } from '@riftydev/io';
import type { ClientSocket } from './client-socket.ts';

/**
 * Install `headers` as a lazy, WRITABLE data property (#9, gate G2).
 *
 * `Object.fromEntries(src)` is deferred to first read, then the accessor
 * replaces itself with a plain writable+enumerable+configurable data property.
 * Writability is load-bearing: Express reassigns `req.headers = {...}`
 * (trust-proxy / body-parser), which a getter-only accessor would break. The
 * setter handles the write-before-read path (a reassign before any read drops
 * the lazy getter and honours the value).
 */
type IncomingHeaders = Record<string, string | string[]>;

function materializeHeaders(src: Headers, syntheticHost?: string): IncomingHeaders {
  const value: IncomingHeaders = Object.fromEntries(src);
  // Node: `set-cookie` is always an array; fetch iterates each value separately.
  const cookies = src.getSetCookie();
  if (cookies.length > 0) value['set-cookie'] = cookies;
  if (syntheticHost && value.host === undefined) value.host = syntheticHost;
  return value;
}

function materializeRawHeaders(src: Headers, syntheticHost?: string): string[] {
  const pairs: string[] = [];
  let sawHost = false;
  for (const [key, value] of src) {
    if (key.toLowerCase() === 'host') sawHost = true;
    pairs.push(key, value);
  }
  if (syntheticHost && !sawHost) pairs.unshift('host', syntheticHost);
  return pairs;
}

function defineLazyHeaders(
  target: { headers: IncomingHeaders; rawHeaders?: string[] },
  src: Headers,
  syntheticHost?: string,
): void {
  const materialise = (value: IncomingHeaders): void => {
    Object.defineProperty(target, 'headers', {
      value,
      writable: true,
      enumerable: true,
      configurable: true,
    });
  };
  Object.defineProperty(target, 'headers', {
    configurable: true,
    enumerable: true,
    get(): IncomingHeaders {
      const value = materializeHeaders(src, syntheticHost);
      materialise(value);
      return value;
    },
    set(value: IncomingHeaders): void {
      materialise(value);
    },
  });
  Object.defineProperty(target, 'rawHeaders', {
    value: materializeRawHeaders(src, syntheticHost),
    writable: true,
    enumerable: true,
    configurable: true,
  });
}

/**
 * Node-compatible attachment surface for `req.socket`. Real TCP addresses and
 * teardown are not owned by the port-registry request object, but middleware
 * still attaches socket listeners (`on-finished` uses `error`/`close`).
 */
export interface IncomingMessageSocket extends EventEmitter {
  remoteAddress: string;
  localAddress: string;
  remotePort: number;
  localPort: number;
  readable: boolean;
  writable: boolean;
  destroyed: boolean;
  destroy(err?: Error): this;
}

class PortRegistrySocket extends EventEmitter implements IncomingMessageSocket {
  readonly remoteAddress = '127.0.0.1';
  readonly localAddress = '127.0.0.1';
  readonly remotePort = 0;
  readonly localPort = 0;
  readable = true;
  writable = true;
  destroyed = false;

  destroy(_err?: Error): this {
    throw new NotImplementedError(
      'http.IncomingMessage.socket.destroy',
      'the per-request port-registry view cannot tear down its shared fetch/preview transport',
    );
  }
}

export function makeSocket(): IncomingMessageSocket {
  return new PortRegistrySocket();
}

export interface IncomingMessageInit {
  readonly method: string;
  readonly url: string;
  readonly headers?: HeadersInit;
  readonly body?: ReadableStream<Uint8Array> | null;
  readonly socket?: IncomingMessageSocket;
}

function isIncomingMessageInit(value: Request | IncomingMessageInit): value is IncomingMessageInit {
  return !(value instanceof Request);
}

/**
 * Drain a fetch `ReadableStream<Uint8Array>` into a Node-shape `Readable`,
 * pushing each chunk separately. The `Readable.from`-style coalescing path is
 * deliberately avoided — callers depend on chunk boundaries (SSE frames,
 * NDJSON, chunked uploads).
 */
interface BodyHooks {
  readonly complete: () => void;
  /** Each chunk the transport delivered (the client's idle-timeout activity). */
  readonly chunk?: () => void;
  /** The error `target` is destroyed with when the body fails mid-stream; `null`: not destroyed here. */
  readonly failure?: (err: unknown) => Error | null;
}

async function pipeBodyStream(
  body: ReadableStream<Uint8Array> | null,
  target: Readable,
  hooks: BodyHooks,
): Promise<void> {
  const onComplete = hooks.complete;
  if (body === null) {
    let pushedEnd = false;
    let completed = false;
    const complete = (): void => {
      if (completed) return;
      completed = true;
      onComplete();
    };
    const pushEnd = (): void => {
      if (pushedEnd) return;
      pushedEnd = true;
      complete();
      target.push(null);
    };
    const armEnd = (): void => {
      target.off('newListener', onNewListener);
      target.off('resume', onResume);
      queueMicrotask(pushEnd);
    };
    const onNewListener = (event: unknown): void => {
      if (event !== 'data' && event !== 'readable' && event !== 'end') return;
      armEnd();
    };
    // `req.resume()` (the canonical "discard an unread body" idiom) attaches no
    // data/readable/end listener, so it must also drive EOF — else 'end' never
    // fires and a consumer that drains-without-listening hangs (Node ends).
    const onResume = (): void => armEnd();
    target.on('newListener', onNewListener);
    target.on('resume', onResume);
    queueMicrotask(complete);
    return;
  }
  const reader = body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      hooks.chunk?.();
      // Push a `Buffer`, not the raw `Uint8Array`: Node delivers `IncomingMessage`
      // body chunks as `Buffer`s, so the canonical `let b=''; res.on('data', c => b
      // += c)` client idiom decodes utf8 — a bare `Uint8Array` would stringify to
      // CSV byte values. `Buffer.from` over the chunk (a fresh per-read view) is safe.
      if (value && value.byteLength > 0 && !target.push(unpooledCopy(value))) {
        await waitForReadableDemand(target);
      }
    }
    // Destroyed before EOF: the body never completed.
    if (target.destroyed) return;
    onComplete();
    target.push(null);
  } catch (err) {
    if (!target.destroyed) {
      const failure = hooks.failure ? hooks.failure(err) : (err as Error);
      if (failure !== null) target.destroy(failure);
    }
  } finally {
    reader.releaseLock();
  }
}

function waitForReadableDemand(target: Readable): Promise<void> {
  if (target.destroyed || target.readableLength < target.readableHighWaterMark) {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const cleanup = (): void => {
      target.off('data', onProgress);
      target.off('readable', onProgress);
      target.off('end', onProgress);
      target.off('close', onClose);
      target.off('error', onError);
    };
    const done = (): void => {
      cleanup();
      resolve();
    };
    const onProgress = (): void => {
      if (
        target.destroyed ||
        target.readableLength < target.readableHighWaterMark ||
        target.readableEnded
      ) {
        done();
      }
    };
    const onClose = (): void => {
      done();
    };
    const onError = (err: unknown): void => {
      cleanup();
      reject(err);
    };
    target.on('data', onProgress);
    target.on('readable', onProgress);
    target.on('end', onProgress);
    target.on('close', onClose);
    target.on('error', onError);
    queueMicrotask(onProgress);
  });
}

export class IncomingMessage extends Readable {
  method: string;
  url: string;
  complete = false;
  /** Node: the connection was lost before the body completed. */
  aborted = false;
  // Installed lazily (writable data property) by defineLazyHeaders — no field
  // initializer, which would clobber the accessor at construction.
  declare headers: IncomingHeaders;
  declare rawHeaders: string[];
  httpVersion = '1.1';
  socket: IncomingMessageSocket = makeSocket();
  /** `pipeBodyStream` pushes independently of pull demand. */
  override _read(): void {}
  constructor(request: Request | IncomingMessageInit) {
    super({ objectMode: false });
    const init = isIncomingMessageInit(request)
      ? request
      : {
          method: request.method,
          url: request.url,
          headers: request.headers,
          body: request.body,
        };
    const u = new URL(init.url, 'http://localhost/');
    this.method = init.method;
    this.url = u.pathname + u.search;
    if (init.socket) this.socket = init.socket;
    // Node never delivers a bodied request with NEITHER content-length NOR
    // transfer-encoding, but fetch Requests rebuilt across the preview bridge
    // lose content-length (forbidden request header in browsers). Present the
    // honest equivalent — chunked (length unknown, body present) — so
    // typeis-style hasBody() checks (express.json) read the body.
    let headers = new Headers(init.headers);
    if (init.body && !headers.has('content-length') && !headers.has('transfer-encoding')) {
      headers = new Headers(headers);
      headers.set('transfer-encoding', 'chunked');
    }
    defineLazyHeaders(this, headers, u.host);
    void pipeBodyStream(init.body ?? null, this, {
      complete: () => {
        this.complete = true;
      },
      // The client's connection is gone (`_http_server.js` `abortIncoming`): the
      // error is Node's `'aborted'` and reaches only a listener.
      failure: () => {
        destroyIncoming(this, responseAbortedError(), null);
        return null;
      },
    });
  }
}

/** What a client response shares with its `ClientRequest` (`client-request.ts`). */
export interface ClientResponseLink {
  readonly req: object;
  readonly socket: ClientSocket;
  /** Headers shown to the guest when they differ from the transport's (a decoded body). */
  readonly headers?: Headers;
  /** A body chunk arrived (idle-timeout activity). */
  activity(): void;
  /** The body is complete, before its end is pushed. */
  complete(): void;
  /** The body broke off before its end: the connection ended (`socketOnEnd`). */
  broken(): void;
}

/** Node's error on a message whose connection ended before the body did. */
export function responseAbortedError(): Error {
  return Object.assign(new Error('aborted'), { code: 'ECONNRESET' });
}

/**
 * Node `IncomingMessage` `destroy` (`_http_incoming.js:241` `_destroy`, `:471`
 * `onError`): destroyed before its body completed it is `aborted`
 * (`'aborted'` at once); a live socket under it is destroyed and awaited; the
 * error then reaches only a listener present at that tick; `'close'` follows.
 */
function destroyIncoming(
  msg: Readable & { aborted: boolean; complete: boolean },
  err: Error | undefined,
  socket: ClientSocket | null,
): void {
  const state = msg._readableState;
  state.destroyed = true;
  state.disturbed = true;
  if (err) state.errored = err;
  if (!msg.readableEnded || !msg.complete) {
    msg.aborted = true;
    msg.emit('aborted');
  }
  const onError = (error: Error | null | undefined): void => {
    const emitted = msg.listenerCount('error') === 0 ? undefined : (error ?? undefined);
    // Readable `emitErrorCloseNT`.
    deferTick(() => {
      if (emitted) msg.emit('error', emitted);
      msg.emit('close');
    });
  };
  if (socket && !socket.destroyed && msg.aborted) {
    socket.destroy(err);
    socket.finished((e) => deferTick(() => onError(e ?? err)));
  } else {
    deferTick(() => onError(err));
  }
}

/**
 * Client response (`http.request`'s `'response'`). Without a link (tests,
 * standalone use) it owns a socket view of its own and no request.
 */
export class IncomingMessageFromFetch extends Readable {
  statusCode: number;
  statusMessage: string;
  complete = false;
  /** Node: `true` once the message is destroyed before its body completed. */
  aborted = false;
  declare headers: IncomingHeaders;
  declare rawHeaders: string[];
  httpVersion = '1.1';
  httpVersionMajor = 1;
  httpVersionMinor = 1;
  /** Request-only fields, `''`/`null` on a client response as in Node. */
  url = '';
  method: string | null = null;
  /** The parser's: an upgrade's response is the transport's, never this one. */
  upgrade = false;
  /** Nulled when the body completes on a keep-alive request (Node frees the socket to its pool). */
  socket: IncomingMessageSocket | ClientSocket | null;
  /** The `ClientRequest` this answers (`null` without a link). */
  req: object | null;
  /** Trailers are not exposed by fetch: none arrive, as for a response that sends none. */
  rawTrailers: string[] = [];
  /** Node: nobody can read the body; it is discarded. */
  _dumped = false;
  readonly #link: ClientResponseLink | undefined;
  #trailers: Record<string, string> | undefined;
  /** `pipeBodyStream` pushes independently of pull demand. */
  override _read(): void {}
  constructor(response: Response, link?: ClientResponseLink) {
    super({ objectMode: false });
    this.statusCode = response.status;
    this.statusMessage = response.statusText;
    this.#link = link;
    this.socket = link?.socket ?? makeSocket();
    this.req = link?.req ?? null;
    defineLazyHeaders(this, link?.headers ?? response.headers);
    void pipeBodyStream(response.body, this, {
      complete: () => {
        this.complete = true;
        link?.complete();
      },
      chunk: link ? () => link.activity() : undefined,
      // The connection's end tears the response down (`socketOnEnd`); unlinked, it is ours.
      failure: link
        ? () => {
            link.broken();
            return null;
          }
        : () => responseAbortedError(),
    });
  }

  get connection(): IncomingMessageSocket | ClientSocket | null {
    return this.socket;
  }

  set connection(socket: IncomingMessageSocket | ClientSocket | null) {
    this.socket = socket;
  }

  get trailers(): Record<string, string> {
    this.#trailers ??= {};
    return this.#trailers;
  }

  set trailers(value: Record<string, string>) {
    this.#trailers = value;
  }

  get headersDistinct(): Record<string, string[]> {
    return distinct(this.rawHeaders);
  }

  get trailersDistinct(): Record<string, string[]> {
    return distinct(this.rawTrailers);
  }

  /** Node: the socket's idle timeout (`'timeout'` reaches this response each time). */
  setTimeout(msecs: unknown, callback?: () => void): this {
    if (callback) this.on('timeout', callback);
    if (this.socket === null) {
      throw new TypeError("Cannot read properties of null (reading 'setTimeout')");
    }
    if (!('setTimeout' in this.socket)) {
      throw new NotImplementedError(
        'http.IncomingMessage.setTimeout',
        'a response built without its ClientRequest has no socket timer',
      );
    }
    this.socket.setTimeout(msecs);
    return this;
  }

  /** `_http_incoming.js:461` */
  _dump(): void {
    if (this._dumped) return;
    this._dumped = true;
    this.removeAllListeners('data');
    this.resume();
  }

  override destroy(err?: Error): this {
    if (this.destroyed) return this;
    const socket = this.#link && this.socket === this.#link.socket ? this.#link.socket : null;
    destroyIncoming(this, err, socket);
    return this;
  }

  /** Readable `autoDestroy`: destroyed once `'end'` was emitted. */
  override emit(event: string | symbol, ...args: unknown[]): boolean {
    const result = super.emit(event, ...args);
    if (event === 'end') this.destroy();
    return result;
  }
}

function distinct(raw: readonly string[]): Record<string, string[]> {
  const out: Record<string, string[]> = Object.create(null);
  for (let i = 0; i + 1 < raw.length; i += 2) {
    const key = (raw[i] as string).toLowerCase();
    const values = out[key] ?? [];
    values.push(raw[i + 1] as string);
    out[key] = values;
  }
  return out;
}
