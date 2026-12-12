/**
 * The connection's teardown, transcribed from Node v24.16.0 `lib/_http_client.js`
 * (line cited beside each function): one socket drives its request and response.
 * The socket is `client-socket.ts` (a transport exchange); what differs from
 * Node's parser is named where it happens.
 */
import { deferTick } from '@riftydev/io';
import type { ClientRequest } from './client-request.ts';
import { type ClientSocket, loopTask } from './client-socket.ts';
import type { IncomingMessageFromFetch } from './request.ts';

/** Node's `kError`: the error the request was destroyed with. */
export const kError = Symbol('kError');
/** The request's agent's `options.timeout` (`_http_client.js:972`). */
export const kAgentTimeout = Symbol('kAgentTimeout');
/**
 * rifty: a request an agent carries — its own target and its transport exchange,
 * which the base `createConnection` hands out (`agent.ts`). A `refusal` is the
 * exchange's connect error: the options Node would connect with that the transport cannot apply.
 */
export interface TransportExchange {
  readonly readEnv: (() => Record<string, string | undefined>) | undefined;
  readonly host: string;
  readonly port: number;
  mint(
    timeout: number | undefined,
    refusal: Error | undefined,
    tls: boolean,
  ): { socket: ClientSocket; refusal: Error | undefined };
}
export const transportExchange: WeakMap<object, TransportExchange> = /* @__PURE__ */ new WeakMap();

/** Node `ConnResetException`. */
export function connResetException(message: string): Error {
  return Object.assign(new Error(message), { code: 'ECONNRESET' });
}

function requestOf(socket: ClientSocket): ClientRequest {
  return socket._httpMessage as ClientRequest;
}

/** `_http_client.js:539` */
export function socketCloseListener(this: ClientSocket): void {
  const req = requestOf(this);
  const res = req.res;
  req.destroyed = true;
  if (res) {
    // Socket closed before we emitted 'end'.
    if (!res.complete) res.destroy(connResetException('aborted'));
    req._closed = true;
    req.emit('close');
    if (!res.aborted && res.readable && !res._readableState.ended) res.push(null);
  } else {
    if (!this._hadError) {
      // The socket closed before a response: the error is the request's.
      this._hadError = true;
      req.emit('error', connResetException('socket hang up'));
    }
    req._closed = true;
    req.emit('close');
  }
  // That output was never written.
  req.outputData.length = 0;
}

/** `_http_client.js:584` */
export function socketErrorListener(this: ClientSocket, err: unknown): void {
  const req = this._httpMessage as ClientRequest | null;
  if (req) {
    // Errors that fire later must not reach the request twice.
    this._hadError = true;
    req.emit('error', err);
  }
  this.removeListener('end', socketOnEnd);
  this.destroy();
}

/** `_http_client.js:608`: the transport's body broke off (`peerEnded`). */
export function socketOnEnd(this: ClientSocket): void {
  const req = requestOf(this);
  if (!req.res && !this._hadError) {
    this._hadError = true;
    req.emit('error', connResetException('socket hang up'));
  }
  this.destroy();
}

/**
 * `_http_client.js:704` (`parserOnIncomingClient`), from the response's head.
 * fetch surfaces no 1xx and no second response; an upgrade is the transport's.
 */
export function parserOnIncomingClient(
  socket: ClientSocket,
  res: IncomingMessageFromFetch,
  shouldKeepAlive: boolean,
): void {
  const req = requestOf(socket);
  // The server must answer keep-alive for the connection to stay.
  if (req.shouldKeepAlive && !shouldKeepAlive) req.shouldKeepAlive = false;
  req.res = res;
  res.req = req;
  // Our listeners first: they guarantee the socket's cleanup.
  res.on('end', responseOnEnd);
  req.on('finish', requestOnFinish);
  socket.on('timeout', responseOnTimeout);
  // No 'response' listener: nobody can read the body, so it is dumped.
  if (req.aborted || !req.emit('response', res)) res._dump();
}

/**
 * `_http_client.js:681` (`socketOnData`, the message complete): the parser
 * leaves the socket. A connection not kept alive is the server's to close: its
 * FIN is a later read than the body (`net.Socket` then ends and closes).
 */
