/**
 * Node's client `ClientRequest` over rifty's transports (port registry, sibling
 * realm, host `fetch`). The class owns what Node's request owns — outgoing
 * headers, body stream, destroy/abort — and hands one rendered request to the
 * transport (`client.ts`). Its socket (`client-socket.ts`) drives the teardown
 * of request and response (`client-connection.ts`, Node's `_http_client.js`).
 *
 * The transport has no socket the guest can tune: `setNoDelay`/`setSocketKeepAlive`
 * accept the state both transports already hold and refuse any other by name
 * (ADR-0181 D3). Writable-stream members (it is no `Stream`) are
 * `net/http-objects-stream-lifecycle`'s.
 */
import {
  Buffer,
  EventEmitter,
  NotImplementedError,
  deferTask,
  deferTick,
  finished,
  normalizeEncoding,
  unknownEncodingError,
  unpooledFromString,
} from '@riftydev/io';
import type { AgentInstance as Agent, AgentRequest } from './agent.ts';
import {
  connResetException,
  kAgentTimeout,
  kError,
  listenSocketTimeout,
  onSocket,
  parserOnIncomingClient,
  responseComplete,
  transportExchange,
} from './client-connection.ts';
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
  closedByPeer,
  loopTask,
  socketRefusal,
  systemCause,
  timerDuration,
} from './client-socket.ts';
import { isLoopbackHost } from './loopback.ts';
import { rewriteForProxiedHttp } from './proxy-config.ts';
import { IncomingMessageFromFetch } from './request.ts';

/** OutgoingMessage's `kHighWaterMark`: `getDefaultHighWaterMark()`; `options.highWaterMark` unread. */
const HIGH_WATER_MARK = 64 * 1024;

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
    // Node writes the string itself (`decodeStrings: false`): never the pool.
    return unpooledFromString(chunk, enc);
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
  readonly readEnv: (() => Record<string, string | undefined>) | undefined;
  readonly host: string;
  /** `options.path || '/'`, as Node keeps it (`req.path`). */
  readonly path: string;
  /** The path the URL carries: `path` in origin-form, else `/` and `path` is refused when sent. */
  readonly urlPath: string;
  readonly protocol: string;
  readonly headers: unknown;
  /** The `Host` value Node derives; `undefined` with `setHost: false`. */
  readonly hostHeader: string | undefined;
  readonly timeout: unknown;
  /** `user:password` for `Authorization: Basic` (Node `options.auth`). */
  readonly auth: unknown;
  readonly signal: unknown;
  /** The resolved agent (`client.ts` `resolveAgent`): it assigns the socket, and its options (Node `optsWithoutSignal`). */
  readonly agent: { readonly agent: Agent; readonly options: Record<string, unknown> };
}

/** The scheme of the connection the agent created (`tls.connect` / `net.connect`), its port kept. */
function connectionUrl(url: string, tls: boolean): string {
  const scheme = tls ? 'https:' : 'http:';
  if (!URL.canParse(url)) return url;
  const parsed = new URL(url);
  if (parsed.protocol === scheme) return url;
  const port = parsed.port || (parsed.protocol === 'https:' ? '443' : '80');
  parsed.protocol = scheme;
  parsed.port = port;
  return parsed.href;
}

function abortError(cause: unknown): Error {
  return Object.assign(new Error('The operation was aborted', { cause }), {
    name: 'AbortError',
    code: 'ABORT_ERR',
  });
}

function streamWriteAfterEndError(): Error {
  return Object.assign(new Error('write after end'), { code: 'ERR_STREAM_WRITE_AFTER_END' });
}

function streamDestroyedError(method: string): Error {
  return Object.assign(new Error(`Cannot call ${method} after a stream was destroyed`), {
    code: 'ERR_STREAM_DESTROYED',
  });
}

function socketClosedBeforeConnectionError(): Error {
  return Object.assign(new Error('Socket closed before the connection was established'), {
    code: 'ERR_SOCKET_CLOSED_BEFORE_CONNECTION',
  });
}

function streamAlreadyFinishedError(method: string): Error {
  return Object.assign(new Error(`Cannot call ${method} after a stream was finished`), {
    code: 'ERR_STREAM_ALREADY_FINISHED',
  });
}

