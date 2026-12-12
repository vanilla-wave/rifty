/**
 * `node:http.Agent`, transcribed from Node v24.16.0 `lib/_http_agent.js` (line
 * cited beside each function; ADR-0600). A request it carries rides rifty's
 * transport. Its methods run by ordinary dispatch, a subclass's too; only the
 * base `createConnection` decides, on the options Node would connect with
 * (`connect-options.ts`): it hands out the request's own exchange. Each
 * deviation is marked `rifty:`.
 */
import { EventEmitter, NotImplementedError, loadBuiltin } from '@riftydev/io';
import { isIP } from '../ip-address.ts';
import { getHandler } from '../registry.ts';
import { type TransportExchange, transportExchange } from './client-connection.ts';
import { invalidArgType, outOfRange } from './client-headers.ts';
import { loopTask } from './client-socket.ts';
import { connectRefusal } from './connect-options.ts';
import { isLoopbackHost } from './loopback.ts';
import {
  type ProxyConfig,
  checkShouldUseProxy,
  kProxyConfig,
  parseProxyConfigFromEnv,
} from './proxy-config.ts';

type Options = Record<string, unknown>;
const kRequestOptions = Symbol('requestOptions');
type Sockets = Record<string, AgentSocket[]>;

/** The socket side the agent touches (`client-socket.ts`, or a guest's passed in). */
export interface AgentSocket extends EventEmitter {
  writable: boolean;
  timeout: number;
  _httpMessage: AgentRequest | null;
  destroy(err?: Error): unknown;
  setTimeout(ms: number): unknown;
  setKeepAlive(enable: boolean, delay: number): unknown;
  /** A `net.Socket`'s; a transport exchange has no handle to unref. */
  unref?(): unknown;
  ref?(): unknown;
}

/** The request side the agent touches (`ClientRequest`). */
export interface AgentRequest {
  timeout?: number;
  reusedSocket: boolean;
  shouldKeepAlive: boolean;
  res?: { headers: Record<string, unknown> } | null;
  getHeader(name: string): unknown;
  onSocket(socket: AgentSocket | undefined, err?: Error): void;
  [kRequestOptions]?: Options | undefined;
}

type Callback = (err: Error | null, s?: AgentSocket) => void;

export interface AgentInstance extends EventEmitter {
  [kProxyConfig]?: ProxyConfig | null;
  options: Options;
  defaultPort: number;
  protocol: string;
  requests: Record<string, AgentRequest[]>;
  sockets: Sockets;
  freeSockets: Sockets;
  keepAliveMsecs: number;
  keepAlive: boolean;
  maxSockets: number;
  maxFreeSockets: number;
  scheduling: string;
  maxTotalSockets: number;
  totalSocketCount: number;
  agentKeepAliveTimeoutBuffer: number;
  getName(options?: Options): string;
  addRequest(req: AgentRequest, options: Options | string, port?: unknown, local?: unknown): void;
  createSocket(req: AgentRequest, options: Options, cb: Callback): void;
  createConnection(...args: unknown[]): object | undefined;
  removeSocket(s: AgentSocket, options: Options): void;
  keepSocketAlive(socket: AgentSocket): boolean;
  reuseSocket(socket: AgentSocket, req: AgentRequest): void;
  destroy(): void;
}

export interface AgentConstructor {
  new (options?: Options): AgentInstance;
  (options?: Options): AgentInstance;
  readonly prototype: AgentInstance;
  defaultMaxSockets: number;
}

const kOnKeylog = Symbol('onkeylog');
type Keyed = AgentInstance & { [kOnKeylog]?: (this: AgentSocket, keylog: unknown) => void };

/** `_http_agent.js:83` */
function freeSocketErrorListener(this: AgentSocket): void {
  this.destroy();
  this.emit('agentRemove');
}

/** `_http_agent.js:209` */
function maybeEnableKeylog(this: Keyed, eventName: unknown): void {
  if (eventName !== 'keylog') return;
  this.removeListener('newListener', maybeEnableKeylog as never);
  const agent = this;
  this[kOnKeylog] = function onkeylog(keylog) {
    agent.emit('keylog', keylog, this);
  };
  const sockets = Object.values(this.sockets) as unknown as AgentSocket[];
  for (const s of sockets) s.on('keylog', this[kOnKeylog] as never);
}

