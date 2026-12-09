/**
 * HTTP `Server` over the port registry: registers a handler that builds
 * `IncomingMessage` + streaming `ServerResponse` for each request and returns
 * the response (a fetch `Response` whose body is the streaming
 * `ReadableStream` written by user code). Also the WebSocket upgrade halves
 * the client (`client.ts`) opens.
 *
 * Scope: registry realm-local per Worker; sibling loopback uses the per-port
 * preview `BroadcastChannel` (`cross-realm/preview-port.ts`, ADR-0180).
 */

import {
  Buffer,
  EventEmitter,
  NotImplementedError,
  openHostBroadcastChannel,
  unpooledFromString,
} from '@riftydev/io';
import { claimPort, releasePort } from '../cross-realm/port-claim.ts';
import {
  addrInUseError,
  allocateEphemeralPort,
  isPortBound,
  portRegistrationOwner,
  registerPort,
  unregisterPort,
} from '../registry.ts';
import { type AddressInfo, createVirtualAddressInfo } from '../server-address.ts';
import { channelNameFor, portChannelNameFor, portChannelNameForPort } from '../ws/channel.ts';
import type { WsMessage } from '../ws/in-process.ts';
import { IncomingMessage } from './request.ts';
import { ServerResponse } from './response.ts';
import {
  type WebSocketBridgeFrame,
  WebSocketClientSocket,
  WebSocketUpgradeSocket,
  createWebSocketAccept,
  createWebSocketKey,
  createWebSocketUpgradeHeaders,
} from './upgrade-socket.ts';

/**
 * Subset of Node's `net.ListenOptions` accepted by {@link HttpServer.listen}.
 * Only `port` is honoured; `host` is ignored (rifty is loopback-only — see
 * `request.ts`), and `backlog`/`exclusive` are accepted-but-unused for
 * Node-shape parity.
 */
export interface ListenOptions {
  port?: number;
  host?: string;
  backlog?: number;
  exclusive?: boolean;
}

export type RequestListener = (req: IncomingMessage, res: ServerResponse) => void;

export type ServerOptions = Record<string, unknown>;

export function assertSupportedServerOptions(options: ServerOptions | undefined): void {
  if (options === undefined) return;
  const unsupported = Object.keys(options);
  if (unsupported.length === 0) return;
  throw new NotImplementedError(
    `http.createServer.options.${unsupported[0]}`,
    'non-empty ServerOptions are not implemented',
  );
}

export class HttpServer extends EventEmitter {
  private boundAddress: AddressInfo | null = null;
  private pendingPort: number | null = null;
  private readonly handler: RequestListener;
  private readonly upgradeChannels: BroadcastChannel[] = [];
  private readonly upgradeSockets: Map<string, WebSocketUpgradeSocket> = new Map();

  constructor(handler: RequestListener = () => {}) {
    super();
    this.handler = handler;
  }

