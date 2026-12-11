/**
 * `node:https.Agent`, transcribed from Node v24.16.0 `lib/https.js` (ADR-0600):
 * an `http.Agent` with `https:` defaults and a TLS-keyed `getName`. rifty: no
 * session cache methods (`_getSession`/`_cacheSession`/`_evictSession`: only
 * Node's TLS `createConnection` calls them). A request through it refuses the
 * TLS options the page fetch cannot apply (`https.ts`).
 */
import { NotImplementedError } from '@riftydev/io';
import { Agent as HttpAgent, type AgentInstance as HttpAgentInstance } from './http/agent.ts';
import { baseConnection } from './http/client-connection.ts';

type Options = Record<string, unknown>;

export interface HttpsAgent extends HttpAgentInstance {
  maxCachedSessions: number;
  _sessionCache: { map: Record<string, unknown>; list: string[] };
}

export interface HttpsAgentConstructor {
  new (options?: Options): HttpsAgent;
  (options?: Options): HttpsAgent;
  readonly prototype: HttpsAgent;
}

/** `getName`'s TLS keys after the http part, in Node's order. */
export const TLS_NAME_KEYS = [
  'ca',
  'cert',
  'clientCertEngine',
  'ciphers',
  'key',
  'pfx',
  'rejectUnauthorized',
  'servername',
  'minVersion',
  'maxVersion',
  'secureProtocol',
  'crl',
  'honorCipherOrder',
  'ecdhCurve',
  'dhparam',
  'secureOptions',
  'sessionIdContext',
  'sigalgs',
  'privateKeyIdentifier',
  'privateKeyEngine',
] as const;
function defineHttpsAgent(): HttpsAgentConstructor {
  /** Keys Node appends when set, not merely truthy. */
  const DEFINED = new Set(['rejectUnauthorized', 'honorCipherOrder', 'secureOptions']);
  /** `https.js:452` */
  function Agent(this: HttpsAgent, opts?: Options): HttpsAgent | undefined {
    if (!(this instanceof Agent)) return new (Agent as unknown as HttpsAgentConstructor)(opts);
    const options: Options = { __proto__: null, ...opts };
    options.defaultPort ??= 443;
    options.protocol ??= 'https:';
    (HttpAgent as unknown as (this: HttpsAgent, o: Options) => void).call(this, options);
    this.maxCachedSessions = this.options.maxCachedSessions as number;
    if (this.maxCachedSessions === undefined) this.maxCachedSessions = 100;
    this._sessionCache = { map: {}, list: [] };
    return undefined;
  }
  Object.setPrototypeOf(Agent.prototype, HttpAgent.prototype);
  Object.setPrototypeOf(Agent, HttpAgent);
  const proto = Agent.prototype as HttpsAgent;

  /** `https.js:326`. rifty: no TLS socket layer. */
  proto.createConnection = function createConnection(): never {
    throw new NotImplementedError(
      'https.Agent.createConnection',
      'rifty has no TLS socket layer: a request through the agent rides the page fetch, never a connection the agent opens',
    );
  };

  baseConnection.add(proto.createConnection);

  /** `https.js:484` */
  proto.getName = function getName(options: Options = {}): string {
    let name = HttpAgent.prototype.getName.call(this, options);
    for (const key of TLS_NAME_KEYS) {
      name += ':';
      const value = options[key];
      if (key === 'servername') {
        if (value && value !== options.host) name += value;
      } else if (DEFINED.has(key) ? value !== undefined : value) {
        name += key === 'sigalgs' ? JSON.stringify(value) : value;
      }
    }
    return name;
  };

  return Agent as unknown as HttpsAgentConstructor;
}

export const HttpsAgent: HttpsAgentConstructor = /* @__PURE__ */ defineHttpsAgent();
