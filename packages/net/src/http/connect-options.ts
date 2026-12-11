/**
 * The options Node v24.16.0 connects with (`net.createConnection`; an https
 * agent's `tls.connect`), classified for the transport (ADR-0600): the request's
 * own target rides it, a value the transport cannot apply refuses by name. A key
 * Node's connect does not read is ignored, as Node ignores it.
 */
import { NotImplementedError } from '@riftydev/io';
import { isIP } from '../ip-address.ts';

type Options = Record<string, unknown>;

// What Node v24.16.0's connect reads (`net.createConnection`; https: `tls.connect`,
// `tls.createSecureContext`), each line cited to the `lib/` site (path:line of the
// function head) it is read at; a key read at several sites sits once. Parity
// `http/connect-options-keys` prints every key those sites read and fails on one
// not classified here.
const list = (keys: string): string[] => keys.trim().split(/ +/);
/** Refused by name unless inert. */
const NET_KEYS = /* @__PURE__ */ list(
  /* net.js:364 Socket */ 'fd handle blockList onread manualStart pauseOnCreate typeOfService ' +
    /* net.js:364 Socket */ 'signal allowHalfOpen objectMode readableObjectMode writableObjectMode ' +
    /* internal/streams/state.js:33 getHighWaterMark (+ duplexKey) */ 'highWaterMark readableHighWaterMark writableHighWaterMark ' +
    /* internal/streams/readable.js:264 ReadableState, writable.js:302 WritableState */ 'encoding defaultEncoding ' +
    /* internal/streams/duplex.js:64, readable.js:322, writable.js:390 */ 'read write writev final destroy construct ' +
    /* net.js:1369 lookupAndConnect */ 'localAddress localPort',
);
/** Refused by name unless inert; no effect for an IP-literal host (Node skips the lookup). */
const LOOKUP_KEYS = /* @__PURE__ */ list(
  /* net.js:1369 lookupAndConnect */ 'lookup family hints autoSelectFamily autoSelectFamilyAttemptTimeout',
);
/** https only: refused by name unless inert. */
const TLS_KEYS = /* @__PURE__ */ list(
  /* internal/tls/wrap.js:1721 connect */ 'ALPNProtocols checkServerIdentity enableTrace pskCallback ' +
    /* internal/tls/wrap.js:1721 connect */ 'requestOCSP secureContext session socket singleUse ' +
    /* internal/tls/common.js:96 createSecureContext */ 'honorCipherOrder maxVersion minVersion secureOptions secureProtocol ' +
    /* internal/tls/secure-context.js:129 configSecureContext */ 'allowPartialTrustChain ca cert ciphers clientCertEngine ' +
    /* internal/tls/secure-context.js:129 configSecureContext */ 'crl dhparam ecdhCurve key passphrase pfx privateKeyEngine ' +
    /* internal/tls/secure-context.js:129 configSecureContext */ 'privateKeyIdentifier sessionIdContext sessionTimeout sigalgs ticketKeys',
);
/** Decided one by one in `connectRefusal`: the route, and a default the transport holds. */
const CHECKED = /* @__PURE__ */ list(
  /* net.js:285 normalizeArgs, net.js:1281 Socket.prototype.connect, net.js:1369 */ 'host port path ' +
    /* net.js:364 Socket, internal/streams/duplex.js:64 */ 'noDelay readable writable ' +
    /* internal/tls/wrap.js:1721 connect */ 'rejectUnauthorized minDHSize servername',
);
/**
 * No effect whatever their value: `Socket` overrides `emitClose`/`autoDestroy`/`decodeStrings`;
 * the exchange applies `timeout`; TCP keep-alive is the transport's own (on, compat `http.md`).
 */
const NO_EFFECT = /* @__PURE__ */ list(
  /* net.js:364 Socket */ 'emitClose autoDestroy decodeStrings keepAlive keepAliveInitialDelay ' +
    /* net.js:239 connect */ 'timeout',
);
/** Every key classified here. A function: a spread at module level would keep the lists in every bundle. */
export function classifiedConnectKeys(): ReadonlySet<string> {
  return new Set([...NET_KEYS, ...LOOKUP_KEYS, ...TLS_KEYS, ...CHECKED, ...NO_EFFECT]);
}
const tlsNamed = (key: string): boolean =>
  TLS_KEYS.includes(key) ||
  key === 'rejectUnauthorized' ||
  key === 'minDHSize' ||
  key === 'servername';

/** No effect over the transport: the default, or the state both transports hold (compat `http.md`). */
function inert(key: string, value: unknown): boolean {
  if (key === 'autoSelectFamily') return value == null || value === true;
  if (value === undefined || value === null || value === false) return true;
  return value === 0 && ['family', 'hints', 'localPort', 'typeOfService'].includes(key);
}

const lower = (host: unknown): string =>
  String(host || 'localhost')
    .replace(/^\[(.*)\]$/, '$1')
    .toLowerCase();

/**
 * Why the transport cannot carry a connect with `options`, or `undefined` when
 * it can: `target` is the request's own host/port; `agentOptions` names whose
 * option it is (`http.Agent.x` / `http.request.x`).
 */
export function connectRefusal(
  options: Options,
  target: { readonly host: string; readonly port: number },
  tls: boolean,
  agentOptions?: Options,
): NotImplementedError | undefined {
  // A route the agent changed is its own; any other key is whoever set it.
  const agent = (key: string): boolean =>
    key === 'host' || key === 'port' || (agentOptions !== undefined && key in agentOptions);
  const refuse = (key: string, hint: string): NotImplementedError =>
    new NotImplementedError(
      tls && tlsNamed(key)
        ? `node:https.${agent(key) ? 'Agent.' : ''}${key}`
        : `http.${agent(key) ? 'Agent' : 'request'}.${key}`,
      hint,
    );
  // `net.js` `lookupAndConnect`: `options.host || 'localhost'`, the port as `validatePort` takes it.
  if (lower(options.host) !== lower(target.host)) {
    return refuse(
      'host',
      `the agent connects to ${options.host}, not the request's ${target.host}`,
    );
  }
  if (Number(options.port) !== target.port) {
    return refuse(
      'port',
      `the agent connects to port ${options.port}, not the request's ${target.port}`,
    );
  }
  if (options.path != null) {
    return refuse(options.socketPath != null ? 'socketPath' : 'path', 'rifty has no IPC sockets');
  }
  const transport = 'the transport owns the connection and cannot apply it';
  const keys = isIP(lower(options.host)) ? NET_KEYS : [...NET_KEYS, ...LOOKUP_KEYS];
  for (const key of keys) if (!inert(key, options[key])) return refuse(key, transport);
  if (options.noDelay === false)
    return refuse('noDelay', 'the transport connects with TCP_NODELAY');
  if (options.readable === false || options.writable === false) {
    return refuse(options.readable === false ? 'readable' : 'writable', transport);
  }
  if (!tls) return undefined;
  const fetchTls = 'the page fetch performs its own validated TLS';
  for (const key of TLS_KEYS) if (!inert(key, options[key])) return refuse(key, fetchTls);
  if (options.rejectUnauthorized === false) return refuse('rejectUnauthorized', fetchTls);
  if (options.minDHSize != null && options.minDHSize !== 1024) return refuse('minDHSize', fetchTls);
  const servername = options.servername;
  if (servername && lower(servername) !== lower(target.host)) return refuse('servername', fetchTls);
  return undefined;
}