export function responseComplete(socket: ClientSocket): void {
  socket.removeListener('end', socketOnEnd);
  if (!requestOf(socket).shouldKeepAlive) loopTask(() => socket.peerEnded());
}

/** `_http_client.js:813` */
function responseKeepAlive(req: ClientRequest): void {
  const socket = req.socket as ClientSocket;
  if (req.timeoutCb) {
    socket.setTimeout(0, req.timeoutCb);
    req.timeoutCb = null;
  }
  socket.removeListener('close', socketCloseListener);
  socket.removeListener('error', socketErrorListener);
  socket.removeListener('end', socketOnEnd);
  // Free the socket after the user's 'end' handlers ran.
  deferTick(() => emitFreeNT(req));
  req.destroyed = true;
  // Detach the socket: destroying the response must not destroy a freed socket.
  if (req.res) req.res.socket = null;
}

/** `_http_client.js:844` */
function responseOnEnd(this: IncomingMessageFromFetch): void {
  const req = this.req as ClientRequest;
  const socket = req.socket as ClientSocket;
  if (req.timeoutCb) socket.removeListener('timeout', emitRequestTimeout);
  socket.removeListener('timeout', responseOnTimeout);
  req._ended = true;
  if (!req.shouldKeepAlive) {
    if (socket.writable) socket.destroySoon();
  } else if (req.writableFinished && !this.aborted) {
    responseKeepAlive(req);
  }
}

/** `_http_client.js:878` */
function responseOnTimeout(this: ClientSocket): void {
  const req = this._httpMessage as ClientRequest | null;
  req?.res?.emit('timeout');
}

/** `_http_client.js:888`: the response ended before the request finished writing. */
function requestOnFinish(this: ClientRequest): void {
  if (this.shouldKeepAlive && this._ended && !this.destroyed) responseKeepAlive(this);
}

/** `_http_client.js:899`. The agent's `'free'` handler: the socket leaves the request. */
function emitFreeNT(req: ClientRequest): void {
  req._closed = true;
  req.emit('close');
  const socket = req.socket;
  if (socket) {
    socket.emit('free');
    // Pooled by the transport: no timer of this request stays on it.
    socket._httpMessage = null;
    socket.setTimeout(0);
  }
}

/** `_http_client.js:907` */
function tickOnSocket(req: ClientRequest, socket: ClientSocket): void {
  req.socket = socket;
  socket._httpMessage = req;
  socket.on('end', socketOnEnd);
  socket.on('close', socketCloseListener);
  if (req.timeout !== undefined || req[kAgentTimeout]) listenSocketTimeout(req);
  req.emit('socket', socket);
}

/** `_http_client.js:945` */
function emitRequestTimeout(this: ClientSocket): void {
  const req = this._httpMessage;
  if (req) req.emit('timeout');
}

/** `_http_client.js:952` */
export function listenSocketTimeout(req: ClientRequest): void {
  if (req.timeoutCb) return;
  // Kept so it is cleaned up when the request ends.
  req.timeoutCb = emitRequestTimeout;
  if (req.socket) req.socket.once('timeout', emitRequestTimeout);
  else req.on('socket', (socket) => (socket as ClientSocket).once('timeout', emitRequestTimeout));
}

/** `_http_client.js:968` (`onSocket`): the socket is the request's from construction. */
export function onSocket(req: ClientRequest, socket: ClientSocket): void {
  socket._httpMessage = req;
  socket.on('error', socketErrorListener);
  deferTick(() => onSocketNT(req, socket));
}

/** `_http_client.js:981` */
function onSocketNT(req: ClientRequest, socket: ClientSocket): void {
  if (!req.destroyed) {
    tickOnSocket(req, socket);
    req._flush();
    return;
  }
  const destroy = (error: Error | null | undefined): void => {
    let err = error;
    if (!req.aborted && !err) err = connResetException('socket hang up');
    if (err && !socket._hadError) req.emit('error', err);
    req._closed = true;
    req.emit('close');
  };
  if (!socket.destroyed) {
    // `req.agent` is always set in rifty: the agent takes the unused socket back.
    socket.emit('free');
    socket.removeListener('error', socketErrorListener);
    socket._httpMessage = null;
    socket.setTimeout(0);
    destroy(req[kError]);
    return;
  }
  socket.destroy(req[kError]);
  socket.finished((er) => destroy(er ?? req[kError]));
}