  /**
   * Bind the server to a port and register it in the port registry.
   *
   * Accepts Node's two principal `Server.listen` shapes:
   *   - bare number: `listen(port, hostnameOrCb?, cb?)`
   *   - options object: `listen({ port, host }, cb?)`
   *
   * The options form is required by `@effect/platform-node`'s
   * `NodeHttpServer.layer`, which always calls `listen({ port, host }, cb)`.
   * Both forms extract a numeric port; `host` is ignored (loopback-only).
   *
   * TODO(backlog: net/http-listen-options-overload)
   */
  listen(
    port: number,
    hostnameOrCb?: string | (() => void),
    backlogOrCb?: number | (() => void),
    cb?: () => void,
  ): this;
  listen(options: ListenOptions, cb?: () => void): this;
  listen(portOrOptions: number | ListenOptions, ...rest: unknown[]): this {
    const requested = typeof portOrOptions === 'number' ? portOrOptions : (portOrOptions.port ?? 0);
    // Node ignores positional host/backlog here (loopback-only). The callback is
    // the LAST function argument in any overload shape — including the 4-arg
    // `listen(port, host, backlog, cb)` that npm `ws` { port } mode uses.
    const callback = rest.filter((arg) => typeof arg === 'function').pop() as
      | (() => void)
      | undefined;
    // Port already bound in this realm → Node emits an async `'error'` EADDRINUSE
    // (NOT a sync throw): the server is returned, `'listening'` never fires, and an
    // unhandled `'error'` on an EventEmitter throws (faithful, ADR-0157 review C3).
    // Port 0 means "ephemeral / any free port" in Node, so it never collides — the
    // occupancy check is skipped for it.
    if (requested !== 0 && isPortBound(requested)) {
      queueMicrotask(() => this.emit('error', addrInUseError('127.0.0.1', requested)));
      return this;
    }
    // `listen(0)` allocates a virtual ephemeral registry port exposed by `address()`.
    const register = (port: number): void => {
      this.boundAddress = createVirtualAddressInfo(port);
      const handler = (request: Request) => {
        if (isWebSocketUpgradeRequest(request)) {
          return new Response('WebSocket upgrade requires the rifty WebSocket bridge transport', {
            status: 400,
            statusText: 'Bad Request',
            headers: { 'content-type': 'text/plain' },
          });
        }
        const req = new IncomingMessage(request);
        const res = new ServerResponse();
        this.handler(req, res);
        this.emit('request', req, res);
        return res.toResponse();
      };
      registerPort(port, handler, portRegistrationOwner(this));
      this.listenForWebSocketUpgrades(port);
    };
    const port = requested === 0 ? allocateEphemeralPort() : requested;
    if (requested === 0) {
      register(port);
      queueMicrotask(() => {
        this.emit('listening');
        callback?.();
      });
      return this;
    }
    this.pendingPort = port;
    void claimPort(port).then((won) => {
      if (this.pendingPort !== port) {
        if (won) releasePort(port);
        return;
      }
      this.pendingPort = null;
      if (won) {
        register(port);
        this.emit('listening');
        callback?.();
      } else {
        this.emit('error', addrInUseError('127.0.0.1', port));
      }
    });
    return this;
  }

  address(): AddressInfo | null {
    return this.boundAddress === null ? null : { ...this.boundAddress };
  }

  close(cb?: () => void): this {
    if (this.boundAddress !== null) {
      releasePort(this.boundAddress.port); // stop answering cross-realm claims (ADR-0186 D4)
      unregisterPort(this.boundAddress.port);
      this.boundAddress = null;
    }
    this.pendingPort = null;
    for (const socket of this.upgradeSockets.values()) socket.destroy();
    this.upgradeSockets.clear();
    for (const channel of this.upgradeChannels) {
      channel.removeEventListener('message', this.onWebSocketBridgeMessage);
      channel.close();
    }
    this.upgradeChannels.length = 0;
    queueMicrotask(() => {
      this.emit('close');
      cb?.();
    });
    return this;
  }

  private listenForWebSocketUpgrades(port: number): void {
    if (typeof BroadcastChannel === 'undefined') return;
    const channel = openHostBroadcastChannel(portChannelNameForPort(port));
    channel.addEventListener('message', this.onWebSocketBridgeMessage);
    this.upgradeChannels.push(channel);
  }

  private onWebSocketBridgeMessage = (event: MessageEvent): void => {
    const frame = event.data as WebSocketBridgeFrame;
    const channel = this.upgradeChannels.find((candidate) => candidate === event.currentTarget);
    if (!channel || this.boundAddress === null) return;
    if (frame.type === 'open') {
      this.acceptUpgradeOpenFrame(channel, frame);
      return;
    }
    const socket = this.upgradeSockets.get(frame.cid);
    if (!socket) return;
    if (frame.type === 'msg' && frame.data !== undefined) {
      socket._receiveBridgeMessage(frame.data, frame.opcode);
      return;
    }
    if (frame.type === 'close' && frame.from === 'client') {
      socket._receiveBridgeClose(frame.code ?? 1000, frame.reason ?? '');
    }
  };

