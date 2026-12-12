/**
 * An agent's `proxyEnv` as Node v24.16.0 reads it (`lib/internal/http.js`
 * `ProxyConfig`, `parseProxyConfigFromEnv`, `checkShouldUseProxy`): which
 * requests it proxies. rifty refuses those at the connection (ADR-0600); the
 * rest connect directly, as in Node.
 */
import { isIP } from '../ip-address.ts';

type Env = Record<string, unknown>;

export interface ProxyConfig {
  readonly bypassList: readonly string[];
}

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
  if (!URL.canParse(url)) throw invalidConfig(url);
  // ProxyConfig decodes credentials before reading the bypass list.
  const { username, password } = new URL(url);
  if (username || password) {
    decodeURIComponent(username);
    decodeURIComponent(password);
  }
  const noProxyList = (env.no_proxy || env.NO_PROXY) as string | undefined;
  return {
    bypassList: noProxyList
      ? noProxyList.split(',').map((entry) => entry.trim().toLowerCase())
      : [],
  };
}

/** `internal/http.js:143` `shouldUseProxy`. */
function shouldUseProxy(config: ProxyConfig, hostname: string, port: unknown): boolean {
  if (config.bypassList.length === 0) return true;
  const host = hostname.toLowerCase();
  const hostWithPort = port ? `${host}:${port}` : host;
  for (const entry of config.bypassList) {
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

/** `internal/http.js:233` */
export function checkShouldUseProxy(config: ProxyConfig | null | undefined, options: Env): boolean {
  if (!config) return false;
  if (options.socketPath) return false;
  return shouldUseProxy(config, String(options.host || 'localhost'), options.port);
}