/** `_http_agent.js:609` */
function setRequestSocket(agent: AgentInstance, req: AgentRequest, socket: AgentSocket): void {
  req.onSocket(socket);
  const agentTimeout = (agent.options.timeout as number) || 0;
  if (req.timeout === undefined || req.timeout === agentTimeout) return;
  socket.setTimeout(req.timeout);
}

/** `_http_agent.js:410` */
function normalizeServerName(options: Options, req: AgentRequest): void {
  if (!options.servername && options.servername !== '')
    options.servername = calculateServerName(options, req);
}

/** `_http_agent.js:415` */
function calculateServerName(options: Options, req: AgentRequest): unknown {
  let servername = options.host;
  const hostHeader = req.getHeader('host');
  if (hostHeader) {
    if (typeof hostHeader !== 'string')
      throw invalidArgType('options.headers.host', 'of type string', hostHeader);
    if (hostHeader[0] === '[') {
      const index = hostHeader.indexOf(']');
      servername = index === -1 ? hostHeader : hostHeader.substring(1, index);
    } else {
      servername = hostHeader.split(':', 1)[0];
    }
  }
  // Don't implicitly set invalid (IP) servernames.
  if (isIP(servername as string)) servername = '';
  return servername;
}

/** `_http_agent.js:443` */
function installListeners(agent: Keyed, s: AgentSocket, options: Options): void {
  function onFree(): void {
    agent.emit('free', s, options);
  }
  s.on('free', onFree);
  function onClose(): void {
    agent.totalSocketCount--;
    agent.removeSocket(s, options);
  }
  s.on('close', onClose);
  function onTimeout(): void {
    const sockets = agent.freeSockets;
    if (Object.keys(sockets).some((name) => sockets[name]?.includes(s))) s.destroy();
  }
  s.on('timeout', onTimeout);
  function onRemove(): void {
    agent.totalSocketCount--;
    agent.removeSocket(s, options);
    s.removeListener('close', onClose);
    s.removeListener('free', onFree);
    s.removeListener('timeout', onTimeout);
    s.removeListener('agentRemove', onRemove);
  }
  s.on('agentRemove', onRemove);
  if (agent[kOnKeylog]) s.on('keylog', agent[kOnKeylog] as never);
}

/** `validateOneOf(scheduling, 'scheduling', ['fifo', 'lifo'])` */
function validateScheduling(value: unknown): void {
  if (value === 'fifo' || value === 'lifo') return;
  // Node: `inspect(value)`; `util` is the guest's (a bare `@riftydev/net` has none).
  const inspect = loadBuiltin('util')?.inspect as ((v: unknown) => string) | undefined;
  const shown = inspect ? inspect(value) : typeof value === 'string' ? `'${value}'` : String(value);
  throw Object.assign(
    new TypeError(`The argument 'scheduling' must be one of: 'fifo', 'lifo'. Received ${shown}`),
    { code: 'ERR_INVALID_ARG_VALUE' },
  );
}

/** The request whose `createSocket` is running (`connectExchange`). */
let connecting: { exchange: TransportExchange; oncreate: Callback; created(): boolean } | undefined;

/**
 * The base `createConnection` (`net.createConnection`; an https agent's `tls.connect`).
 * rifty: the request's own transport exchange, on the options Node would connect
 * with; one the transport cannot carry is that exchange's connect error.
 */
