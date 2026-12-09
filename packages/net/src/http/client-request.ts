/**
 * Node's client `ClientRequest` over rifty's transports (port registry, sibling
 * realm, host `fetch`). The class owns what Node's request owns — outgoing
 * headers, body stream, socket view (`client-socket.ts`), destroy/abort — and
 * hands one rendered request to the transport (`client.ts`).
 *
 * The transport has no socket the guest can tune: `setNoDelay`/`setSocketKeepAlive`
 * accept the state both transports already hold and refuse any other by name
 * (ADR-0181 D3). Writable-stream members and `'close'` are
 * `net/http-objects-stream-lifecycle`'s.
 */
import {
  Buffer,
  EventEmitter,
  deferTask,
  deferTick,
  normalizeEncoding,
  unknownEncodingError,
} from '@riftydev/io';
import {
  type OutgoingHeaderValue,
  OutgoingHeaders,
  invalidArgType,
  invalidHttpToken,
  isHttpToken,
} from './client-headers.ts';
import {
  ClientSocket,
  assertKeepAlive,
  assertNoDelay,
  socketRefusal,
  timerDuration,
} from './client-socket.ts';
import {
  type ClientResponseLink,
  IncomingMessageFromFetch,
  responseAbortedError,
} from './request.ts';

type WriteCallback = (err?: Error | null) => void;
type Chunk = Uint8Array | string;

/** Node's `write_` chunk check + string encoding. */
function chunkBytes(chunk: unknown, encoding: unknown): Uint8Array {
  if (chunk === null) {
    throw Object.assign(new TypeError('May not write null values to stream'), {
      code: 'ERR_STREAM_NULL_VALUES',
    });
  }
  if (typeof chunk === 'string') {
    const enc = encoding === undefined || encoding === null ? 'utf8' : normalizeEncoding(encoding);
    if (enc === undefined) throw unknownEncodingError(encoding);
    return Buffer.from(chunk, enc);
  }
  if (chunk instanceof Uint8Array) return chunk;
  throw invalidArgType('chunk', 'of type string or an instance of Buffer or Uint8Array', chunk);
}

/** Node's `useChunkedEncodingByDefault === false` methods: no body unless written. */
const BODYLESS_BY_DEFAULT = new Set(['GET', 'HEAD', 'DELETE', 'OPTIONS', 'TRACE', 'CONNECT']);

export interface OutgoingRequest {
  readonly url: string;
  readonly method: string;
  readonly headers: readonly [string, string][];
  readonly body: ReadableStream<Uint8Array> | null;
  readonly signal: AbortSignal;
}

export type TransportResult =
  | { readonly response: Response; readonly headers?: Headers }
  | {
      readonly upgrade: {
        readonly cleanup: () => void;
        readonly socket: { destroy(err?: Error): void };
      };
    };

export type ClientTransport = (
  req: ClientRequest,
  out: OutgoingRequest,
) => Promise<TransportResult>;

export interface ClientRequestInit {
  readonly url: string;
  readonly method: unknown;
  readonly host: string;
  readonly path: string;
  readonly protocol: string;
  readonly headers: unknown;
  /** The `Host` value Node derives; `undefined` with `setHost: false`. */
  readonly hostHeader: string | undefined;
  readonly timeout: unknown;
  /** `user:password` for `Authorization: Basic` (Node `options.auth`). */
  readonly auth: unknown;
  readonly signal: unknown;
  /** `agent: false` — no pool: the response keeps its socket after the body. */
  readonly agentFalse: boolean;
}

function abortError(cause: unknown): Error {
  return Object.assign(new Error('The operation was aborted', { cause }), {
    name: 'AbortError',
    code: 'ABORT_ERR',
  });
}

function connResetError(message: string): Error {
  return Object.assign(new Error(message), { code: 'ECONNRESET' });
}

function streamWriteAfterEndError(): Error {
  return Object.assign(new Error('write after end'), { code: 'ERR_STREAM_WRITE_AFTER_END' });
}

export class ClientRequest extends EventEmitter {
  readonly method: string;
  readonly path: string;
  readonly host: string;
  readonly protocol: string;
  /** Each request gets a fresh transport view; none is reused. */
  readonly reusedSocket = false;
  aborted = false;
  destroyed = false;
  /** `end()` was called. */
  finished = false;
  socket: ClientSocket | null = null;
  res: IncomingMessageFromFetch | null = null;
  /** Own only when the `timeout` option was given, as in Node. */
  declare timeout: number;