  private acceptUpgradeOpenFrame(channel: BroadcastChannel, frame: WebSocketBridgeFrame): void {
    if (this.boundAddress === null) return;
    if (this.listenerCount('upgrade') === 0) return;
    if (frame.url === undefined) return;
    let url: URL;
    try {
      url = new URL(frame.url);
    } catch {
      channel.postMessage({
        type: 'close',
        cid: frame.cid,
        code: 1006,
        reason: 'invalid websocket url',
        from: 'server',
      } satisfies WebSocketBridgeFrame);
      return;
    }
    // Port channel owns remapped guest intent; consumer validates path/protocols (ADR-0189).
    if (url.protocol !== 'ws:' && url.protocol !== 'wss:') {
      return;
    }
    const key = isValidWebSocketKey(frame.key) ? frame.key : createWebSocketKey();
    const protocols = normaliseProtocols(frame.protocols);
    const socket = new WebSocketUpgradeSocket({
      cid: frame.cid,
      url: frame.url,
      protocols,
      encrypted: url.protocol === 'wss:',
      sendBridgeFrame: (reply) => channel.postMessage(reply),
    });
    socket._setRequestKey(key);
    this.upgradeSockets.set(frame.cid, socket);
    socket.once('close', () => this.upgradeSockets.delete(frame.cid));
    const req = new IncomingMessage({
      method: 'GET',
      url: `http://${url.host}${url.pathname}${url.search}`,
      headers: createWebSocketUpgradeHeaders({
        host: url.host,
        ...(typeof frame.origin === 'string' ? { origin: frame.origin } : {}),
        key,
        protocols,
      }),
      body: null,
      socket,
    });
    this.emit('upgrade', req, socket, Buffer.alloc(0));
  }
}

export function createServer(handler?: RequestListener): HttpServer;
export function createServer(options: ServerOptions, handler?: RequestListener): HttpServer;
export function createServer(
  optionsOrHandler?: ServerOptions | RequestListener,
  maybeHandler?: RequestListener,
): HttpServer {
  const handler = typeof optionsOrHandler === 'function' ? optionsOrHandler : maybeHandler;
  if (typeof optionsOrHandler !== 'function') assertSupportedServerOptions(optionsOrHandler);
  return new HttpServer(handler);
}

export function connRefusedError(address: string, port: number): Error {
  return Object.assign(new Error(`connect ECONNREFUSED ${address}:${port}`), {
    code: 'ECONNREFUSED',
    errno: -111,
    syscall: 'connect',
    address,
    port,
  });
}

function normaliseProtocols(protocols: readonly string[] | undefined): readonly string[] {
  if (!protocols) return [];
  return protocols.filter((protocol) => typeof protocol === 'string' && protocol.length > 0);
}

function isWebSocketUpgradeRequest(request: Request): boolean {
  const upgrade = request.headers.get('upgrade');
  if (upgrade?.toLowerCase() !== 'websocket') return false;
  const connection = request.headers.get('connection');
  return connectionHasToken(connection, 'upgrade');
}

export function isWebSocketUpgradeHeaders(headers: Record<string, string>): boolean {
  return (
    headerValue(headers, 'upgrade')?.toLowerCase() === 'websocket' &&
    connectionHasToken(headerValue(headers, 'connection'), 'upgrade')
  );
}

function connectionHasToken(value: string | null | undefined, token: string): boolean {
  return value
    ? value
        .split(',')
        .map((part) => part.trim().toLowerCase())
        .includes(token)
    : false;
}

