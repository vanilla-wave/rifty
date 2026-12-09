/**
 * The socket a client `ClientRequest` reports (`'socket'`, `req.socket`,
 * `res.socket`). No TCP socket is the guest's: the transport (port registry,
 * host `fetch`) owns the connection. What is real here: the idle timer
 * (`setTimeout`, re-armed by body chunks either way), `destroy` (destroys the
 * request), and the TCP options the transports already hold. Its addresses are
 * not known to rifty: `undefined` (compat `http.md`).
 */
import { EventEmitter, NotImplementedError, deferTask } from '@riftydev/io';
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

export class ClientSocket extends EventEmitter {
  readonly remoteAddress: string | undefined = undefined;
  readonly remotePort: number | undefined = undefined;
  readonly localAddress: string | undefined = undefined;
  readonly localPort: number | undefined = undefined;
  readonly connecting = false;
  readable = true;
  writable = true;
  destroyed = false;
  readonly #onDestroy: (err?: Error) => void;
  #timeoutMs = 0;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #released = false;

  /** `onDestroy`: the request this socket carries is destroyed with it. */
  constructor(onDestroy: (err?: Error) => void) {
    super();
    this.#onDestroy = onDestroy;
  }

  /** Node `socket.setTimeout`: `'timeout'` after `msecs` without activity; 0 disables. */
  setTimeout(msecs: unknown, callback?: () => void): this {
    this.#timeoutMs = timerDuration(msecs, 'msecs');
    if (callback) {
      if (this.#timeoutMs === 0) this.removeListener('timeout', callback);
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

  destroy(err?: Error): this {
    if (this.destroyed) return this;
    this.destroyed = true;
    this.readable = false;
    this.writable = false;
    this.#clear();
    this.#onDestroy(err);
    // Node: the handle's close callback.
    deferTask(() => this.emit('close', err !== undefined));
    return this;
  }

  /** Bytes moved for the request: restart the idle timer. */
  activity(): void {
    this.#clear();
    if (this.#timeoutMs === 0 || this.destroyed || this.#released) return;
    this.#timer = setTimeout(() => {
      this.#timer = undefined;
      this.emit('timeout');
    }, this.#timeoutMs);
  }

  /** The request is done with the connection: no more idle timeouts for it. */
  release(): void {
    this.#released = true;
    this.#clear();
  }

  #clear(): void {
    if (this.#timer !== undefined) clearTimeout(this.#timer);
    this.#timer = undefined;
  }
}