  readonly #url: string;
  readonly #transport: ClientTransport;
  readonly #headers = new OutgoingHeaders();
  readonly #agentFalse: boolean;
  readonly #abort = new AbortController();
  #wire: [string, string][] | null = null;
  #finishEmitted = false;
  #dispatchStarted = false;
  #ended = false;
  #body: ReadableStream<Uint8Array> | null = null;
  #bodyController: ReadableStreamDefaultController<Uint8Array> | null = null;
  #bodyClosed = false;
  #needDrain = false;
  #upgrade: Extract<TransportResult, { upgrade: unknown }>['upgrade'] | null = null;
  /** Node's `listenSocketTimeout`: the socket's first `'timeout'` is also the request's. */
  #listensTimeout = false;
  #pendingTimeout: number | undefined;
  #dropSignal: (() => void) | null = null;

  constructor(
    init: ClientRequestInit,
    transport: ClientTransport,
    cb?: (res: IncomingMessageFromFetch) => void,
  ) {
    super();
    const method = init.method;
    if (method !== null && method !== undefined && typeof method !== 'string') {
      throw invalidArgType('options.method', 'of type string', method);
    }
    if (typeof method === 'string' && method && !isHttpToken(method)) {
      throw invalidHttpToken('Method', method);
    }
    this.method = typeof method === 'string' && method ? method.toUpperCase() : 'GET';
    this.path = init.path;
    this.host = init.host;
    this.protocol = init.protocol;
    this.#url = init.url;
    this.#transport = transport;
    this.#agentFalse = init.agentFalse;
    if (init.timeout !== undefined) {
      this.timeout = timerDuration(init.timeout, 'timeout');
      this.#listensTimeout = true;
      this.#pendingTimeout = this.timeout;
    }
    if (cb) this.once('response', cb as (...args: unknown[]) => void);
    if (Array.isArray(init.headers)) {
      // Node renders array (raw-pair) headers at once: sent, none to introspect, no Host added.
      this.#wire = rawHeaderPairs(init.headers);
      this.#headers.sent = true;
    } else {
      const headers = init.headers as Record<string, unknown> | null | undefined;
      if (headers) for (const key of Object.keys(headers)) this.#headers.set(key, headers[key]);
      if (init.hostHeader !== undefined && !this.#headers.get('host')) {
        this.#headers.set('Host', init.hostHeader);
      }
      if (init.auth && !this.#headers.get('authorization')) {
        this.#headers.set(
          'Authorization',
          `Basic ${Buffer.from(init.auth as string).toString('base64')}`,
        );
      }
    }
    if (init.signal !== undefined) this.#listenSignal(init.signal);
    // Node `onSocket` → nextTick.
    deferTick(() => this.#assignSocket());
  }