export function openWebSocketClientUpgrade(opts: {
  readonly url: string;
  readonly headers: Record<string, string>;
  readonly port: number;
  readonly emitter: EventEmitter;
  readonly isAborted: () => boolean;
}): { readonly socket: WebSocketClientSocket; readonly cleanup: () => void } {
  const wsUrl = toWebSocketUrl(opts.url);
  const cid = `http-ws-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const key = headerValue(opts.headers, 'sec-websocket-key');
  if (!isValidWebSocketKey(key)) {
    throw new Error('WebSocket client upgrade missing a valid Sec-WebSocket-Key header');
  }
  const protocols = splitHeaderList(headerValue(opts.headers, 'sec-websocket-protocol'));
  const origin = headerValue(opts.headers, 'origin');
  const channels = [...new Set([channelNameFor(wsUrl), portChannelNameFor(wsUrl)])].map((name) =>
    openHostBroadcastChannel(name),
  );
  let activeChannel: BroadcastChannel | null = null;
  let opened = false;
  let closed = false;
  const connectTimer = setTimeout(() => {
    if (opened || opts.isAborted()) return;
    cleanup();
    opts.emitter.emit('error', connRefusedError('127.0.0.1', opts.port));
  }, 1000);

  const post = (frame: WebSocketBridgeFrame): void => {
    const targets = activeChannel ? [activeChannel] : channels;
    for (const channel of targets) channel.postMessage(frame);
  };
  const socket = new WebSocketClientSocket({ cid, sendBridgeFrame: post });

  const cleanup = (): void => {
    if (closed) return;
    closed = true;
    clearTimeout(connectTimer);
    for (const channel of channels) {
      channel.removeEventListener('message', onMessage);
      channel.close();
    }
  };

  const closeInactiveChannels = (): void => {
    for (const channel of channels) {
      if (channel === activeChannel) continue;
      channel.removeEventListener('message', onMessage);
      channel.close();
    }
  };

  const onMessage = (event: MessageEvent): void => {
    const frame = event.data as WebSocketBridgeFrame;
    if (!frame || frame.cid !== cid || opts.isAborted()) return;
    if (frame.type === 'open-ack' && !opened) {
      opened = true;
      clearTimeout(connectTimer);
      activeChannel =
        channels.find((channel) => channel === event.currentTarget) ??
        activeChannel ??
        channels[0] ??
        null;
      closeInactiveChannels();
      const responseHeaders: Record<string, string> = {
        connection: 'Upgrade',
        upgrade: 'websocket',
        'sec-websocket-accept': createWebSocketAccept(key),
      };
      if (frame.protocol) responseHeaders['sec-websocket-protocol'] = frame.protocol;
      opts.emitter.emit(
        'upgrade',
        {
          statusCode: 101,
          statusMessage: 'Switching Protocols',
          headers: responseHeaders,
        },
        socket,
        Buffer.alloc(0),
      );
      return;
    }
    if (frame.type === 'msg' && opened && frame.data !== undefined) {
      socket._receiveBridgeMessage(frame.data, frame.opcode);
      return;
    }
    if (frame.type === 'close' && frame.from === 'server') {
      if (!opened) {
        cleanup();
        opts.emitter.emit('error', new Error(frame.reason || 'websocket upgrade rejected'));
        return;
      }
      socket._receiveBridgeClose(frame.code ?? 1000, frame.reason ?? '');
      cleanup();
    }
  };

  for (const channel of channels) channel.addEventListener('message', onMessage);
  post({
    type: 'open',
    cid,
    url: wsUrl,
    ...(origin === undefined ? {} : { origin }),
    key,
    protocols,
  });
  socket.once('close', cleanup);
  return { socket, cleanup };
}

export function openNativeWebSocketClientUpgrade(opts: {
  readonly url: string;
  readonly headers: Record<string, string>;
  readonly emitter: EventEmitter;
  readonly isAborted: () => boolean;
}): { readonly socket: WebSocketClientSocket; readonly cleanup: () => void } {
  if (typeof WebSocket === 'undefined') {
    throw new NotImplementedError(
      'net.websocket.native-client',
      'external WebSocket egress requires the browser/worker WebSocket primitive',
    );
  }
  const wsUrl = toWebSocketUrl(opts.url);
  const key = headerValue(opts.headers, 'sec-websocket-key');
  if (!isValidWebSocketKey(key)) {
    throw new Error('WebSocket client upgrade missing a valid Sec-WebSocket-Key header');
  }
  const protocols = splitHeaderList(headerValue(opts.headers, 'sec-websocket-protocol'));
  const cid = `http-native-ws-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  let opened = false;
  let closed = false;
  const native = new WebSocket(wsUrl, [...protocols]);
  native.binaryType = 'arraybuffer';

  const sendNative = (frame: WebSocketBridgeFrame): void => {
    if (closed) return;
    if (frame.type === 'msg') {
      if (frame.opcode === 0x9 || frame.opcode === 0xa) {
        const err = new NotImplementedError(
          'net.websocket.native-client-control-frame',
          'browser WebSocket egress cannot originate ping/pong control frames',
        );
        queueMicrotask(() => socket.destroy(err));
        return;
      }
      if (native.readyState !== WebSocket.OPEN) return;
      if (frame.data !== undefined) native.send(toNativeWebSocketPayload(frame.data));
      return;
    }
    if (frame.type === 'close' && frame.from === 'client') {
      try {
        if (frame.code === undefined || frame.code === 1005 || frame.code === 1006) {
          native.close();
        } else {
          native.close(frame.code, frame.reason ?? '');
        }
      } catch (err) {
        queueMicrotask(() => socket.destroy(err as Error));
      }
    }
  };
  const socket = new WebSocketClientSocket({ cid, sendBridgeFrame: sendNative });

  const cleanup = (): void => {
    if (closed) return;
    closed = true;
    native.removeEventListener('open', onOpen);
    native.removeEventListener('message', onMessage);
    native.removeEventListener('close', onClose);
    native.removeEventListener('error', onError);
    if (native.readyState === WebSocket.CONNECTING || native.readyState === WebSocket.OPEN) {
      try {
        native.close();
      } catch {
        /* already closing/closed */
      }
    }
  };

  const onOpen = (): void => {
    if (opts.isAborted()) {
      cleanup();
      return;
    }
    opened = true;
    const responseHeaders: Record<string, string> = {
      connection: 'Upgrade',
      upgrade: 'websocket',
      'sec-websocket-accept': createWebSocketAccept(key),
    };
    if (native.protocol) responseHeaders['sec-websocket-protocol'] = native.protocol;
    opts.emitter.emit(
      'upgrade',
      {
        statusCode: 101,
        statusMessage: 'Switching Protocols',
        headers: responseHeaders,
      },
      socket,
      Buffer.alloc(0),
    );
  };

  const onMessage = (event: MessageEvent): void => {
    if (opts.isAborted()) return;
    void normaliseNativeWebSocketMessage(event.data).then(
      (data) => socket._receiveBridgeMessage(data),
      (err) => socket.destroy(err as Error),
    );
  };

  const onClose = (event: CloseEvent): void => {
    socket._receiveBridgeClose(event.code, event.reason);
    cleanup();
  };

  const onError = (): void => {
    const err = new Error('WebSocket connection failed');
    if (!opened) {
      cleanup();
      opts.emitter.emit('error', err);
      return;
    }
    socket.destroy(err);
  };

  native.addEventListener('open', onOpen);
  native.addEventListener('message', onMessage);
  native.addEventListener('close', onClose);
  native.addEventListener('error', onError);
  socket.once('close', cleanup);
  return { socket, cleanup };
}

function toNativeWebSocketPayload(data: WsMessage): string | ArrayBuffer {
  if (typeof data === 'string') return data;
  if (data instanceof ArrayBuffer) return data;
  return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
}

async function normaliseNativeWebSocketMessage(data: unknown): Promise<WsMessage> {
  if (typeof data === 'string' || data instanceof ArrayBuffer || ArrayBuffer.isView(data)) {
    return data as WsMessage;
  }
  if (typeof Blob !== 'undefined' && data instanceof Blob) {
    return await data.arrayBuffer();
  }
  return String(data);
}

function toWebSocketUrl(url: string): string {
  const parsed = new URL(url);
  parsed.protocol = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
  return parsed.href;
}

function headerValue(headers: Record<string, string>, name: string): string | undefined {
  const lower = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === lower) return value;
  }
  return undefined;
}

function splitHeaderList(value: string | undefined): readonly string[] {
  if (!value) return [];
  return value
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

function isValidWebSocketKey(key: string | undefined): key is string {
  if (!key) return false;
  try {
    return unpooledFromString(key, 'base64').byteLength === 16;
  } catch {
    return false;
  }
}
