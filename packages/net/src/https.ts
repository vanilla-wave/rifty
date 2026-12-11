/**
 * `node:https` — client `request`/`get` over the page's TLS-validated `fetch`
 * (ADR-0181): the `node:http` client with `https.globalAgent` as default agent.
 * The agent decides the connection as in Node; a TLS one to an external host rides
 * the fetch, everything the transport cannot deliver (TLS options, a loopback TLS
 * target) is the request's `NotImplementedError` where Node connects (ADR-0600).
 * `createServer` throws: no in-browser TLS server (ADR-0010 ceiling).
 */
import { NotImplementedError } from '@riftydev/io';
import {
  type ClientRequest,
  type ClientResponse,
  type RequestOptions,
  get as httpGet,
  request as httpRequest,
} from './http/client.ts';
import { HttpsAgent as Agent } from './https-agent.ts';

type HttpsCallback = (res: ClientResponse) => void;
type HttpsUrlInput = string | URL;

type HttpsRequestOptions = RequestOptions & Record<string, unknown>;

/** `https.js:634`: Node's default https agent; assignable, read per request. */
const globalAgent = /* @__PURE__ */ new Agent({
  keepAlive: true,
  scheduling: 'lifo',
  timeout: 5000,
});

function tlsCeiling(feature: string, hint: string): never {
  throw new NotImplementedError(`node:https.${feature}`, hint);
}

type HttpClientImpl = (
  urlOrOpts: HttpsUrlInput | RequestOptions,
  optsOrCb?: RequestOptions | HttpsCallback,
  maybeCb?: HttpsCallback,
) => ClientRequest;

/**
 * `https.js:609` `request`: the http client with this module's current
 * `globalAgent` as the default agent (`_defaultAgent`, `:626`). Protocol, TLS and
 * the loopback refusal are decided where Node connects (ADR-0600).
 */
function dispatchHttps(
  impl: HttpClientImpl,
  urlOrOpts: HttpsUrlInput | HttpsRequestOptions,
  optsOrCb?: HttpsRequestOptions | HttpsCallback,
  maybeCb?: HttpsCallback,
): ClientRequest {
  const overrides = optsOrCb && typeof optsOrCb !== 'function' ? optsOrCb : undefined;
  const cb = typeof optsOrCb === 'function' ? optsOrCb : maybeCb;
  if (typeof urlOrOpts === 'string' || urlOrOpts instanceof URL) {
    return impl(urlOrOpts, { ...overrides, _defaultAgent: https.globalAgent }, cb);
  }
  return impl({ ...urlOrOpts, _defaultAgent: https.globalAgent }, cb);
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
