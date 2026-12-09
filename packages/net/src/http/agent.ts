/**
 * `node:http.Agent` — twin of the `https.Agent` ceiling (ADR-0181 D3, ADR-0464):
 * an Agent owns a socket pool the browser runtime has none of. Declaring a
 * subclass works as in Node; constructing throws.
 */
import { NotImplementedError } from '@riftydev/io';

export class Agent {
  constructor(_options?: unknown) {
    throw new NotImplementedError(
      'node:http.Agent',
      'an http Agent controls a socket pool that does not exist in the browser runtime',
    );
  }
}

/**
 * `https.globalAgent` is a benign, READABLE config object (ADR-0181 D2). Libraries do
 * `if (https.globalAgent)` / read `agent.maxSockets`; those must not throw. It
 * controls no real socket pool — there is no socket layer behind it. Here so
 * `http.request` takes it as the default pool, as Node takes the real one.
 */
export const httpsGlobalAgent = {
  maxSockets: Number.POSITIVE_INFINITY,
  maxFreeSockets: 256,
  maxTotalSockets: Number.POSITIVE_INFINITY,
  maxCachedSessions: 100,
  keepAlive: false,
  keepAliveMsecs: 1000,
  protocol: 'https:',
  defaultPort: 443,
};
