/**
 * The socket a client `ClientRequest` reports (`'socket'`, `req.socket`,
 * `res.socket`): `net.Socket`'s part in Node's `_http_client.js`, played by one
 * transport exchange (port registry, sibling realm, host `fetch`). Its
 * `destroy` aborts the exchange; the exchange failing is its `'error'`, the
 * response body breaking off is its `'end'` (a FIN: fetch tells no RST apart).
 * What is real here: those events, the idle timer (`setTimeout`, re-armed by
 * body chunks), and the TCP options the transports already hold. Its addresses
 * are not known to rifty: `undefined` (compat `http.md`).
 */
import { EventEmitter, NotImplementedError, deferTask, deferTick, loadBuiltin } from '@riftydev/io';
import { invalidArgType, outOfRange } from './client-headers.ts';

export function timerDuration(value: unknown, name: string): number {
  if (typeof value !== 'number') throw invalidArgType(name, 'of type number', value);
  if (!(value >= 0) || !Number.isFinite(value)) {
    throw outOfRange(name, 'a non-negative finite number', value);
  }
  return value;
}

export function socketRefusal(member: string, hint: string): NotImplementedError {
  return new NotImplementedError(`http.ClientRequest.${member}`, hint);
}

/** Chromium and undici connect with TCP_NODELAY on; Nagle cannot be turned back on. */
export function assertNoDelay(member: string, noDelay: unknown): void {
  if (noDelay === undefined || noDelay) return;
  throw socketRefusal(
    member,
    'the browser/host fetch owns the connection and runs it with TCP_NODELAY; Nagle cannot be enabled',
  );
}

/**
 * TCP keep-alive is on in both transports; it cannot be turned off. The initial
 * delay stays the transport's (Chromium 45 s, undici 60 s): declared in compat.
 */
export function assertKeepAlive(member: string, enable: unknown): void {
  if (enable) return;
  throw socketRefusal(
    member,
    'the browser/host fetch owns the connection and keeps TCP keep-alive on; it cannot be disabled',
  );
}

/**
 * The host fetch's report that the server closed the connection (its FIN):
 * undici's `other side closed`. Chromium names no cause: its failure stays the
 * socket's `'error'` (compat `http.md`).
 */
export function closedByPeer(err: unknown): boolean {
  const cause = (err as { cause?: { code?: unknown; message?: unknown } } | null)?.cause;
  return cause?.code === 'UND_ERR_SOCKET' && cause.message === 'other side closed';
}

/**
 * The host fetch's connect failure (undici's `cause`): the socket's own error, the
 * one Node's socket emits — a system error (`connect ECONNREFUSED …`, `code`,
 * `syscall`) or the TLS handshake's (`UNABLE_TO_VERIFY_LEAF_SIGNATURE`,
 * `ERR_TLS_CERT_ALTNAME_INVALID`); undici's own (`UND_ERR_*`) is not a socket's.
 * Chromium names no cause (compat `http.md`).
 */
export function systemCause(err: unknown): Error | undefined {
  const cause = (err as { cause?: { code?: unknown; syscall?: unknown } } | null)?.cause;
  if (typeof cause?.code !== 'string') return undefined;
  return typeof cause.syscall === 'string' || !cause.code.startsWith('UND_ERR_')
    ? (cause as Error)
    : undefined;
}

/** A handle's completion: a later turn of the loop, after every tick queued now. */
export function loopTask(run: () => void): void {
  setTimeout(() => deferTask(run), 0);
}

/**
 * A handle's close callback: Node's close phase — after this turn's immediates, before
 * any timer. The guest's `setImmediate` where a runtime is loaded; else a loop task.
 */
function closePhase(run: () => void): void {
  const setImmediate = loadBuiltin('timers')?.setImmediate as
    | ((fn: () => void) => unknown)
    | undefined;
  if (setImmediate) setImmediate(() => deferTask(run));
  else loopTask(run);
}

