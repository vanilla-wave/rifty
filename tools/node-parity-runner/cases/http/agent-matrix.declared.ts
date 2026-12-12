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

/** The option a cell names: its last segment, without `=value`/`@condition`. */
const last = (id: string): string => id.slice(id.lastIndexOf('/') + 1).replace(/[=@].*$/, '');
const OWN_CONNECTIONS =
  "the agent's own connect runs, as in Node, and reaches rifty's net.connect, which has no socket to open (backlog net/http-agent-connect-intent)";
const WHERE_NODE_CONNECTS =
  "decided at the base createConnection, on the options Node would connect with: the transport goes to the request's own target and cannot apply this option, so the connect is refused by name (ADR-0600)";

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
    for (const fresh of ['createSocket', 'getName'])
      if (seen.includes(fresh)) for (let i = 0; i < reuses; i++) seen.push(fresh);
    return `saw ${seen.filter(Boolean).join(';')}`;
  });
}

const RULES: readonly Rule[] = [
  {
    match: /^request\/loopback\/proxy-owner\/(wrapped|inherited|getter|noHeaders)$/,
    verdict: 'declared',
    why: 'The request exposes the same proxy state. Only the proxy connection is refused.',
    // With setDefaultHeaders:false Node reaches the proxy without Host (HTTP 400).
    rifty: (node, id) =>
      node.replace(
        id.endsWith('/noHeaders') ? / \|\| proxy 400 ""$/ : / \|\| proxy 200 "other"$/,
        ' || http.Agent.proxyEnv',
      ),
  },
  {
    match: /^request\/loopback\/(wrapped-tls\/(omitted|invalid)|tls-http-protocol)$/,
    verdict: 'refused',
    why: 'Neither wrapping a supplied stream with TLS nor connecting TLS to a loopback port is available.',
    feature: (id) =>
      id.endsWith('tls-http-protocol') ? 'node:https.loopback' : 'node:https.socket',
  },
  {
    match:
      /^request\/loopback\/(url-agent\/own|bracket-host\/lookup|connect-overload\/(ipc|tls-options))$/,
    verdict: 'refused',
    why: WHERE_NODE_CONNECTS,
    feature: (id) =>
      id.endsWith('/own')
        ? 'http.Agent.proxyEnv'
        : id.endsWith('/lookup')
          ? 'http.Agent.lookup'
          : id.endsWith('/ipc')
            ? 'http.Agent.path'
            : 'node:https.rejectUnauthorized',
  },
  {
    match:
      /^request\/loopback\/connect-callback\/(only\/(dead|refused|unhandled)|return\/refused)$/,
    verdict: 'declared',
    why: 'No connect callback on a rejected option or where the transport cannot prove a connection. The request must error and close once.',
    rifty: (_, id) => {
      const assigned = id.includes('/return/') ? 'socket || ' : '';
      const reason = id.endsWith('/dead')
        ? 'http.Agent.createConnection (the transport cannot report a connection before the request is sent)'
        : 'http.Agent.localAddress (the transport owns the connection and cannot apply it)';
      return `created || ${assigned}error NotImplementedError:Not implemented: ${reason} || close || total=0`;
    },
  },
  {
    match:
      /^member\/https?\/(createConnection\/call\/direct|createSocket\/call\/direct|addRequest\/call\/fake-req)$/,
    verdict: 'refused',
    why: 'the base createConnection connects only the http.request whose createSocket runs it; any other connection needs a socket layer rifty does not have',
    feature: (id) =>
      id.includes('/https/') ? 'https.Agent.createConnection' : 'http.Agent.createConnection',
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
    // Equal to Node (no row-specific rule): `passphrase`/`privateKeyEngine` Node does not read
    // without a key, `secureOptions: 0` is falsy, `privateKeyIdentifier: 'x'` throws Node's own
    // error, `servername: ''` on an IP host sends no SNI in Node either (connect-options.ts).
    match:
      /^(?!.*\/https-agent-option\/(passphrase|privateKeyEngine|privateKeyIdentifier|secureOptions|servername=empty)$).*\/(https-agent-option|http-with-https-agent-option)\//,
    verdict: 'refused',
    why: "Node applies the agent's TLS options to its own TLS connection; the page fetch performs its own validated TLS, so the option is refused as on the request (ADR-0181 D3)",
    feature: (id) => `node:https.Agent.${last(id)}`,
  },
  {
    match: /^request\/loopback\/queue-als\/onSocket-sync$/,
    verdict: 'declared',
    why: "backlog runtime-js/async-local-storage-await-context: rifty's AsyncResource captures no AsyncLocalStorage store, so agent.ts does not transcribe QueuedRequest (Node runs the queued request's socket assignment in its original async scope)",
    rifty: (node) => node.replace('onSocket=queued', 'onSocket=releasing'),
  },
  {
    match: /^request\/loopback\/queue-als\/socket-event$/,
    verdict: 'declared',
    why: "backlog runtime-js/async-local-storage-await-context: rifty's AsyncLocalStorage loses its store across async continuations, and agent.ts does not transcribe QueuedRequest",
    rifty: (node) => node.replaceAll('=queued', '=undefined'),
  },
  {
    match:
      /\/agent-option\/(host|port|socketPath|localAddress|lookup|family=6|noDelay|allowHalfOpen|typeOfService|autoSelectFamily|fd|onread|signal|highWaterMark)(=[^@]*)?$/,
    verdict: 'refused',
    why: WHERE_NODE_CONNECTS,
    feature: (id) => `http.Agent.${last(id)}`,
  },
  {
    match:
      /\/(globalAgent\/http-agent-port|override\/addRequest\+(port-copy|port-mutate|this\.options\.port))$/,
    verdict: 'refused',
    why: `the agent's addRequest/options give the connect another port; ${WHERE_NODE_CONNECTS}`,
    feature: () => 'http.Agent.port',
  },
  {
    match: /\/(request-option\/socketPath|no-agent\/request-option\/(localAddress|lookup))$/,
    verdict: 'refused',
    why: `the request's own option reaches the connect (no agent: the default agent's); ${WHERE_NODE_CONNECTS}`,
    feature: (id) => `http.request.${last(id)}`,
  },
  {
    match:
      /^request\/loopback\/globalAgent-mutate\/(options\.port|explicit-agent-options\.port|addRequest|createConnection)$/,
    verdict: 'refused',
    why: `the built-in global agent runs as any agent (ADR-0600 one path); its connect goes to another port than the request's target: ${WHERE_NODE_CONNECTS} (executing other routes: backlog net/http-agent-connect-intent)`,
    feature: () => 'http.Agent.port',
  },
  {
    match: /^request\/loopback\/globalAgent-mutate\/options\.lookup$/,
    verdict: 'refused',
    why: `the global agent's own lookup would resolve the host: ${WHERE_NODE_CONNECTS}`,
    feature: () => 'http.Agent.lookup',
  },
  {
    match: /^request\/loopback\/protocol-mismatch\/https-agent-on-http$/,
    verdict: 'refused',
    why: "an https.Agent connects with tls.connect whatever the request's protocol; a TLS connection to a loopback host has no in-browser TLS server, so it is refused, never sent as plaintext",
    feature: () => 'node:https.loopback',
  },
  {
    match: /^request\/loopback\/create-connection\/own-target$/,
    verdict: 'declared',
    why: "not equal: the createConnection function is not called (Node calls=1, rifty calls=0, _http_client.js:220,420); the request rides the default agent to the URL's target, the same target this function connects to (backlog net/http-client-socket-options)",
    rifty: (node) => node.replace(/ calls=1$/, ' calls=0'),
  },
  {
    match: /^request\/loopback\/create-connection\/other-target$/,
    verdict: 'declared',
    why: "a declared SILENT difference (wrong destination): Node's createConnection connects to another server and the request goes there; rifty does not call it and goes to the URL's target. Owner: backlog net/http-agent-connect-intent",
    rifty: () => 'status 200 body {"m":"GET","u":"/echo"," calls=0',
  },
  {
    match: /^request\/loopback\/create-connection\/(throws|returns-nothing)$/,
    verdict: 'declared',
    why: "the createConnection function is not called (Node: its throw is the request's error / no socket means no answer); rifty rides the default agent to the URL's target (backlog net/http-client-socket-options)",
    rifty: () => 'status 200 body {"m":"GET","u":"/echo"," calls=0',
  },
  {
    match: /\/agent-option\/proxyEnv$/,
    verdict: 'refused',
    why: "a proxyEnv agent's createConnection connects to the proxy; rifty has no socket to it",
    feature: () => 'http.Agent.proxyEnv',
  },
  {
    match: /\/(package\/http-proxy-agent|(globalAgent|defaultAgent)\/http-proxy-agent(\/.*)?)$/,
    verdict: 'refused',
    why: "http-proxy-agent's connect re-renders the request head (`req._implicitHeader()`, then `outputData`) before its net.connect; rifty keeps no head string (backlog net/http-agent-connect-intent)",
    feature: () => 'http.ClientRequest._implicitHeader',
  },
  {
    match: /^request\/loopback\/package\/socks-proxy-agent$/,
    verdict: 'refused',
    why: "socks-proxy-agent's own connect runs, as in Node, and reaches rifty's net.Socket, which has no socket to open (backlog net/http-agent-connect-intent)",
    feature: () => 'net.Socket.connect',
  },
  {
    match: /^request\/egress\/package\/socks-proxy-agent$/,
    verdict: 'refused',
    why: "socks-proxy-agent's own connect runs, as in Node, and resolves the target first; rifty's dns.lookup is refused (backlog net/http-agent-connect-intent)",
    feature: () => "dns.lookup('HOST')",
  },
  {
    match: /^request\/egress\/globalAgent\/https-proxy-agent$/,
    verdict: 'declared',
    why: "agent-base's `protocol` getter sniffs the call stack for Node's `node:https` frame, which rifty's https module does not show, so the agent claims http: and the request's protocol check throws, before its own connect (backlog net/http-agent-connect-intent)",
    rifty: () =>
      'THROW TypeError ERR_INVALID_PROTOCOL: Protocol "https:" not supported. Expected "http:" || proxy=none',
  },
  {
    match: /\/(override\/(createConnection|own createConnection property)|package\/.*)$/,
    verdict: 'refused',
    why: OWN_CONNECTIONS,
    feature: () => 'net.connect',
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
    match: /^request\/egress\/agent\.destroy\(\)\/at-response$/,
    verdict: 'declared',
    why: "fetch hands the body after the head: Node's first read already held this short body when the socket is destroyed at 'response'; the transport has not read it, so the response breaks off (ECONNRESET)",
    rifty: (node) =>
      `${node.slice(0, node.indexOf(' status '))} no answer events socket,response 200,close,res-error ECONNRESET`,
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
    const named = `NotImplementedError: Not implemented: ${rule.feature?.(id)}`;
    // The feature, then its hint (` (…`) or nothing more.
    const at = (part: string, head: string): boolean =>
      part === head || part.startsWith(`${head} (`);
    const matches = (rifty: string): boolean =>
      rifty
        .split(' || ')
        .some(
          (part) => at(part, `THROW ${named}`) || at(part, `error ${named.replace(': ', ':')}`),
        );
    return { verdict: 'refused', why: rule.why, expected: `…${named}…`, matches };
  }
  const expected = rule.rifty?.(node, id) ?? node;
  if (expected === node) return undefined;
  return { verdict: 'declared', why: rule.why, expected, matches: (rifty) => rifty === expected };
}
