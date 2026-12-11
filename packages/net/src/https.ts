/**
 * `node:https` — client `request`/`get` over the page's TLS-validated `fetch`
 * (ADR-0181), reusing the `node:http` client machinery with `protocol: 'https:'`
 * forced. The browser already performs validated TLS for external `https:` URLs
 * (the exact path `node:http` takes for external `https:` targets:
 * `routeClientRequest` → `{ kind: 'fetch' }` → `fetch` → `IncomingMessageFromFetch`),
 * so a plain `https.get('https://api…')` works without an in-realm TLS stack.
 *
 * The TLS *ceiling* from ADR-0010 stands: `createServer`, every TLS/socket-control
 * option (on the request or its `Agent`), and loopback `https:` (no in-browser TLS
 * server) throw `NotImplementedError` — never a silent plaintext fallback or a
 * silently ignored option. An `Agent` carries the request over the fetch (ADR-0600).
 */
import { NotImplementedError } from '@riftydev/io';
import { httpsGlobalAgent } from './http/agent.ts';
import {
  type ClientRequest,
  type ClientResponse,
  type RequestOptions,
  buildRequestUrl,
  get as httpGet,
  request as httpRequest,
  isLoopbackHost,
  optionsFromUrl,
} from './http/client.ts';
import { HttpsAgent as Agent } from './https-agent.ts';

type HttpsCallback = (res: ClientResponse) => void;
type HttpsUrlInput = string | URL;

type HttpsRequestOptions = RequestOptions & Record<string, unknown>;

/** ADR-0181 D2: a readable config object (`http/agent.ts`); assignable, read per request. */
const globalAgent = httpsGlobalAgent;

function tlsCeiling(feature: string, hint: string): never {
  throw new NotImplementedError(`node:https.${feature}`, hint);
}

/**
 * Refuse a dispatch URL whose host canonicalises to loopback. Parsing with
 * `new URL()` mirrors `routeClientRequest` exactly, so non-canonical IPv4
 * (`2130706433`, `127.1`, `0177.0.0.1`) and compressed/bracketed IPv6 reach the
 * SAME loopback verdict the http client uses — never leaking to the real
 * loopback, never falsely refusing an external host (the guard sees the exact
 * URL that would be dispatched, built by `buildRequestUrl`).
 */
function guardLoopback(dispatchUrl: string): void {
  let host: string;
  try {
    host = new URL(dispatchUrl).hostname;
  } catch {
    return; // unparseable target — fetch will surface its own error, not ours
  }
  if (isLoopbackHost(host)) {
    tlsCeiling(
      'loopback',
      'loopback https targets have no in-browser TLS server — only external https: URLs route over the page fetch (pairs with ADR-0180 D4)',
    );
  }
}

function invalidProtocolError(protocol: string): TypeError & { code: string } {
  return Object.assign(new TypeError(`Protocol "${protocol}" not supported. Expected "https:"`), {
    code: 'ERR_INVALID_PROTOCOL',
  });
}

function validateHttpsUrl(url: HttpsUrlInput): string {
  try {
    const parsed = url instanceof URL ? url : new URL(url);
    if (parsed.protocol !== 'https:') throw invalidProtocolError(parsed.protocol);
    return parsed.href;
  } catch (err) {
    if (
      typeof err === 'object' &&
      err !== null &&
      (err as { code?: unknown }).code === 'ERR_INVALID_PROTOCOL'
    ) {
      throw err;
    }
    if (url instanceof URL) throw invalidProtocolError(url.protocol);
    return url;
  }
}

type HttpClientImpl = (
  urlOrOpts: HttpsUrlInput | RequestOptions,
  optsOrCb?: RequestOptions | HttpsCallback,
  maybeCb?: HttpsCallback,
) => ClientRequest;

/**
 * Shared `request`/`get` dispatch: refuse loopback, then hand off to the http
 * client machinery with `protocol: 'https:'` forced and this module's current
 * `globalAgent` as the default (`https.js:626`); TLS options are decided where
 * Node connects (`http/connect-options.ts`).
 */
function dispatchHttps(
  impl: HttpClientImpl,
  urlOrOpts: HttpsUrlInput | HttpsRequestOptions,
  optsOrCb?: HttpsRequestOptions | HttpsCallback,
  maybeCb?: HttpsCallback,
): ClientRequest {
  const overrides = typeof optsOrCb === 'object' && optsOrCb !== null ? optsOrCb : undefined;
  const cb = typeof optsOrCb === 'function' ? optsOrCb : maybeCb;

  // Build the EXACT url the http client will dispatch, refuse it if it
  // canonicalises to loopback, then hand off with `protocol: 'https:'` forced.
  if (typeof urlOrOpts === 'string' || urlOrOpts instanceof URL) {
    const url = validateHttpsUrl(urlOrOpts);
    if (overrides) {
      const forced = { _defaultAgent: https.globalAgent, ...overrides, protocol: 'https:' };
      guardLoopback(buildRequestUrl({ ...optionsFromUrl(url), ...forced }));
      return impl(url, forced, cb);
    }
    guardLoopback(url);
    return impl(url, { _defaultAgent: https.globalAgent }, cb);
  }
  const forced = { _defaultAgent: https.globalAgent, ...urlOrOpts, protocol: 'https:' };
  guardLoopback(buildRequestUrl(forced));
  return impl(forced, cb);
}

export function request(
  urlOrOpts: HttpsUrlInput | HttpsRequestOptions,
  optsOrCb?: HttpsRequestOptions | HttpsCallback,
  maybeCb?: HttpsCallback,
): ClientRequest {
  return dispatchHttps(httpRequest, urlOrOpts, optsOrCb, maybeCb);
}

export function get(
  urlOrOpts: HttpsUrlInput | HttpsRequestOptions,
  optsOrCb?: HttpsRequestOptions | HttpsCallback,
  maybeCb?: HttpsCallback,
): ClientRequest {
  return dispatchHttps(httpGet, urlOrOpts, optsOrCb, maybeCb);
}

export function createServer(..._args: unknown[]): never {
  return tlsCeiling(
    'createServer',
    'TLS termination is not available in the browser — there is no in-browser HTTPS server (use http and rely on page TLS, or https.request/get for client calls)',
  );
}

const https = {
  request,
  get,
  createServer,
  Agent,
  globalAgent,
};

export { globalAgent, Agent };
export default https;