export class ClientRequest extends EventEmitter {
  readonly method: string;
  /** Writable as in Node (a proxy agent rewrites it); the request still goes to the path it was built with. */
  path: string;
  readonly host: string;
  readonly protocol: string;
  /** Each request gets a fresh transport view; none is reused. */
  reusedSocket = false;
  /** Own only when a constructed Agent carries the request. */
  declare agent: Agent;
  aborted = false;
  destroyed = false;
  /** `end()` was called. */
  finished = false;
  socket: ClientSocket | null = null;
  res: IncomingMessageFromFetch | null = null;
  /** Node: the connection stays for the agent's next request. */
  shouldKeepAlive: boolean;
  /** The response ended. */
  _ended = false;
  _closed = false;
  timeoutCb: (() => void) | null = null;
  /** Writes not yet handed to the socket (their callbacks; the bytes are in the body stream). */
  outputData: { readonly callback: ((err?: Error) => void) | undefined }[] = [];
  /** Own only when the `timeout` option was given, as in Node. */
  declare timeout: number;
  // Set in the constructor: a computed field key is a side effect to a bundler, which then keeps
  // this class (and `@riftydev/io` under it) in every bundle importing `@riftydev/net`.
  declare [kError]: Error | undefined;
  declare readonly [kAgentTimeout]: number;

  readonly #url: string;
  readonly #builtPath: string;
  readonly #transport: ClientTransport;
  /** The transport exchange minted for this request (an agent's `createSocket`). */
  #minted: ClientSocket | null = null;
  /** The connection the agent created speaks TLS: the transport's scheme (not the URL's). */
  #tls = false;
  readonly #headers = new OutgoingHeaders();
  #wire: [string, string][] | null = null;
  #dispatchStarted = false;
  /** Write callbacks the socket holds while it connects (`#connect`); `null` once connected. */
  #connectWrites: ((err?: Error) => void)[] | null = [];
  /** Node `outputSize`: what `outputData` held until `_flush`; the close's drop leaves it. */
  #outputHeld = false;
  #body: ReadableStream<Uint8Array> | null = null;
  #bodyController: ReadableStreamDefaultController<Uint8Array> | null = null;
  #bodyClosed = false;
  #needDrain = false;
  #upgrade: Extract<TransportResult, { upgrade: unknown }>['upgrade'] | null = null;

  constructor(
    init: ClientRequestInit,
    transport: ClientTransport,
    cb?: (res: IncomingMessageFromFetch) => void,
  ) {
    super();
    this[kError] = undefined;
    const method = init.method;
    if (method !== null && method !== undefined && typeof method !== 'string') {
      throw invalidArgType('options.method', 'of type string', method);
    }
    if (typeof method === 'string' && method && !isHttpToken(method)) {
      throw invalidHttpToken('Method', method);
    }
    this.method = typeof method === 'string' && method ? method.toUpperCase() : 'GET';
    this.path = init.path;
    this.#builtPath = init.urlPath;
    this.host = init.host;
    this.protocol = init.protocol;
    this.#url = init.url;
    this.#transport = transport;
    const agent = init.agent.agent;
    this.agent = agent;
    // `_http_client.js:341`: a socket the agent will never reuse is closed after the exchange.
    this.shouldKeepAlive = Boolean(agent.keepAlive) || Number.isFinite(agent.maxSockets);
    this[kAgentTimeout] = (agent.options?.timeout as number) || 0;
    if (init.timeout !== undefined) this.timeout = timerDuration(init.timeout, 'timeout');
    if (cb) this.once('response', cb as (...args: unknown[]) => void);
    if (Array.isArray(init.headers)) {
      // Node renders array (raw-pair) headers at once: sent, none to introspect, no Host added.
      rewriteForProxiedHttp(this, init.agent.options);
      this.#wire = this.#withConnection(rawHeaderPairs(init.headers));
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
      rewriteForProxiedHttp(this, init.agent.options);
    }
    // Node: `if (options.signal)`: a falsy signal is none.
    if (init.signal) this.#listenSignal(init.signal);
    const { host, port } = init.agent.options as { host: string; port: number };
    transportExchange.set(this, {
      readEnv: init.readEnv,
      host,
      port: Number(port),
      mint: (t, refusal, tls) => this.#mint(t, refusal, tls),
    });
    agent.addRequest(this as unknown as AgentRequest, init.agent.options);
  }

