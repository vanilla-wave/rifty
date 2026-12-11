/**
 * Agent matrix cells where rifty differs from Node, each with its verdict and
 * why (ADR-0600, compat `http.md`): `refused` — a loud `NotImplementedError`
 * naming the feature (bypassing would send the request elsewhere, drop a TLS
 * choice, or needs a socket layer); `declared` — Node's log turned into the one
 * rifty must give. A rule whose transform leaves Node's log unchanged does not
 * apply. Anything else is red.
 */

export interface Expected {
  readonly verdict: 'refused' | 'declared';
  readonly why: string;
  readonly expected: string;
  readonly matches: (rifty: string) => boolean;
}

interface Rule {
  readonly match: RegExp;
  readonly verdict: 'refused' | 'declared';
  readonly why: string;
  /** `refused`: the feature named (from the cell id). */
  readonly feature?: (id: string) => string;
  /** `declared`: Node's log → rifty's. */
  readonly rifty?: (node: string, id: string) => string;
}

const last = (id: string): string => id.slice(id.lastIndexOf('/') + 1);
const OWN_CONNECTIONS =
  'the agent creates its own connections (its createSocket/createConnection): rifty has no socket layer to give it one, and bypassing it would send a proxy agent straight out (backlog net/http-agent-connect-intent)';

/**
 * No pool (ADR-0600): a finished exchange leaves the agent's books, so
 * `freeSockets` stays empty and `totalSocketCount` counts only exchanges in
 * flight; no request is put on a pooled socket (`reusedSocket` false,
 * `keepSocketAlive`/`reuseSocket` never asked) and each one gets its own
 * exchange (one more `getName` from `createSocket` per Node reuse).
 */
function noPool(node: string): string {
  const reuses = node.split('reusedSocket true').length - 1;
  let out = node.replaceAll('reusedSocket true', 'reusedSocket false');
  out = out.replace(
    /free=\{([^}]*)\} requests=(\{[^}]*\}) total=(\d+)/g,
    (_, free: string, requests: string, total: string) => {
      const pooled = [...free.matchAll(/:(\d+)(?:,|$)/g)].reduce((n, m) => n + Number(m[1]), 0);
      return `free={} requests=${requests} total=${Number(total) - pooled}`;
    },
  );
  return out.replace(/saw (\S*)$/, (_, list: string) => {
    const seen = list.split(';').filter((s) => s !== 'keepSocketAlive' && s !== 'reuseSocket');
    if (seen.includes('getName')) for (let i = 0; i < reuses; i++) seen.push('getName');
    return `saw ${seen.filter(Boolean).join(';')}`;
  });
}