export class ClientSocket extends EventEmitter {
  readonly remoteAddress: string | undefined = undefined;
  readonly remotePort: number | undefined = undefined;
  readonly localAddress: string | undefined = undefined;
  readonly localPort: number | undefined = undefined;
  /** The transport does not report its connect: no `'connect'` comes. */
  readonly connecting = false;
  readable = true;
  writable = true;
  destroyed = false;
  /** `_http_client.js`: the request already heard this socket's error. */
  _hadError = false;
  /** The `ClientRequest` this socket carries (`_http_client.js` `tickOnSocket`). */
  _httpMessage: EventEmitter | null = null;
  /** `net.Socket.timeout`: the idle timeout armed, ms. */
  timeout = 0;
  readonly #exchange = new AbortController();
  #timer: ReturnType<typeof setTimeout> | undefined;
  #error: Error | null = null;
  #onWritableEnd: (() => void) | null = null;

  /** Aborted when the socket is destroyed: the transport exchange's signal. */
  get signal(): AbortSignal {
    return this.#exchange.signal;
  }

  /** `net.Socket.setTimeout`: `'timeout'` after `msecs` without activity; 0 disables. */
  setTimeout(msecs: unknown, callback?: () => void): this {
    this.timeout = timerDuration(msecs, 'msecs');
    if (callback) {
      if (this.timeout === 0) this.removeListener('timeout', callback);
      else this.once('timeout', callback);
    }
    this.activity();
    return this;
  }

  setNoDelay(noDelay?: unknown): this {
    assertNoDelay('socket.setNoDelay', noDelay);
    return this;
  }

  setKeepAlive(enable?: unknown, _initialDelay?: unknown): this {
    assertKeepAlive('socket.setKeepAlive', enable);
    return this;
  }

  /**
   * `net.Socket.destroy`: aborts the exchange; `'error'` (with `err`) on the
   * next tick, `'close'` when the handle has closed: a later task.
   */
  destroy(err?: Error): this {
    if (this.destroyed) return this;
    this.destroyed = true;
    this.readable = false;
    this.writable = false;
    this.#clear();
    this.#exchange.abort();
    if (err) {
      this.#error = err;
      deferTick(() => this.emit('error', err));
    }
    closePhase(() => this.emit('close', err !== undefined));
    return this;
  }

  /** `net.Socket.destroySoon`: the writable side (the request body) ends, then the socket closes. */
  destroySoon(): void {
    if (this.destroyed) return;
    if (this.writable) {
      this.writable = false;
      this.#onWritableEnd?.();
    }
    deferTask(() => this.destroy());
  }

  /** The request body's end, which `destroySoon` performs. */
  onWritableEnd(end: () => void): void {
    this.#onWritableEnd = end;
  }

  /**
   * The peer ended the connection (its FIN): `'end'`; then, as a `net.Socket`
   * without `allowHalfOpen`, this side ends too and the socket closes.
   */
  peerEnded(): void {
    if (this.destroyed || !this.readable) return;
    this.readable = false;
    this.emit('end');
    this.destroySoon();
  }

  /**
   * `stream.finished(socket, cb)` on a destroyed socket: `cb` on the next tick
   * with its error (a premature close, which callers drop, as `null`). Not at
   * its `'close'`: Node's response `'close'` precedes the socket's (matrix
   * cells `mid-body/res.destroy()`).
   */
  finished(cb: (err: Error | null) => void): void {
    deferTick(() => cb(this.#error));
  }

  /** Bytes moved for the request: restart the idle timer. */
  activity(): void {
    this.#clear();
    if (this.timeout === 0 || this.destroyed) return;
    this.#timer = setTimeout(() => {
      this.#timer = undefined;
      this.emit('timeout');
    }, this.timeout);
  }

  #clear(): void {
    if (this.#timer !== undefined) clearTimeout(this.#timer);
    this.#timer = undefined;
  }
}
