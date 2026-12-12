/**
 * Node `http.request`/`http.get` over rifty's transports. Registered loopback
 * ports dispatch in-process; an unregistered loopback port probes sibling realms
 * (ADR-0180), then `ECONNREFUSED`; everything else issues through the host
 * `fetch` (ADR-0181). The request object is `ClientRequest` (`client-request.ts`).
 *
 * A body the fetch transport decoded is shown without `content-encoding` and the
 * coded `content-length`, as an HTTP intermediary that decodes shows it: the guest
 * cannot get the wire bytes on this transport (compat `http.md`). A length the
 * transport cannot vouch for (CORS hid the coding) is not shown.
 */
import { fetchNodeNetwork } from '@riftydev/io';
import { dispatchCrossRealmLoopback } from '../cross-realm/preview-port.ts';
import { dispatchToPort, getHandler } from '../registry.ts';
import { type AgentInstance as Agent, Agent as HttpAgent } from './agent.ts';
import { type OutgoingHeaderValue, invalidArgType, nodeError } from './client-headers.ts';
import { ClientRequest, type ClientTransport, type TransportResult } from './client-request.ts';
import { isLoopbackHost } from './loopback.ts';
import type { IncomingMessageFromFetch } from './request.ts';
import {
  connRefusedError,
  isWebSocketUpgradeHeaders,
  openNativeWebSocketClientUpgrade,
  openWebSocketClientUpgrade,
} from './server.ts';

export { ClientRequest };

export interface RequestOptions {
  method?: string;
  host?: string;
  hostname?: string;
  port?: number;
  path?: string;
  headers?: Record<string, OutgoingHeaderValue> | readonly unknown[];
  protocol?: string;
  /** `false`: no pool (the response keeps its socket); an Agent assigns the socket (ADR-0600). */
  agent?: unknown;
  /** The module's default agent (`node:https` passes its `globalAgent`). */
  _defaultAgent?: unknown;
  socketPath?: string;
  defaultPort?: number;
  createConnection?: unknown;
  setHost?: boolean;
  setDefaultHeaders?: boolean;
  timeout?: number;
  auth?: string;
  signal?: AbortSignal;
}

type RequestUrlInput = string | URL;

export type ClientResponse = IncomingMessageFromFetch;

// Bounded ownership-probe window for a cross-realm loopback miss (ADR-0180): an
// owning realm's `accept` is one BroadcastChannel round-trip away (single-digit
// ms), so this is generous headroom; no `accept` within it → ECONNREFUSED. The
// no-listener case pays this latency vs Node's instant refuse (ADR-0180 accepts
// it — loopback-only, in-browser).
const CROSS_REALM_PROBE_MS = 500;

function bracketIpv6Host(host: string): string {
  if (host.startsWith('[')) return host;
  const colonCount = host.split(':').length - 1;
  return colonCount > 1 ? `[${host}]` : host;
}

export function buildRequestUrl(opts: RequestOptions): string {
  const protocol = opts.protocol ?? 'http:';
  const path = opts.path ?? '/';
  if (opts.hostname !== undefined) {
    const host = bracketIpv6Host(opts.hostname);
    const port = opts.port === undefined ? '' : `:${opts.port}`;
    return `${protocol}//${host}${port}${path}`;
  }
  if (opts.host !== undefined) {
    const host = bracketIpv6Host(opts.host);
    const port = opts.port === undefined ? '' : `:${opts.port}`;
    return `${protocol}//${host}${port}${path}`;
  }
  const port = opts.port === undefined ? '' : `:${opts.port}`;
  return `${protocol}//localhost${port}${path}`;
}

type ClientRoute =
  | { kind: 'local'; port: number }
  | { kind: 'refused'; address: string; port: number }
  | { kind: 'fetch' };