const RULES: readonly Rule[] = [
  {
    match: /^member\/https?\/createConnection\/call\/direct$/,
    verdict: 'refused',
    why: 'a connection the agent opens itself needs a socket layer rifty does not have',
    feature: (id) =>
      id.includes('/https/') ? 'https.Agent.createConnection' : 'http.Agent.createConnection',
  },
  {
    match: /^member\/https?\/(createSocket\/call\/direct|addRequest\/call\/fake-req)$/,
    verdict: 'refused',
    why: 'the agent gets a transport exchange only for an http.request it carries; anything else would need a socket',
    feature: () => 'http.Agent.createSocket',
  },
  {
    match: /^member\/https\/_(get|cache|evict)Session\//,
    verdict: 'declared',
    why: "TLS session cache: only Node's TLS createConnection uses it; the page fetch owns TLS sessions, so the methods are not carried",
    rifty: (_node, id) =>
      id.endsWith('/read')
        ? 'undefined'
        : `THROW TypeError: a.${id.includes('_getSession') ? '_getSession' : '_cacheSession'} is not a function`,
  },
  {
    match: /\/(https-agent-option|http-with-https-agent-option)\//,
    verdict: 'refused',
    why: "Node applies the agent's TLS options to its own TLS connection; the page fetch performs its own validated TLS, so the option is refused as on the request (ADR-0181 D3)",
    feature: (id) => `node:https.Agent.${last(id)}`,
  },
  {
    match: /^request\/loopback\/queue-als\/onSocket-sync$/,
    verdict: 'declared',
    why: 'backlog runtime-js/async-local-storage-await-context: AsyncResource.runInAsyncScope in misc-stubs does not capture or restore AsyncLocalStorage stores (agent.ts also omits QueuedRequest)',
    rifty: (node) => node.replace('onSocket=queued', 'onSocket=releasing'),
  },
  {
    match: /^request\/loopback\/queue-als\/socket-event$/,
    verdict: 'declared',
    why: 'backlog runtime-js/async-local-storage-await-context: AsyncLocalStorage loses store across async continuations in rifty (agent.ts also omits QueuedRequest)',
    rifty: (node) => node.replaceAll('=queued', '=undefined'),
  },
  {
    match: /\/agent-option\/(host|port|socketPath)$/,
    verdict: 'refused',
    why: "Node merges the agent's option over the request's and connects there; the transport goes to the request's URL",
    feature: (id) => `http.Agent.${last(id)}`,
  },
  {
    match: /\/agent-option\/proxyEnv$/,
    verdict: 'refused',
    why: 'a proxyEnv agent connects to the proxy; the transport goes to the URL',
    feature: () => 'http.Agent.proxyEnv',
  },
  {
    match:
      /\/(override\/(createConnection|createSocket|own createConnection property)|package\/.*)$/,
    verdict: 'refused',
    why: OWN_CONNECTIONS,
    feature: () => 'http.request.agent',
  },
  {
    match: /\/override\/addRequest\+onSocket\(net\.connect\)$/,
    verdict: 'refused',
    why: 'an agent handing the request its own socket needs a socket layer (net.connect itself is the refusal)',
    feature: () => 'net.connect',
  },
  {
    match: /\/override\/addRequest\+onSocket\(Duplex\)$/,
    verdict: 'refused',
    why: 'a request rides its own transport exchange, never a socket the agent supplies',
    feature: () => 'http.ClientRequest.onSocket',
  },
  {
    match: /\/override\/addRequest\+path$/,
    verdict: 'refused',
    why: "the agent rewrote req.path (a proxy agent's absolute form); the transport sends to the URL the request was built with",
    feature: () => 'http.request.path',
  },
  {
    match: /^request\/egress\/agent\.destroy\(\)\/at-response$/,
    verdict: 'declared',
    why: "fetch hands the body after the head: Node's first read already held this short body when the socket is destroyed at 'response'; the transport has not read it, so the response breaks off (ECONNRESET)",
    rifty: (node) =>
      `${node.slice(0, node.indexOf(' status '))} no answer events socket,response 200,close,res-error ECONNRESET`,
  },
  {
    match: /^request\/(loopback|egress)\/agent:false\/one$/,
    verdict: 'declared',
    why: "pre-existing, unchanged here: a request without an agent renders no Connection header (Node's agent:false sends close); loopback shows none, the host fetch sends its own keep-alive (backlog net/http-client-connection-header-without-agent)",
    rifty: (node, id) =>
      node.replace(
        '"conn":"close"',
        id.includes('/egress/') ? '"conn":"keep-alive"' : '"conn":null',
      ),
  },
  {
    match: /^request\//,
    verdict: 'declared',
    why: 'no pool: a finished exchange leaves the books (freeSockets empty, totalSocketCount in-flight only), no request is put on a pooled socket (reusedSocket false; keepSocketAlive/reuseSocket never asked)',
    rifty: (node) => noPool(node),
  },
];

export function expectedRifty(id: string, node: string): Expected | undefined {
  const rule = RULES.find((r) => r.match.test(id));
  if (!rule) return undefined;
  if (rule.verdict === 'refused') {
    // Thrown by the call (`THROW …`) or emitted as the request's `'error'` (`error …`).
    const named = `NotImplementedError: Not implemented: ${rule.feature?.(id)} (`;
    const matches = (rifty: string): boolean =>
      rifty
        .split(' || ')
        .some(
          (part) =>
            part.startsWith(`THROW ${named}`) ||
            part.startsWith(`error ${named.replace(': ', ':')}`),
        );
    return { verdict: 'refused', why: rule.why, expected: `…${named}…`, matches };
  }
  const expected = rule.rifty?.(node, id) ?? node;
  if (expected === node) return undefined;
  return { verdict: 'declared', why: rule.why, expected, matches: (rifty) => rifty === expected };
}