  /** The transport exchange that is this request's socket. */
  #socket(): ClientSocket {
    const socket = new ClientSocket();
    socket.onWritableEnd(() => this.#closeBody());
    socket.signal.addEventListener('abort', () => this.#failBody(), { once: true });
    return socket;
  }

  /**
   * rifty: the agent's base `createConnection` takes the request's own exchange
   * (`agent.ts`); one per request. A `refusal` is its connect error, as Node's socket reports one.
   */
  #mint(timeout: number | undefined, given: Error | undefined, tls: boolean) {
    let refusal = given;
    if (this.#minted !== null) {
      throw new NotImplementedError(
        'http.Agent.createConnection',
        'a request rides one transport exchange; the agent asked for a second',
      );
    }
    const socket = this.#socket();
    this.#minted = socket;
    this.#tls = tls;
    if (tls && !refusal && URL.canParse(this.#url) && isLoopbackHost(new URL(this.#url).hostname)) {
      refusal = new NotImplementedError(
        'node:https.loopback',
        'a TLS connection to a loopback host has no in-browser TLS server; only external https: rides the page fetch (ADR-0180 D4)',
      );
    }
    if (timeout && !refusal) socket.setTimeout(timeout);
    return { socket, refusal };
  }

  /** `_http_client.js:968`: the agent hands the request its socket — only its own exchange here. */
  onSocket(socket: unknown, err?: unknown): void {
    if (err) {
      // `onSocketNT`'s error branch (`:981`): the agent could not create one.
      deferTick(() => {
        this.destroyed = true;
        const close = (reason?: Error): void => {
          this.emit('error', reason ?? err);
          this._closed = true;
          this.emit('close');
        };
        if (socket) {
          const stream = socket as EventEmitter & { destroy(error: unknown): EventEmitter };
          finished(stream.destroy(err), close);
        } else close();
      });
      return;
    }
    if (socket !== this.#minted || socket === null) {
      throw new NotImplementedError(
        'http.ClientRequest.onSocket',
        'rifty has no socket layer: a request rides its own transport exchange, not a socket the agent supplies',
      );
    }
    onSocket(this, socket as ClientSocket);
  }

  /**
   * Node `addAbortSignal`: an abort destroys the request. Its `finished()`
   * listens for `'error'` (so an error is never uncaught) and drops the abort
   * listener then or at `'close'`.
   */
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
    const drop = (): void => s.removeEventListener('abort', onAbort);
    this.on('error', drop);
    this.on('close', drop);
  }

  /** Node renders the head into `_header`/`outputData` (a proxy agent re-renders it); rifty keeps no head string. */
  _implicitHeader(): never {
    throw new NotImplementedError(
      'http.ClientRequest._implicitHeader',
      'rifty renders the request head into the transport, not a `_header` string the agent can rewrite',
    );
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

  /** Node: ended, and everything written is with the socket. */
  get writableFinished(): boolean {
    return this.finished && !this.#outputHeld && !this.#connectWrites?.length;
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

  /** Sends the headers now; a bodied method's body streams after them, as `write()` does. */
  flushHeaders(): void {
    this.#renderHeaders();
    if (!BODYLESS_BY_DEFAULT.has(this.method)) this.#ensureBody();
    this.#startDispatch();
  }

  write(chunk: Chunk, encodingOrCb?: string | null | WriteCallback, cb?: WriteCallback): boolean {
    const done = typeof encodingOrCb === 'function' ? encodingOrCb : cb;
    const bytes = chunkBytes(chunk, typeof encodingOrCb === 'function' ? null : encodingOrCb);
    if (this.finished || this.destroyed) {
      this.#writeError(
        this.finished ? streamWriteAfterEndError() : streamDestroyedError('write'),
        done,
      );
      return false;
    }
    this.#renderHeaders();
    const ok = this.#enqueue(bytes);
    // A destroy before the socket's write completion drops the callback; a close
    // before its connect fails it.
    this.#send(
      done
        ? (err?: Error) => {
            if (err) done(err);
            else if (!this.destroyed) done(null);
          }
        : undefined,
    );
    this.#startDispatch();
    return ok;
  }