export function connectExchange(agent: AgentInstance, args: unknown[], tls: boolean): object {
  const current = connecting;
  if (current === undefined) {
    throw new NotImplementedError(
      `${tls ? 'https' : 'http'}.Agent.createConnection`,
      'rifty has no socket layer: the base createConnection connects only the http.request whose createSocket runs it',
    );
  }
  const { exchange, oncreate } = current;
  let options = connectionOptions(args, tls);
  // internal/tls/wrap.js:1725: defaults precede even an own undefined.
  if (tls && exchange.readEnv?.().NODE_TLS_REJECT_UNAUTHORIZED === '0')
    options = { rejectUnauthorized: false, ...options };
  // `_http_agent.js:237`: a request the agent's `proxyEnv` proxies connects to the proxy.
  const unsupported =
    (!tls || (options.protocol || agent.protocol) === 'https:') &&
    checkShouldUseProxy(agent[kProxyConfig], options)
      ? new NotImplementedError(
          'http.Agent.proxyEnv',
          'the agent connects to its proxy; rifty has no socket to it',
        )
      : connectRefusal(
          options,
          exchange,
          tls,
          typeof args[0] === 'string' && options.path ? options : agent.options,
        );
  const { socket, refusal } = exchange.mint(
    options.timeout as number | undefined,
    unsupported,
    tls,
  );
  const listener = args.at(-1);
  // net.connect's listener and socket observers hear the same event. Non-proxied
  // https.js:367 calls tls.connect(options) without the agent's callback.
  const callback = !tls && typeof listener === 'function' && listener !== oncreate;
  if (callback) socket.once('connect', listener as never);
  if (refusal || callback || (!tls && isLoopbackHost(exchange.host))) {
    loopTask(() => {
      if (socket.destroyed) return;
      let error = refusal;
      if (!error) {
        if (isLoopbackHost(exchange.host) && getHandler(exchange.port)) {
          socket.emit('connect');
          return;
        }
        // A mere event observer can accompany an independent delayed oncreate.
        // Neither fetch nor the broker reports readiness before dispatch.
        if (!callback || current.created()) return;
        error = new NotImplementedError(
          'http.Agent.createConnection',
          'the transport cannot report a connection before the request is sent',
        );
      }
      // Let a subclass translate the error. Only bridge an otherwise unhandled refusal.
      if (!current.created() && socket.listenerCount('error') === 0)
        socket.once('error', oncreate as never);
      socket.destroy(error);
    });
  }
  return socket;
}

/** net.js normalizeArgs; https.js:326 additionally accepts (port, [host,] options). */
function connectionOptions(args: unknown[], tls: boolean): Options {
  const [first, second, third] = args;
  const object = (v: unknown): v is Options => v !== null && typeof v === 'object';
  if (object(first) && !tls) return first;
  if (!tls && typeof first === 'string' && !(Number(first) >= 0)) return { path: first };
  const options: Options = object(first)
    ? first
    : tls && object(second)
      ? { ...second }
      : tls && object(third)
        ? { ...third }
        : {};
  if (typeof first === 'number' || !tls) options.port = first;
  if (typeof second === 'string') options.host = second;
  return options;
}