/**
 * Route an outgoing client request. `http:` + loopback host: a registered port
 * dispatches in-process; an unregistered one is a dead end (the registry is the
 * realm's whole network namespace), surfaced as Node-shaped `ECONNREFUSED`
 * instead of leaking to the host machine's real loopback. Anything else
 * (external hosts, `https:`) keeps real `fetch` egress.
 */
function routeClientRequest(url: string): ClientRoute {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { kind: 'fetch' };
  }
  if (parsed.protocol !== 'http:' || !isLoopbackHost(parsed.hostname)) return { kind: 'fetch' };
  const port = parsed.port === '' ? 80 : Number(parsed.port);
  if (!Number.isInteger(port)) return { kind: 'fetch' };
  if (getHandler(port) !== null) return { kind: 'local', port };
  const address = parsed.hostname.includes(':') ? '::1' : '127.0.0.1';
  return { kind: 'refused', address, port };
}

// Codings both fetch hosts decode before the body reaches rifty (Chromium's
// source streams, undici's `fetch`); any other token and neither decodes.
const TRANSPORT_DECODED = new Set(['gzip', 'x-gzip', 'deflate', 'br', 'zstd']);
const NULL_BODY_STATUSES = new Set([101, 103, 204, 205, 304]);

/**
 * The headers the guest sees for a fetch-egress response: without
 * `content-encoding`/`content-length` when the transport decoded the body;
 * `undefined` (the transport's own) when it did not — no body (`HEAD`,
 * null-body status) or a coding the transport passes through (an empty list
 * element included: neither host decodes `gzip,`). A CORS response (`type`
 * `'cors'`, Chromium) shows `content-encoding` only when the server exposes it,
 * `content-length` always: with no coding visible, whether the body was decoded
 * is unknown, so its length is not shown.
 */
export function transportDecodedHeaders(method: string, response: Response): Headers | undefined {
  if (response.body === null) return undefined;
  if (method === 'HEAD' || NULL_BODY_STATUSES.has(response.status)) return undefined;
  const coding = response.headers.get('content-encoding');
  if (coding === null) {
    if (response.type !== 'cors' || !response.headers.has('content-length')) return undefined;
    const shown = new Headers(response.headers);
    shown.delete('content-length');
    return shown;
  }
  const tokens = coding.split(',').map((token) => token.trim().toLowerCase());
  if (!tokens.every((token) => TRANSPORT_DECODED.has(token))) return undefined;
  const shown = new Headers(response.headers);
  shown.delete('content-encoding');
  shown.delete('content-length');
  return shown;
}

function headerRecord(pairs: readonly [string, string][]): Record<string, string> {
  const record: Record<string, string> = {};
  for (const [name, value] of pairs) {
    const key = name.toLowerCase();
    record[key] = record[key] === undefined ? value : `${record[key]}, ${value}`;
  }
  return record;
}

const transport: ClientTransport = async (req, out): Promise<TransportResult> => {
  const route = routeClientRequest(out.url);
  const headers = headerRecord(out.headers);
  if (isWebSocketUpgradeHeaders(headers)) {
    if (route.kind === 'refused') throw connRefusedError(route.address, route.port);
    const opts = { url: out.url, headers, emitter: req, isAborted: () => req.destroyed };
    const opened =
      route.kind === 'local'
        ? openWebSocketClientUpgrade({ ...opts, port: route.port })
        : openNativeWebSocketClientUpgrade(opts);
    return { upgrade: opened };
  }
  if (out.body !== null && (out.method === 'GET' || out.method === 'HEAD')) {
    throw new TypeError(`Request with ${out.method} method cannot have a body`);
  }
  const init: RequestInit & { duplex?: 'half' } = {
    method: out.method,
    headers: out.headers as [string, string][],
    signal: out.signal,
  };
  if (out.body !== null) {
    init.body = out.body as unknown as BodyInit;
    init.duplex = 'half';
  }
  if (route.kind === 'refused') {
    // Loopback miss in THIS realm. Probe sibling realms via the preview broker
    // before refusing (ADR-0180): an owning realm serves the reply (streamed
    // bodies stay live, chunk-by-chunk); no owner within the probe window →
    // Node-shaped ECONNREFUSED. The local registry was consulted first.
    const body = out.body === null ? null : await drainRequestBodyChunks(out.body);
    const crossRealm = await dispatchCrossRealmLoopback(
      route.port,
      { url: out.url, method: out.method, headers, body },
      { probeTimeoutMs: CROSS_REALM_PROBE_MS },
    );
    if (crossRealm === null) throw connRefusedError(route.address, route.port);
    return { response: crossRealm };
  }
  if (route.kind === 'local') {
    return { response: await dispatchToPort(route.port, new Request(out.url, init)) };
  }
  const response = await fetchNodeNetwork(out.url, init);
  return { response, headers: transportDecodedHeaders(out.method, response) };
};

