/**
 * An agent's `proxyEnv` as Node v24.16.0 reads it (`lib/internal/http.js`
 * `ProxyConfig`, `parseProxyConfigFromEnv`, `checkShouldUseProxy`): which
 * requests it proxies. rifty refuses those at the connection (ADR-0600); the
 * rest connect directly, as in Node.
 */
import { Buffer } from '@riftydev/io';
import { isIP } from '../ip-address.ts';
import type { ClientRequest } from './client-request.ts';

type Env = Record<string, unknown>;

export const kProxyConfig = Symbol('kProxyConfig');

function invalidConfig(proxyUrl: unknown): Error {
  return Object.assign(new Error(`Invalid proxy URL: ${proxyUrl}`), {
    code: 'ERR_PROXY_INVALID_CONFIG',
  });
}

/** `internal/http.js:61` */
function ipToInt(ip: string): number {
  let result = 0;
  for (const octet of ip.split('.')) result = (result << 8) + Number.parseInt(octet);
  return result >>> 0;
}

/** `internal/http.js:206` (`:189` parseProxyUrl, `:109` the URL check). */
export function parseProxyConfigFromEnv(env: Env, protocol: unknown): ProxyConfig | null {
  if (protocol !== 'http:' && protocol !== 'https:') return null;
  const proxyUrl =
    protocol === 'https:' ? env.https_proxy || env.HTTPS_PROXY : env.http_proxy || env.HTTP_PROXY;
  if (!proxyUrl) return null;
  const url = proxyUrl as string;
  if (url.includes('\r') || url.includes('\n')) throw invalidConfig(url);
  if (!url.startsWith('http://') && !url.startsWith('https://')) return null;
  return new ProxyConfig(url, (env.no_proxy || env.NO_PROXY) as string | undefined);
}

export class ProxyConfig {
  readonly href: string;
  readonly protocol: string;
  declare readonly auth?: string;
  declare readonly bypassList: string[];
  declare readonly proxyConnectionOptions: { host: string; port: number };

  constructor(url: string, bypass?: string) {
    if (!URL.canParse(url)) throw invalidConfig(url);
    const { hostname, port, protocol, username, password } = new URL(url);
    this.href = url;
    this.protocol = protocol;
    if (username || password) {
      const auth = `${decodeURIComponent(username)}:${decodeURIComponent(password)}`;
      this.auth = `Basic ${Buffer.from(auth).toString('base64')}`;
    }
    this.bypassList = bypass ? bypass.split(',').map((entry) => entry.trim().toLowerCase()) : [];
    this.proxyConnectionOptions = {
      host: hostname.startsWith('[') ? hostname.slice(1, -1) : hostname,
      port: port ? Number(port) : protocol === 'https:' ? 443 : 80,
    };
  }

  /** internal/http.js:143 */
  shouldUseProxy(hostname: string, port: unknown): boolean {
    if (this.bypassList.length === 0) return true;
    const host = hostname.toLowerCase();
    const hostWithPort = port ? `${host}:${port}` : host;
    for (const entry of this.bypassList) {
      if (entry === '*') return false;
      if (entry === host || entry === hostWithPort) return false;
      if (entry[0] === '.') {
        const suffix = entry.substring(1);
        if (
          host === suffix ||
          (host.endsWith(suffix) && host[host.length - suffix.length - 1] === '.')
        )
          return false;
      }
      if (entry.startsWith('*.') && host.endsWith(entry.substring(1))) return false;
      if (entry.includes('-') && isIP(host) === 4) {
        const [startIP = '', endIP = ''] = entry.split('-').map((s) => s.trim());
        if (startIP && endIP && isIP(startIP) === 4 && isIP(endIP) === 4) {
          const hostInt = ipToInt(host);
          if (hostInt >= ipToInt(startIP) && hostInt <= ipToInt(endIP)) return false;
        }
      }
    }
    return true;
  }
}

/** `internal/http.js:233` */
export function checkShouldUseProxy(config: ProxyConfig | null | undefined, options: Env): boolean {
  if (!config) return false;
  if (options.socketPath) return false;
  return config.shouldUseProxy((options.host || 'localhost') as string, options.port);
}

/** _http_client.js:151. Observable even before the agent receives the request. */
export function rewriteForProxiedHttp(req: ClientRequest, options: Env): void {
  const agent = req.agent;
  if (!agent[kProxyConfig] || (options.protocol || agent.protocol) !== 'http:') return;
  if (!checkShouldUseProxy(agent[kProxyConfig], options)) return;
  const { auth } = agent[kProxyConfig];
  if (auth) req.setHeader('proxy-authorization', auth);
  req.setHeader('proxy-connection', req.shouldKeepAlive ? 'keep-alive' : 'close');
  const url = new URL(req.path, `http://${req.getHeader('host') || 'localhost'}`);
  if (options.port) url.port = String(options.port);
  req.path = url.href;
}