function defineAgent(): AgentConstructor {
  /** `_http_agent.js:90` */
  function Agent(this: Keyed, options?: Options): AgentInstance | undefined {
    if (!(this instanceof Agent)) return new (Agent as unknown as AgentConstructor)(options);
    (EventEmitter as unknown as (this: AgentInstance) => void).call(this);
    this.options = { __proto__: null, ...options };
    this.defaultPort = (this.options.defaultPort as number) || 80;
    this.protocol = (this.options.protocol as string) || 'http:';
    if (this.options.noDelay === undefined) this.options.noDelay = true;
    // Don't confuse net and make it think that we're connecting to a pipe
    this.options.path = null;
    this.requests = { __proto__: null } as never;
    this.sockets = { __proto__: null } as never;
    this.freeSockets = { __proto__: null } as never;
    this.keepAliveMsecs = (this.options.keepAliveMsecs as number) || 1000;
    this.keepAlive = (this.options.keepAlive as boolean) || false;
    this.maxSockets = (this.options.maxSockets as number) || Agent.defaultMaxSockets;
    this.maxFreeSockets = (this.options.maxFreeSockets as number) || 256;
    this.scheduling = (this.options.scheduling as string) || 'lifo';
    this.maxTotalSockets = this.options.maxTotalSockets as number;
    this.totalSocketCount = 0;
    const buffer = this.options.agentKeepAliveTimeoutBuffer;
    this.agentKeepAliveTimeoutBuffer =
      typeof buffer === 'number' && buffer >= 0 && Number.isFinite(buffer) ? buffer : 1000;
    const proxyEnv = this.options.proxyEnv;
    if (typeof proxyEnv === 'object' && proxyEnv !== null) {
      this[kProxyConfig] = parseProxyConfigFromEnv(proxyEnv as Options, this.protocol);
    }
    validateScheduling(this.scheduling);
    if (this.maxTotalSockets === undefined) this.maxTotalSockets = Number.POSITIVE_INFINITY;
    else if (typeof this.maxTotalSockets !== 'number')
      throw invalidArgType('maxTotalSockets', 'of type number', this.maxTotalSockets);
    else if (!(this.maxTotalSockets >= 1))
      throw outOfRange('maxTotalSockets', '>= 1', this.maxTotalSockets);

    this.on('free', ((socket: AgentSocket, options: Options) => {
      const name = this.getName(options);
      if (!socket.writable) {
        socket.destroy();
        return;
      }
      const requests = this.requests[name];
      if (requests?.length) {
        // rifty: an exchange carries one request. A finished one leaves the books, and
        // `removeSocket` makes a fresh one for the queued request, which arrives here.
        if (socket._httpMessage) {
          socket.emit('agentRemove');
          return;
        }
        const req = requests.shift() as AgentRequest;
        setRequestSocket(this, req, socket);
        if (requests.length === 0) delete this.requests[name];
        return;
      }
      const req = socket._httpMessage;
      if (!req || !req.shouldKeepAlive || !this.keepAlive) {
        socket.destroy();
        return;
      }
      // rifty: no pool to keep it in (`keepSocketAlive` not asked): it leaves the books;
      // the transport keeps its own connection.
      socket.emit('agentRemove');
    }) as never);
    this.on('newListener', maybeEnableKeylog);
    return undefined;
  }
  Object.setPrototypeOf(Agent.prototype, EventEmitter.prototype);
  Object.setPrototypeOf(Agent, EventEmitter);
  const proto = Agent.prototype as AgentInstance;
  Agent.defaultMaxSockets = Number.POSITIVE_INFINITY;

  /** `_http_agent.js:231` → `net.createConnection`. */
  proto.createConnection = function createConnection(...args: unknown[]): object {
    return connectExchange(this, args, false);
  };

  /** `_http_agent.js:261` */
  proto.getName = function getName(options: Options = {}): string {
    let name = (options.host as string) || 'localhost';
    name += ':';
    if (options.port) name += options.port;
    name += ':';
    if (options.localAddress) name += options.localAddress;
    if (options.family === 4 || options.family === 6) name += `:${options.family}`;
    if (options.socketPath) name += `:${options.socketPath}`;
    return name;
  };

  /** `_http_agent.js:292`. rifty: `freeSockets` is never filled, so no reuse branch. */
  proto.addRequest = function addRequest(req, opts, port, localAddress): void {
    let options: Options =
      typeof opts === 'string' ? { __proto__: null, host: opts, port, localAddress } : opts;
    // Here the agent options will override per-request options.
    options = { __proto__: null, ...options, ...this.options };
    if (options.socketPath) options.path = options.socketPath;
    normalizeServerName(options, req);
    const name = this.getName(options);
    this.sockets[name] ||= [];
    const sockLen = this.sockets[name].length;
    if (sockLen < this.maxSockets && this.totalSocketCount < this.maxTotalSockets) {
      this.createSocket(req, options, (err, s) => {
        if (err) req.onSocket(s, err);
        else setRequestSocket(this, req, s as AgentSocket);
      });
    } else {
      // We are over limit so we'll add it to the queue.
      this.requests[name] ||= [];
      req[kRequestOptions] = options;
      // rifty: no `kRequestAsyncResource` (`QueuedRequest`): an async scope captures no store here.
      this.requests[name].push(req);
    }
  };

  /** `_http_agent.js:363` */
  proto.createSocket = function createSocket(req, opts, cb): void {
    const options: Options = { __proto__: null, ...opts, ...this.options };
    if (options.socketPath) options.path = options.socketPath;
    normalizeServerName(options, req);
    // Make sure per-request timeout is respected.
    const timeout = req.timeout || (this.options.timeout as number) || undefined;
    if (timeout) options.timeout = timeout;
    const name = this.getName(options);
    options._agentKey = name;
    options.encoding = null;
    let created = false;
    const oncreate = (err: Error | null, s?: AgentSocket): void => {
      if (created) return;
      created = true;
      if (err) {
        cb(err);
        return;
      }
      this.sockets[name] ||= [];
      this.sockets[name].push(s as AgentSocket);
      this.totalSocketCount++;
      installListeners(this, s as AgentSocket, options);
      cb(null, s);
    };
    if (this.keepAlive) {
      options.keepAlive = this.keepAlive;
      options.keepAliveInitialDelay = this.keepAliveMsecs;
    }
    // rifty: the base `createConnection` connects the request this call is for.
    const outer = connecting;
    const exchange = transportExchange.get(req);
    connecting = exchange && { exchange, oncreate, created: () => created };
    let newSocket: unknown;
    try {
      newSocket = this.createConnection(options, oncreate);
    } finally {
      connecting = outer;
    }
    if (newSocket) oncreate(null, newSocket as AgentSocket);
  };

  /** `_http_agent.js:491` */
  proto.removeSocket = function removeSocket(s, opts): void {
    let options: Options | undefined = opts;
    const name = this.getName(options);
    const sets = [this.sockets];
    // If the socket was destroyed, remove it from the free buffers too.
    if (!s.writable) sets.push(this.freeSockets);
    for (const sockets of sets) {
      const list = sockets[name];
      if (!list) continue;
      const index = list.indexOf(s);
      if (index !== -1) {
        list.splice(index, 1);
        if (list.length === 0) delete sockets[name];
      }
    }
    let req: AgentRequest | undefined;
    if (this.requests[name]?.length) {
      req = this.requests[name][0];
    } else {
      for (const prop of Object.keys(this.requests)) {
        // Check whether this specific origin is already at maxSockets
        if (this.sockets[prop]?.length) break;
        req = this.requests[prop]?.[0];
        options = req?.[kRequestOptions];
        break;
      }
    }
    if (req && options) {
      req[kRequestOptions] = undefined;
      // If we have pending requests and a socket gets closed make a new one
      this.createSocket(req, options, (err, socket) => {
        if (err) req.onSocket(undefined, err);
        else socket?.emit('free');
      });
    }
  };

  /** `_http_agent.js:552`. rifty: no request asks it (no pool); direct calls only. */
  proto.keepSocketAlive = function keepSocketAlive(socket): boolean {
    socket.setKeepAlive(true, this.keepAliveMsecs);
    (socket as Required<AgentSocket>).unref();
    let agentTimeout = (this.options.timeout as number) || 0;
    let canKeepSocketAlive = true;
    if (socket._httpMessage?.res) {
      const keepAliveHint = socket._httpMessage.res.headers['keep-alive'] as string | undefined;
      if (keepAliveHint) {
        const hint = /^timeout=(\d+)/.exec(keepAliveHint)?.[1];
        if (hint) {
          let serverHintTimeout = Number.parseInt(hint) * 1000 - this.agentKeepAliveTimeoutBuffer;
          serverHintTimeout = serverHintTimeout > 0 ? serverHintTimeout : 0;
          if (serverHintTimeout === 0) canKeepSocketAlive = false;
          else if (serverHintTimeout < agentTimeout) agentTimeout = serverHintTimeout;
        }
      }
    }
    if (socket.timeout !== agentTimeout) socket.setTimeout(agentTimeout);
    return canKeepSocketAlive;
  };

  /** `_http_agent.js:588`. rifty: no request asks it (no pool); direct calls only. */
  proto.reuseSocket = function reuseSocket(socket, req): void {
    socket.removeListener('error', freeSocketErrorListener as never);
    req.reusedSocket = true;
    (socket as Required<AgentSocket>).ref();
  };

  /** `_http_agent.js:595` */
  proto.destroy = function destroy(): void {
    for (const set of [this.freeSockets, this.sockets])
      for (const key of Object.keys(set)) for (const s of set[key] ?? []) s.destroy();
  };

  return Agent as unknown as AgentConstructor;
}

/** Bound under another local name: a top-level `Agent` makes a bundler rename Node's `function AgentInstance`. */
const HttpAgent: AgentConstructor = /* @__PURE__ */ defineAgent();
export { HttpAgent as Agent };