function unbracket(host: string): string {
  return host.replace(/^\[(.*)\]$/, '$1');
}

/**
 * `http.request(url | opts[, opts][, cb])`. Options override URL parts (Node's
 * 3-arg form). Outgoing bodies stream, so `req.write()` chunk boundaries reach
 * a local server's `IncomingMessage`.
 */
export function request(
  urlOrOpts: RequestUrlInput | RequestOptions,
  optsOrCb?: RequestOptions | ((res: ClientResponse) => void),
  maybeCb?: (res: ClientResponse) => void,
): ClientRequest {
  return requestWithAgent(httpGlobalAgent.get, undefined, undefined, urlOrOpts, optsOrCb, maybeCb);
}

export function requestWithAgent(
  globalAgent: () => unknown,
  readEnv: (() => Record<string, string | undefined>) | undefined,
  httpsAgent: (() => unknown) | undefined,
  urlOrOpts: RequestUrlInput | RequestOptions,
  optsOrCb?: RequestOptions | ((res: ClientResponse) => void),
  maybeCb?: (res: ClientResponse) => void,
): ClientRequest {
  const fromUrl = typeof urlOrOpts === 'string' || urlOrOpts instanceof URL;
  const cb = fromUrl && typeof optsOrCb !== 'function' ? maybeCb : optsOrCb;
  const opts: RequestOptions = fromUrl
    ? { ...optionsFromUrl(urlOrOpts), ...(typeof optsOrCb === 'object' ? optsOrCb : undefined) }
    : { ...urlOrOpts };
  if (httpsAgent) opts._defaultAgent = httpsAgent();
  const { agent, protocol } = resolveAgent(opts, globalAgent);
  // `_http_client.js:249-256`
  const defaultPort = opts.defaultPort || agent.defaultPort;
  const port = opts.port || defaultPort || 80;
  opts.port = port as number;
  // `:255`
  const host =
    validateHost(opts.hostname, 'hostname') || validateHost(opts.host, 'host') || 'localhost';
  // `:315`; a target not in origin-form is refused where it is sent (`ClientRequest#dispatch`).
  const path = opts.path || '/';
  const urlPath = String(path).startsWith('/') ? String(path) : '/';
  const url = buildRequestUrl({ hostname: host, port: Number(port), path: urlPath, protocol });
  const hostHeader = (opts.setHost === undefined ? opts.setDefaultHeaders !== false : opts.setHost)
    ? `${bracketIpv6Host(host)}${port && Number(port) !== defaultPort ? `:${port}` : ''}`
    : undefined;
  return new ClientRequest(
    {
      url,
      readEnv,
      method: opts.method,
      host,
      path,
      urlPath,
      protocol,
      headers: opts.headers,
      hostHeader,
      timeout: opts.timeout,
      auth: opts.auth,
      signal: opts.signal,
      agent: { agent, options: agentOptions(opts, host, port) },
    },
    transport,
    // An invalid second argument in the object form is the response listener.
    cb as ((res: ClientResponse) => void) | undefined,
  );
}