  /** Node `addAbortSignal`: an abort destroys the request until it is destroyed. */
  #listenSignal(signal: unknown): void {
    if (signal === null || typeof signal !== 'object' || !('aborted' in signal)) {
      throw invalidArgType('signal', 'an instance of AbortSignal', signal);
    }
    const s = signal as AbortSignal;
    const onAbort = (): void => {
      this.destroy(abortError(s.reason));
    };
    if (s.aborted) return void onAbort();
    s.addEventListener('abort', onAbort, { once: true });
    this.#dropSignal = () => s.removeEventListener('abort', onAbort);
  }

  get headersSent(): boolean {
    return this.#headers.sent;
  }

  get connection(): ClientSocket | null {
    return this.socket;
  }

  get writableEnded(): boolean {
    return this.finished;
  }

  get writableFinished(): boolean {
    return this.#finishEmitted;
  }

  setHeader(name: string, value: OutgoingHeaderValue): this {
    this.#headers.set(name, value);
    return this;
  }

  appendHeader(name: string, value: OutgoingHeaderValue): this {
    this.#headers.append(name, value);
    return this;
  }

  setHeaders(headers: Headers | Map<string, OutgoingHeaderValue>): this {
    this.#headers.setAll(headers);
    return this;
  }

  getHeader(name: string): OutgoingHeaderValue | undefined {
    return this.#headers.get(name);
  }

  getHeaders(): Record<string, OutgoingHeaderValue> {
    return this.#headers.toObject();
  }

  getHeaderNames(): string[] {
    return this.#headers.names();
  }

  getRawHeaderNames(): string[] {
    return this.#headers.rawNames();
  }

  hasHeader(name: string): boolean {
    return this.#headers.has(name);
  }

  removeHeader(name: string): void {
    this.#headers.remove(name);
  }

  /**
   * Sends the headers now. A request that may still carry a body goes out with
   * its first `write()`/`end()`: fetch takes the body together with the headers.
   */
  flushHeaders(): void {
    this.#renderHeaders();
    if (BODYLESS_BY_DEFAULT.has(this.method)) this.#startDispatch();
  }

  write(chunk: Chunk, encodingOrCb?: string | null | WriteCallback, cb?: WriteCallback): boolean {
    const done = typeof encodingOrCb === 'function' ? encodingOrCb : cb;
    const bytes = chunkBytes(chunk, typeof encodingOrCb === 'function' ? null : encodingOrCb);
    if (this.finished) {
      const err = streamWriteAfterEndError();
      deferTick(() => {
        this.emit('error', err);
        done?.(err);
      });
      return false;
    }
    this.#renderHeaders();
    const ok = this.#enqueue(bytes);
    // Node: the socket's write completion.
    if (done) deferTask(() => done(null));
    this.#startDispatch();
    return ok;
  }

  end(
    chunkOrCb?: Chunk | null | (() => void),
    encodingOrCb?: string | null | (() => void),
    endCb?: () => void,
  ): this {
    const finishCb =
      typeof chunkOrCb === 'function'
        ? chunkOrCb
        : typeof encodingOrCb === 'function'
          ? encodingOrCb
          : endCb;
    // Node: a falsy chunk (`null`, `''`) writes nothing.
    const chunk = typeof chunkOrCb === 'function' || !chunkOrCb ? undefined : chunkOrCb;
    if (this.finished) {
      // Node: data after end errors; a bare repeated end() is a no-op.
      if (chunk !== undefined) deferTick(() => this.emit('error', streamWriteAfterEndError()));
      return this;
    }
    const bytes =
      chunk === undefined
        ? undefined
        : chunkBytes(chunk, typeof encodingOrCb === 'function' ? null : encodingOrCb);
    this.finished = true;
    this.#renderHeaders();
    if (bytes !== undefined) this.#enqueue(bytes);
    this.#closeBody();
    if (finishCb) this.once('finish', finishCb);
    // Node: 'finish' follows the socket's write completion.
    deferTask(() => {
      this.#finishEmitted = true;
      this.emit('finish');
    });
    this.#startDispatch();
    return this;
  }

  abort(): void {
    if (this.aborted) return;
    this.aborted = true;
    deferTick(() => this.emit('abort'));
    this.destroy();
  }

  destroy(err?: Error): this {
    if (this.destroyed) return this;
    this.destroyed = true;
    this.#dropSignal?.();
    this.#abort.abort();
    this.socket?.destroy(err);
    this.#failBody(err ?? new Error('request destroyed'));
    this.#upgrade?.cleanup();
    this.#upgrade?.socket.destroy(err);
    const res = this.res;
    // Node: a destroy before the response is a hang-up unless `abort()` asked for it.
    const error =
      err ?? (res === null && !this.aborted ? connResetError('socket hang up') : undefined);
    if (error) deferTick(() => this.emit('error', error));
    // The connection under a body still arriving is gone (after `'abort'`, as in Node).
    if (res !== null) {
      // Node: the response hears the socket's close.
      deferTask(() => {
        if (!res.complete && !res.destroyed) res.destroy(responseAbortedError());
      });
    }
    return this;
  }

  setTimeout(msecs: unknown, callback?: () => void): this {
    if (this.#ended) return this;
    this.#listensTimeout = true;
    const ms = timerDuration(msecs, 'msecs');
    if (callback) this.once('timeout', callback);
    if (this.socket === null) this.#pendingTimeout = ms;
    else {
      this.#listenSocketTimeout(this.socket);
      this.socket.setTimeout(ms);
    }
    return this;
  }

  setNoDelay(noDelay?: unknown): void {
    assertNoDelay('setNoDelay', noDelay);
  }

  setSocketKeepAlive(enable?: unknown, _initialDelay?: unknown): void {
    assertKeepAlive('setSocketKeepAlive', enable);
  }

  #assignSocket(): void {
    if (this.destroyed) return;
    const socket = new ClientSocket((err) => this.destroy(err));
    this.socket = socket;
    this.emit('socket', socket);
    if (this.#listensTimeout) this.#listenSocketTimeout(socket);
    if (this.#pendingTimeout !== undefined) {
      socket.setTimeout(this.#pendingTimeout);
      this.#pendingTimeout = undefined;
    }
  }

  #socketTimeoutListened = false;

  #listenSocketTimeout(socket: ClientSocket): void {
    if (this.#socketTimeoutListened) return;
    this.#socketTimeoutListened = true;
    socket.once('timeout', () => this.emit('timeout'));
  }

  #renderHeaders(): void {
    if (this.#wire !== null) return;
    this.#wire = this.#headers.wire();
    this.#headers.sent = true;
  }

  #ensureBody(): ReadableStream<Uint8Array> {
    if (this.#body !== null) return this.#body;
    this.#body = new ReadableStream<Uint8Array>({
      start: (controller) => {
        this.#bodyController = controller;
      },
      pull: () => {
        if (!this.#needDrain) return;
        this.#needDrain = false;
        deferTask(() => this.emit('drain'));
      },
      cancel: () => {
        this.#bodyClosed = true;
      },
    });
    return this.#body;
  }

  #enqueue(buf: Uint8Array): boolean {
    if (this.#dispatchStarted && this.#body === null) {
      deferTick(() =>
        this.emit(
          'error',
          socketRefusal(
            'write',
            'flushHeaders() sent this request without a body; fetch cannot add one afterwards',
          ),
        ),
      );
      return false;
    }
    this.#ensureBody();
    const ctrl = this.#bodyController;
    if (ctrl === null || this.#bodyClosed) return false;
    if (buf.byteLength === 0) return true;
    this.socket?.activity();
    const desiredSize = ctrl.desiredSize;
    ctrl.enqueue(buf);
    if (desiredSize !== null && desiredSize <= 0) {
      this.#needDrain = true;
      return false;
    }
    return true;
  }

  #closeBody(): void {
    if (this.#bodyClosed) return;
    this.#bodyClosed = true;
    this.#bodyController?.close();
  }

  #failBody(err: Error): void {
    if (this.#bodyClosed) return;
    this.#bodyClosed = true;
    try {
      this.#bodyController?.error(err);
    } catch {
      /* controller already closed */
    }
  }

  #startDispatch(): void {
    if (this.#dispatchStarted) return;
    this.#dispatchStarted = true;
    void this.#dispatch();
  }

  async #dispatch(): Promise<void> {
    // One microtask: listeners attached after write()/end() — the standard Node
    // pattern — still see 'finish'/'error'/'response'.
    await new Promise<void>((connected) => deferTask(connected));
    if (this.destroyed) return;
    let result: TransportResult;
    try {
      result = await this.#transport(this, {
        url: this.#url,
        method: this.method,
        headers: this.#wire ?? [],
        body: this.#body,
        signal: this.#abort.signal,
      });
    } catch (err) {
      // After destroy() the transport's abort is ours; destroy() already reported it.
      if (!this.destroyed) {
        this.socket?.release();
        this.#failBody(err as Error);
        this.emit('error', err);
      }
      return;
    }
    if ('upgrade' in result) {
      this.#upgrade = result.upgrade;
      if (this.destroyed) {
        result.upgrade.cleanup();
        result.upgrade.socket.destroy();
      }
      return;
    }
    if (this.destroyed) return;
    this.#respond(result.response, result.headers);
  }

  #respond(response: Response, headers: Headers | undefined): void {
    const socket = this.socket ?? new ClientSocket((err) => this.destroy(err));
    // Node: every socket 'timeout' while the response is open is also the response's.
    const onTimeout = (): void => {
      res.emit('timeout');
    };
    const link: ClientResponseLink = {
      req: this,
      socket,
      headers,
      activity: () => socket.activity(),
      complete: (done) => {
        this.#ended = true;
        socket.off('timeout', onTimeout);
        socket.release();
        // Node's default agent keeps the connection alive: the socket goes back
        // to its pool and leaves the response before 'end'. `agent: false` keeps it.
        if (!this.#agentFalse) {
          this.destroyed = true;
          this.#dropSignal?.();
          done.socket = null;
        }
      },
      aborted: () => {
        // The guest destroyed the response mid-body: Node destroys the connection, and the request with it.
        socket.off('timeout', onTimeout);
        this.destroy();
      },
    };
    const res = new IncomingMessageFromFetch(response, link);
    socket.on('timeout', onTimeout);
    this.res = res;
    socket.activity();
    this.emit('response', res);
  }
}

function rawHeaderPairs(headers: readonly unknown[]): [string, string][] {
  const probe = new OutgoingHeaders();
  const pairs: [string, string][] = [];
  const add = (name: unknown, value: unknown): void => {
    probe.set(name, value);
    for (const pair of probe.wire()) pairs.push(pair);
    probe.remove(name);
  };
  if (headers.length > 0 && Array.isArray(headers[0])) {
    for (const entry of headers as unknown[][]) add(entry[0], entry[1]);
  } else {
    for (let i = 0; i < headers.length; i += 2) add(headers[i], headers[i + 1]);
  }
  return pairs;
}