  /** `_http_outgoing.js:1034` */
  end(
    chunkOrCb?: Chunk | null | WriteCallback,
    encodingOrCb?: string | null | WriteCallback,
    endCb?: WriteCallback,
  ): this {
    const finishCb =
      typeof chunkOrCb === 'function'
        ? chunkOrCb
        : typeof encodingOrCb === 'function'
          ? encodingOrCb
          : endCb;
    // Node: a falsy chunk (`null`, `''`) writes nothing.
    const chunk = typeof chunkOrCb === 'function' || !chunkOrCb ? undefined : chunkOrCb;
    let bytes: Uint8Array | undefined;
    if (chunk !== undefined) {
      if (this.finished) {
        // `onError`: nothing once destroyed.
        if (!this.destroyed) this.#writeError(streamWriteAfterEndError(), finishCb);
        return this;
      }
      bytes = chunkBytes(chunk, typeof encodingOrCb === 'function' ? null : encodingOrCb);
    } else if (this.finished) {
      if (finishCb) {
        if (!this.writableFinished) this.on('finish', finishCb as () => void);
        else finishCb(streamAlreadyFinishedError('end'));
      }
      return this;
    }
    this.#renderHeaders();
    if (bytes !== undefined && !this.destroyed) this.#enqueue(bytes);
    if (finishCb) this.once('finish', finishCb as () => void);
    this.#closeBody();
    // `onFinish`: 'finish' with the socket's write completion, unless the socket errored.
    this.#send(() => {
      if (!this.socket?._hadError) this.emit('finish');
    });
    this.finished = true;
    this.#startDispatch();
    return this;
  }

  /** Node `write_`'s refusal: the callback, then `'error'` unless the request is destroyed. */
  #writeError(err: Error, done: WriteCallback | undefined): void {
    const destroyed = this.destroyed;
    deferTick(() => {
      done?.(err);
      if (!destroyed && !this.destroyed) this.emit('error', err);
    });
  }

  /** `_http_outgoing.js` `_writeRaw`: to the socket, or buffered until it is assigned. */
  #send(callback: ((err?: Error) => void) | undefined): void {
    const socket = this.socket;
    // The socket was destroyed: the data goes nowhere.
    if (socket?.destroyed) return;
    if (socket && socket._httpMessage === this && socket.writable) {
      if (callback) this.#toSocket(callback);
      return;
    }
    this.outputData.push({ callback });
    this.#outputHeld = true;
  }

  /** `_http_outgoing.js:1142`: the socket is assigned; what was buffered goes to it. */
  _flush(): void {
    const socket = this.socket;
    if (!socket?.writable) return;
    const output = this.outputData;
    this.outputData = [];
    this.#outputHeld = false;
    for (const { callback } of output) if (callback) this.#toSocket(callback);
    this.#connect(socket);
    this.#startDispatch();
  }

  /** The socket's write completion: once it has connected. */
  #toSocket(callback: (err?: Error) => void): void {
    if (this.#connectWrites) this.#connectWrites.push(callback);
    else deferTask(callback);
  }

  /**
   * `net.js` `_writeGeneric` while connecting: the writes go out at `'connect'`
   * (an I/O completion, after every tick queued now), or fail at a `'close'`
   * before it, after the request's own `'close'` handling.
   */
  #connect(socket: ClientSocket): void {
    const take = (): ((err?: Error) => void)[] => {
      const writes = this.#connectWrites ?? [];
      this.#connectWrites = null;
      return writes;
    };
    const onClose = (): void => {
      for (const callback of take()) callback(socketClosedBeforeConnectionError());
    };
    socket.once('close', onClose);
    loopTask(() => {
      if (socket.destroyed) return;
      socket.off('close', onClose);
      for (const callback of take()) callback();
    });
  }

  /** `_http_client.js:501` */
  abort(): void {
    if (this.aborted) return;
    this.aborted = true;
    deferTick(() => this.emit('abort'));
    this.destroy();
  }

  /** `_http_client.js:510` */
  destroy(err?: Error): this {
    if (this.destroyed) return this;
    this.destroyed = true;
    // Aborting: no more response data matters.
    this.res?._dump();
    this[kError] = err;
    this.socket?.destroy(err);
    this.#upgrade?.cleanup();
    this.#upgrade?.socket.destroy(err);
    return this;
  }

  /** `_http_client.js:1084` */
  clearTimeout(cb?: () => void): void {
    this.setTimeout(0, cb);
  }

  /** `_http_client.js:1049` */
  setTimeout(msecs: unknown, callback?: () => void): this {
    if (this._ended) return this;
    listenSocketTimeout(this);
    const ms = timerDuration(msecs, 'msecs');
    if (callback) this.once('timeout', callback);
    if (this.socket) this.socket.setTimeout(ms);
    else this.once('socket', (socket) => (socket as ClientSocket).setTimeout(ms));
    return this;
  }

  setNoDelay(noDelay?: unknown): void {
    assertNoDelay('setNoDelay', noDelay);
  }

  setSocketKeepAlive(enable?: unknown, _initialDelay?: unknown): void {
    assertKeepAlive('setSocketKeepAlive', enable);
  }

  #renderHeaders(): void {
    if (this.#wire !== null) return;
    this.#wire = this.#withConnection(this.#headers.wire());
    this.#headers.sent = true;
  }

  /** `_http_outgoing.js:484`: an Agent's request says whether its connection stays. */
  #withConnection(wire: [string, string][]): [string, string][] {
    if (this.agent && !wire.some(([name]) => name.toLowerCase() === 'connection'))
      wire.push(['Connection', this.shouldKeepAlive ? 'keep-alive' : 'close']);
    return wire;
  }

  #ensureBody(): ReadableStream<Uint8Array> {
    if (this.#body !== null) return this.#body;
    this.#body = new ReadableStream<Uint8Array>(
      {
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
      },
      new ByteLengthQueuingStrategy({ highWaterMark: HIGH_WATER_MARK }),
    );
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
    if (this.socket?.destroyed) return false;
    this.#ensureBody();
    const ctrl = this.#bodyController;
    if (ctrl === null || this.#bodyClosed) return false;
    if (buf.byteLength > 0) {
      this.socket?.activity();
      ctrl.enqueue(buf);
    }
    // `_writeRaw`: `outputSize < kHighWaterMark` with this chunk (an empty one too) queued.
    if ((ctrl.desiredSize ?? 1) <= 0) {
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

  /** The socket is destroyed: the body the transport reads breaks off. */
  #failBody(): void {
    if (this.#bodyClosed) return;
    this.#bodyClosed = true;
    try {
      this.#bodyController?.error(this[kError] ?? connResetException('socket hang up'));
    } catch {
      /* controller already closed */
    }
  }

  /** The exchange starts once the socket is assigned and the head is rendered. */
  #startDispatch(): void {
    const socket = this.socket;
    if (this.#dispatchStarted || socket === null || this.#wire === null) return;
    this.#dispatchStarted = true;
    void this.#dispatch(socket);
  }

  async #dispatch(socket: ClientSocket): Promise<void> {
    // The exchange goes out once the socket has connected (`#connect`).
    await new Promise<void>((go) => loopTask(go));
    if (socket.destroyed) return;
    let url = connectionUrl(this.#url, this.#tls);
    if (this.path !== this.#builtPath) {
      // A rewritten `req.path` is the request target Node writes; fetch takes only origin-form.
      if (!String(this.path).startsWith('/')) {
        socket.destroy(
          new NotImplementedError(
            'http.request.path',
            "the request target is not a path (a proxy agent's absolute form); fetch sends only origin-form",
          ),
        );
        return;
      }
      // The connected origin; an unparseable URL fails in the transport, as unrewritten.
      if (URL.canParse(url)) url = new URL(url).origin + this.path;
    }
    let result: TransportResult;
    try {
      result = await this.#transport(this, {
        url,
        method: this.method,
        headers: this.#wire ?? [],
        body: this.#body,
        signal: socket.signal,
      });
    } catch (err) {
      // After the socket's destroy the abort is ours. The server's close is the
      // socket's `'end'` (its read, a tick); any other failure its error.
      if (socket.destroyed) return;
      if (closedByPeer(err)) deferTick(() => socket.peerEnded());
      else socket.destroy(systemCause(err) ?? (err as Error));
      return;
    }
    if ('upgrade' in result) {
      this.#upgrade = result.upgrade;
      // `_http_client.js:665` detaches the socket for the guest; here the guest
      // gets the upgrade's own socket, so this one's idle timer ends with its role.
      socket.setTimeout(0);
      if (this.destroyed) {
        result.upgrade.cleanup();
        result.upgrade.socket.destroy();
      }
      return;
    }
    if (socket.destroyed) return;
    const res = new IncomingMessageFromFetch(result.response, {
      req: this,
      socket,
      headers: result.headers,
      activity: () => socket.activity(),
      complete: () => responseComplete(socket),
      broken: () => deferTick(() => socket.peerEnded()),
    });
    socket.activity();
    parserOnIncomingClient(socket, res, this.#keepsAlive(result.response));
  }

  /** The server's and the request's `Connection` header (Node's parser `shouldKeepAlive`). */
  #keepsAlive(response: Response): boolean {
    const close = (value: string | null | undefined): boolean =>
      value !== null && value !== undefined && /(?:^|,)\s*close\s*(?:,|$)/i.test(value);
    if (close(response.headers.get('connection'))) return false;
    return !(this.#wire ?? []).some(
      ([name, value]) => name.toLowerCase() === 'connection' && close(value),
    );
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