/** `http.globalAgent` (`_http_agent.js:630`): made on first read, assignable. */
const globals: { agent?: unknown } = {};
export const httpGlobalAgent = {
  get: (): unknown => {
    if (!('agent' in globals)) globals.agent = builtinAgent();
    return globals.agent;
  },
  set: (value: unknown): void => {
    globals.agent = value;
  },
};
function builtinAgent(): Agent {
  return new HttpAgent({ keepAlive: true, scheduling: 'lifo', timeout: 5000 });
}

/** `_http_client.js:186` */
function validateHost(host: unknown, name: string): string | null | undefined {
  if (host !== null && host !== undefined && typeof host !== 'string') {
    throw invalidArgType(`options.${name}`, 'of type string or one of undefined or null', host);
  }
  return host;
}

/** `_http_client.js:215-247`: the agent, the path and the protocol checked against it. */
function resolveAgent(
  opts: RequestOptions,
  globalAgent: () => unknown,
): { agent: Agent; protocol: string } {
  let agent = opts.agent as Agent | false | null | undefined;
  const defaultAgent = (opts._defaultAgent || globalAgent()) as Agent;
  if (agent === false) {
    agent = new (defaultAgent.constructor as new () => Agent)();
  } else if (agent === null || agent === undefined) {
    // rifty: Node calls `options.createConnection` here instead of an agent (`:220,420`);
    // rifty takes the default agent, as before ADR-0600 (real `ws` connects so, to the
    // request's own target). Declared: backlog net/http-client-socket-options.
    agent = defaultAgent;
  } else if (typeof agent.addRequest !== 'function') {
    throw invalidArgType('options.agent', 'one of Agent-like Object, undefined, or false', agent);
  }
  // `:232`
  if (opts.path && /[^\u0021-\u00ff]/.test(String(opts.path))) {
    throw nodeError(
      new TypeError('Request path contains unescaped characters'),
      'ERR_UNESCAPED_CHARACTERS',
    );
  }
  const protocol = String(opts.protocol || defaultAgent.protocol);
  const expected = agent.protocol || defaultAgent.protocol;
  if (protocol !== expected) {
    throw Object.assign(
      new TypeError(`Protocol "${protocol}" not supported. Expected "${expected}"`),
      { code: 'ERR_INVALID_PROTOCOL' },
    );
  }
  return { agent, protocol };
}

/** Node's `optsWithoutSignal` (`_http_client.js:190`): what `addRequest` gets. */
function agentOptions(opts: RequestOptions, host: string, port: number): Record<string, unknown> {
  const { signal: _signal, ...rest } = opts;
  return { __proto__: null, ...rest, host, port };
}

async function drainRequestBodyChunks(
  body: ReadableStream<Uint8Array>,
): Promise<readonly Uint8Array[]> {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value === undefined || value.byteLength === 0) continue;
      const copy = new Uint8Array(value.byteLength);
      copy.set(value);
      chunks.push(copy);
    }
  } finally {
    reader.releaseLock();
  }
  return chunks;
}

/** Node urlToHttpOptions: own properties, then URL fields, then request overrides. */
export function optionsFromUrl(url: RequestUrlInput): RequestOptions {
  const parsed = typeof url === 'string' ? new URL(url) : url;
  const { hostname, pathname, port, username, password, search } = parsed;
  const options = {
    ...parsed,
    protocol: parsed.protocol,
    hostname: unbracket(hostname),
    hash: parsed.hash,
    search,
    pathname,
    path: pathname + search,
    href: parsed.href,
    ...(port === '' ? {} : { port: Number(port) }),
    ...(username || password
      ? { auth: `${decodeURIComponent(username)}:${decodeURIComponent(password)}` }
      : {}),
  };
  return options as RequestOptions;
}

export function get(
  urlOrOpts: RequestUrlInput | RequestOptions,
  optsOrCb?: RequestOptions | ((res: ClientResponse) => void),
  maybeCb?: (res: ClientResponse) => void,
): ClientRequest {
  const req = request(urlOrOpts, optsOrCb, maybeCb);
  req.end();
  return req;
}
