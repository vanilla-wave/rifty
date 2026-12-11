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
import { type AgentInstance as Agent, Agent as HttpAgent, httpsGlobalAgent } from './agent.ts';
import { type OutgoingHeaderValue, invalidArgType } from './client-headers.ts';
import { ClientRequest, type ClientTransport, type TransportResult } from './client-request.ts';
import { connectRefusal } from './connect-options.ts';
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
  setHost?: boolean;
  timeout?: number;
  auth?: string;
  signal?: AbortSignal;
}

type RequestUrlInput = string | URL;

export type ClientResponse = IncomingMessageFromFetch;

const LOOPBACK_HOSTS = new Set(['localhost', '0.0.0.0', '::1', '[::1]']);

// Bounded ownership-probe window for a cross-realm loopback miss (ADR-0180): an
// owning realm's `accept` is one BroadcastChannel round-trip away (single-digit
// ms), so this is generous headroom; no `accept` within it → ECONNREFUSED. The
// no-listener case pays this latency vs Node's instant refuse (ADR-0180 accepts
// it — loopback-only, in-browser).
const CROSS_REALM_PROBE_MS = 500;

// Whole 127.0.0.0/8 block is loopback (Node connects any 127.x.y.z locally).
// Exported so `https.ts` refuses loopback `https:` against the SAME definition
// (no in-browser TLS server) instead of duplicating the predicate.
export function isLoopbackHost(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/^\[(.*)\]$/, '$1');
  if (LOOPBACK_HOSTS.has(lower)) return true;
  if (lower.startsWith('::ffff:')) {
    const mapped = lower.slice('::ffff:'.length);
    if (/^127(\.\d{1,3}){3}$/.test(mapped)) return true;
    const parts = mapped.split(':');
    if (parts.length === 2) {
      const hi = Number.parseInt(parts[0] ?? '', 16);
      const lo = Number.parseInt(parts[1] ?? '', 16);
      if (Number.isInteger(hi) && Number.isInteger(lo)) {
        const firstOctet = (hi >> 8) & 0xff;
        return firstOctet === 127;
      }
    }
  }
  return /^127(\.\d{1,3}){3}$/.test(lower);
}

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
  const overrides = typeof optsOrCb === 'object' ? optsOrCb : undefined;
  const cb = typeof optsOrCb === 'function' ? optsOrCb : maybeCb;
  const fromUrl = typeof urlOrOpts === 'string' || urlOrOpts instanceof URL;
  const opts: RequestOptions = fromUrl
    ? { ...optionsFromUrl(urlOrOpts), ...overrides }
    : { ...urlOrOpts, ...overrides };
  const agent = resolveAgent(opts);
  const protocol = opts.protocol ?? 'http:';
  let defaultPort = protocol === 'https:' ? 443 : 80;
  // `_http_client.js:197`: the agent's `defaultPort` where the request names none.
  const agentPort = agent?.defaultPort || defaultPort;
  if (agentPort !== defaultPort) {
    defaultPort = agentPort;
    opts.port ??= agentPort;
  }
  // `node:https` adds its default agent to a bare URL.
  const urlOnly = Object.keys(overrides ?? {}).every((key) => key === '_defaultAgent');
  const url =
    fromUrl && urlOnly && opts.port === optionsFromUrl(urlOrOpts).port
      ? withoutCredentials(urlOrOpts)
      : buildRequestUrl(opts);
  const host = unbracket(opts.hostname ?? opts.host ?? 'localhost');
  const port = opts.port;
  const target = { host, port: Number(port ?? defaultPort) };
  if (!agent) {
    // The default agent's connect (`_http_client.js:399`): the request's own options.
    const { signal: _signal, socketPath, ...rest } = opts;
    const options = { ...rest, ...target, path: socketPath };
    const refusal = connectRefusal(options, target, protocol === 'https:');
    if (refusal) throw refusal;
  }
  const hostHeader =
    opts.setHost === undefined || opts.setHost
      ? `${bracketIpv6Host(host)}${port !== undefined && Number(port) !== defaultPort ? `:${port}` : ''}`
      : undefined;
  return new ClientRequest(
    {
      url,
      method: opts.method,
      host,
      path: opts.path ?? '/',
      protocol,
      headers: opts.headers,
      hostHeader,
      timeout: opts.timeout,
      auth: opts.auth,
      signal: opts.signal,
      agentFalse: opts.agent === false,
      agent: agent && { agent, options: agentOptions(opts, target.host, target.port) },
    },
    transport,
    cb,
  );
}

/** `http.globalAgent` (`_http_agent.js:630`): made on first read, assignable. */
const globals: { agent?: unknown; builtin?: Agent } = {};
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
  globals.builtin ??= new HttpAgent({ keepAlive: true, scheduling: 'lifo', timeout: 5000 });
  return globals.builtin;
}

/**
 * `_http_client.js:215`: `options.agent`, else `_defaultAgent`, else the module's
 * current `globalAgent`; `false` → a fresh one of the default's kind. `undefined`:
 * the built-in default, whose connection rifty's own path makes (`ClientRequest`
 * without agent: Node 24's default agent, without its books).
 */
function resolveAgent(opts: RequestOptions): Agent | undefined {
  const defaultAgent = (opts._defaultAgent || httpGlobalAgent.get()) as Agent;
  const builtin = (a: unknown): boolean => a === globals.builtin || a === httpsGlobalAgent;
  let agent = opts.agent ?? defaultAgent;
  if (agent === false) {
    if (builtin(defaultAgent)) return undefined;
    agent = new (defaultAgent.constructor as new () => Agent)();
  }
  if (builtin(agent)) return undefined;
  if (typeof (agent as { addRequest?: unknown }).addRequest !== 'function') {
    throw invalidArgType('options.agent', 'one of Agent-like Object, undefined, or false', agent);
  }
  // rifty: without an agent of its own, a request keeps the transport's protocol (no check).
  const protocol = opts.protocol || defaultAgent.protocol;
  const expected = (agent as Agent).protocol || defaultAgent.protocol;
  if (protocol !== expected) {
    throw Object.assign(
      new TypeError(`Protocol "${protocol}" not supported. Expected "${expected}"`),
      { code: 'ERR_INVALID_PROTOCOL' },
    );
  }
  return agent as Agent;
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

/** Credentials become `Authorization` (Node `urlToHttpOptions`); fetch refuses them in a URL. */
function withoutCredentials(url: RequestUrlInput): string {
  let parsed: URL;
  try {
    parsed = new URL(url instanceof URL ? url.href : url);
  } catch {
    return String(url);
  }
  parsed.username = '';
  parsed.password = '';
  return parsed.href;
}

export function optionsFromUrl(url: RequestUrlInput): RequestOptions {
  try {
    const parsed = url instanceof URL ? url : new URL(url);
    return {
      protocol: parsed.protocol,
      hostname: parsed.hostname,
      ...(parsed.port === '' ? {} : { port: Number(parsed.port) }),
      path: `${parsed.pathname}${parsed.search}`,
      ...(parsed.username || parsed.password
        ? {
            auth: `${decodeURIComponent(parsed.username)}:${decodeURIComponent(parsed.password)}`,
          }
        : {}),
    };
  } catch {
    return {};
  }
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
