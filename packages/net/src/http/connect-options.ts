/**
 * The options Node v24.16.0 connects with (`net.createConnection`; an https
 * agent's `tls.connect`), transcribed read site by read site for the transport
 * (ADR-0600): JS validation throws Node's error, in Node's order; one
 * Node applies (its own "set" predicate) refuses by name; the rest has no effect
 * over the transport. The request's own target rides it.
 */
import {
  Buffer,
  NotImplementedError,
  loadBuiltin,
  normalizeEncoding,
  unknownEncodingError,
} from '@riftydev/io';
import { isIP } from '../ip-address.ts';
import { invalidArgType, nodeError, outOfRange, received } from './client-headers.ts';

type Options = Record<string, unknown>;
type Target = { readonly host: string; readonly port: number };
/** Read by: `net` the http socket only; `tls` an https agent's `tls.connect`; `ctx` its `createSecureContext` (skipped for a `secureContext`); `both`. */
export type ConnectSite = 'net' | 'both' | 'tls' | 'ctx';
export interface ConnectOption {
  readonly key: string;
  readonly on: ConnectSite;
  /** Node applies the value: refused by name. Absent: no effect over the transport. */
  readonly set?: (v: unknown, o: Options, target: Target) => boolean;
  /** Node's validation at the read site: throws Node's error. */
  readonly check?: (v: unknown, o: Options) => unknown;
}

// `internal/validators.js` and the `internal/errors.js` codes they throw.
function fail(code: string, message: string, Ctor = TypeError): never {
  throw nodeError(new Ctor(message), code);
}
function inspect(v: unknown): string {
  // Node: `inspect(value)`; `util` is the guest's (a bare `@riftydev/net` has none).
  const util = loadBuiltin('util')?.inspect as ((v: unknown) => string) | undefined;
  const shown = util ? util(v) : typeof v === 'string' ? `'${v}'` : String(v);
  return shown.length > 128 ? `${shown.slice(0, 128)}...` : shown;
}
function argValue(name: string, v: unknown, reason = 'is invalid'): never {
  const kind = name.includes('.') ? 'property' : 'argument';
  fail('ERR_INVALID_ARG_VALUE', `The ${kind} '${name}' ${reason}. Received ${inspect(v)}`);
}
function type(name: string, expected: string, v: unknown): never {
  throw invalidArgType(name, expected, v);
}
const num = (v: unknown, name: string, min?: number): void => {
  if (typeof v !== 'number') type(name, 'of type number', v);
  else if (min !== undefined && !(v >= min)) throw outOfRange(name, `>= ${min}`, v);
};
const int = (v: unknown, name: string, min: number, max: number): void => {
  if (typeof v !== 'number') type(name, 'of type number', v);
  else if (!Number.isInteger(v)) throw outOfRange(name, 'an integer', v);
  else if (v < min || v > max) throw outOfRange(name, `>= ${min} && <= ${max}`, v);
};
const int32 = (v: unknown, name: string, min = -2147483648, max = 2147483647): void =>
  int(v, name, min, max);
const str = (v: unknown, name: string): void => {
  if (typeof v !== 'string') type(name, 'of type string', v);
};
const fn = (v: unknown, name: string): void => {
  if (typeof v !== 'function') type(name, 'of type function', v);
};
/** `internal/tls/secure-context.js:67` validateKeyOrCertOption */
const pem = (name: string, v: unknown): void => {
  if (typeof v !== 'string' && !ArrayBuffer.isView(v))
    type(name, 'of type string or an instance of Buffer, TypedArray, or DataView', v);
};
const each = (v: unknown, name: string): void => {
  for (const item of Array.isArray(v) ? v : [v]) pem(name, item);
};
const strOrNull = 'of type string or one of null or undefined';
const hwm = (v: unknown, name: string): void => {
  if (v != null && !(Number.isInteger(v) && (v as number) >= 0)) argValue(name, v);
};
/** `internal/tls/common.js:56` toV */
const version = (v: unknown, which: string): void => {
  if (v != null && !['TLSv1', 'TLSv1.1', 'TLSv1.2', 'TLSv1.3'].includes(v as string)) {
    const message = `${JSON.stringify(v)} is not a valid ${which} TLS protocol version`;
    fail('ERR_TLS_INVALID_PROTOCOL_VERSION', message);
  }
};
const hostOf = (o: { readonly host?: unknown }): string =>
  String(o.host || 'localhost').toLowerCase();
/** `net.js:1415`: an IP-literal host skips the lookup and every key it reads. */
const named = (o: Options): boolean => !isIP(hostOf(o));
const dnsFamily = (v: unknown): unknown => (v === 'IPv4' ? 4 : v === 'IPv6' ? 6 : v);
const truthy = (v: unknown): boolean => !!v;
const given = (v: unknown): boolean => v != null;
const isFn = (v: unknown): boolean => typeof v === 'function';
const row = (
  key: string,
  on: ConnectSite,
  set?: ConnectOption['set'],
  check?: ConnectOption['check'],
): ConnectOption => ({ key, on, set, check });

/**
 * Every key Node v24.16.0's connect reads, in its read order (https: `tls.connect`
 * `internal/tls/wrap.js:1721`, its `TLSSocket`'s `net.Socket`, `Socket.prototype.connect`;
 * http: `net.connect` `net.js:239`), each cited `lib/` path:line. Parity
 * `http/connect-options-keys` fails on a key Node reads that is missing here.
 */
// Pure: built only in a bundle that reads it (a module-level call list stays in every bundle).
export const CONNECT_OPTIONS: readonly ConnectOption[] = /* @__PURE__ */ (() => [
  // internal/tls/wrap.js:1749 `rejectUnauthorized !== false`
  row('rejectUnauthorized', 'tls', (v) => v === false),
  // internal/tls/wrap.js:1729 default spread (an own `undefined` overrides it), :1738 validateFunction
  row(
    'checkServerIdentity',
    'tls',
    (_, o) => 'checkServerIdentity' in o,
    (v, o) => 'checkServerIdentity' in o && fn(v, 'options.checkServerIdentity'),
  ),
  // internal/tls/wrap.js:1729 default 1024, :1739 validateNumber(min 1)
  row(
    'minDHSize',
    'tls',
    (v, o) => 'minDHSize' in o && v !== 1024,
    (v, o) => 'minDHSize' in o && num(v, 'options.minDHSize', 1),
  ),
  // internal/tls/wrap.js:1735: written, never read back
  row('singleUse', 'tls'),
  // internal/tls/wrap.js:1741 `options.secureContext || createSecureContext(options)`
  row('secureContext', 'tls', truthy),
  // internal/tls/common.js:107
  row('honorCipherOrder', 'ctx', truthy),
  // internal/tls/common.js:78, :86 init (a string is a method name: OpenSSL's)
  row(
    'secureProtocol',
    'ctx',
    (v) => typeof v === 'string',
    (v, o) => {
      if (!v) return;
      for (const other of [o.minVersion, o.maxVersion]) {
        if (other == null) continue;
        const message = `TLS protocol version ${JSON.stringify(other)} conflicts with secureProtocol ${JSON.stringify(v)}`;
        fail('ERR_TLS_PROTOCOL_VERSION_CONFLICT', message);
      }
    },
  ),
  // internal/tls/common.js:87 toV
  row('minVersion', 'ctx', given, (v) => version(v, 'minimum')),
  row('maxVersion', 'ctx', given, (v) => version(v, 'maximum')),
  // internal/tls/common.js:90 validateInteger (:107 ORs a bit in first)
  row('secureOptions', 'ctx', truthy, (v, o) => {
    if (v && !o.honorCipherOrder) int(v, 'secureOptions', -(2 ** 53 - 1), 2 ** 53 - 1);
  }),
  // internal/tls/secure-context.js:156 validateString, :165 processCiphers (list: OpenSSL's)
  row('ciphers', 'ctx', truthy, (v) => {
    if (v == null) return;
    str(v, 'options.ciphers');
    const list = ((v as string) || 'x').split(':');
    if (list.every((c) => c === '')) argValue('options.ciphers', list);
  }),
  // internal/tls/secure-context.js:180, :186, :190 (PEM: OpenSSL's)
  row('ca', 'ctx', truthy, (v) => v && each(v, 'options.ca')),
  row('allowPartialTrustChain', 'ctx', truthy),
  row('cert', 'ctx', truthy, (v) => v && each(v, 'options.cert')),
  // internal/tls/secure-context.js:198, setKey :89 (PEM: OpenSSL's); passphrase read only with key/pfx
  row('key', 'ctx', truthy, (v, o) => {
    if (!v) return;
    for (const k of Array.isArray(v) ? v : [v]) {
      const item = (Array.isArray(v) ? k : undefined) as
        | { pem?: unknown; passphrase?: unknown }
        | null
        | undefined;
      pem('options.key', item?.pem !== undefined ? item.pem : k);
      const pass = item?.passphrase !== undefined ? item.passphrase : o.passphrase;
      if (pass != null) str(pass, 'options.passphrase');
    }
  }),
  row('passphrase', 'ctx'),
  // internal/tls/secure-context.js:213 (list: OpenSSL's)
  row('sigalgs', 'ctx', given, (v) => {
    if (v == null) return;
    str(v, 'options.sigalgs');
    if (v === '') argValue('options.sigalgs', v);
  }),
  // internal/tls/secure-context.js:222 (engine: OpenSSL's); privateKeyEngine read only with it
  row('privateKeyIdentifier', 'ctx', given, (v, o) => {
    if (v == null) return;
    const engine = o.privateKeyEngine;
    if (engine == null) argValue('options.privateKeyEngine', engine);
    if (o.key) argValue('options.privateKeyIdentifier', v);
    if (typeof v !== 'string') type('options.privateKeyIdentifier', strOrNull, v);
    if (typeof engine !== 'string') type('options.privateKeyEngine', strOrNull, engine);
  }),
  row('privateKeyEngine', 'ctx'),
  // internal/tls/secure-context.js:251 validateString, defaulted only for `undefined` (curve: OpenSSL's)
  row(
    'ecdhCurve',
    'ctx',
    (v) => v !== undefined,
    (v) => v !== undefined && str(v, 'options.ecdhCurve'),
  ),
  // internal/tls/secure-context.js:254, :261 (PEM: OpenSSL's)
  row('dhparam', 'ctx', given, (v) => v != null && pem('options.dhparam', v)),
  row('crl', 'ctx', given, (v) => v != null && each(v, 'options.crl')),
  // internal/tls/secure-context.js:273
  row('sessionIdContext', 'ctx', given, (v) => v != null && str(v, 'options.sessionIdContext')),
  // internal/tls/secure-context.js:278 (PKCS#12: OpenSSL's)
  row('pfx', 'ctx', given, (v) => {
    // secure-context.js:280 reads the first entry before OpenSSL parses its payload.
    if (Array.isArray(v) && 0 in v && v[0] == null)
      throw new TypeError(`Cannot read properties of ${String(v[0])} (reading 'buf')`);
  }),
  // internal/tls/secure-context.js:296 (engine: OpenSSL's)
  row(
    'clientCertEngine',
    'ctx',
    (v) => typeof v === 'string',
    (v) => v != null && typeof v !== 'string' && type('options.clientCertEngine', strOrNull, v),
  ),
  // internal/tls/secure-context.js:307 validateBuffer
  row('ticketKeys', 'ctx', given, (v) => {
    if (v == null) return;
    if (!ArrayBuffer.isView(v))
      type('options.ticketKeys', 'an instance of Buffer, TypedArray, or DataView', v);
    else if (v.byteLength !== 48)
      argValue('options.ticketKeys', v.byteLength, 'must be exactly 48 bytes');
  }),
  // internal/tls/secure-context.js:318
  row('sessionTimeout', 'ctx', given, (v) => v != null && int32(v, 'options.sessionTimeout', 0)),
  // internal/tls/wrap.js:1743: a given socket is wrapped, not connected
  row('socket', 'tls', truthy),
  // internal/tls/wrap.js:530 validateBoolean
  row(
    'enableTrace',
    'tls',
    (v) => v === true,
    (v) => v != null && typeof v !== 'boolean' && type('options.enableTrace', 'of type boolean', v),
  ),
  // internal/tls/wrap.js:542 (protocol list: OpenSSL's)
  row('ALPNProtocols', 'tls', truthy, (v) => {
    if (!v || ArrayBuffer.isView(v)) return;
    if (!Array.isArray(v)) throw new TypeError('Must give a Buffer as first argument');
    for (const [index, protocol] of v.entries()) {
      const length =
        typeof protocol === 'string'
          ? Buffer.byteLength(protocol)
          : ArrayBuffer.isView(protocol) || protocol instanceof ArrayBuffer
            ? protocol.byteLength
            : type('string', 'of type string or an instance of Buffer or ArrayBuffer', protocol);
      if (length > 255)
        fail(
          'ERR_OUT_OF_RANGE',
          `The byte length of the protocol at index ${index} exceeds the maximum length. It must be <= 255. Received ${length}`,
          RangeError,
        );
    }
    if (v.some((protocol) => typeof protocol !== 'string'))
      fail('ERR_INVALID_ARG_TYPE', 'argument must be a string');
  }),
  // net.js:366, :372 (the http socket's; a TLSSocket's gets a fixed subset, internal/tls/wrap.js:589)
  row(
    'objectMode',
    'net',
    undefined,
    (v) => v && argValue('options.objectMode', v, 'is not supported'),
  ),
  row(
    'readableObjectMode',
    'net',
    undefined,
    (v) => v && argValue('options.readableObjectMode', v, 'is not supported'),
  ),
  row(
    'writableObjectMode',
    'net',
    undefined,
    (v) => v && argValue('options.writableObjectMode', v, 'is not supported'),
  ),
  // net.js:381 validateNumber; TCP keep-alive is the transport's own (compat `http.md`)
  row(
    'keepAliveInitialDelay',
    'both',
    undefined,
    (v) => v !== undefined && num(v, 'options.keepAliveInitialDelay'),
  ),
  // net.js:413 Boolean()
  row('allowHalfOpen', 'both', truthy),
  // net.js:415: overridden
  row('emitClose', 'net'),
  row('autoDestroy', 'net'),
  row('decodeStrings', 'net'),
  // internal/streams/readable.js:280 → state.js:33 getHighWaterMark (named `readableHighWaterMark`)
  row('highWaterMark', 'both', given, (v) => hwm(v, 'options.readableHighWaterMark')),
  row(
    'readableHighWaterMark',
    'net',
    (v, o) => o.highWaterMark == null && v != null,
    (v, o) => o.highWaterMark == null && hwm(v, 'options.readableHighWaterMark'),
  ),
  // internal/streams/readable.js:297
  row(
    'defaultEncoding',
    'net',
    (v) => !(v == null || v === 'utf8' || v === 'utf-8'),
    (v) => {
      if (v == null || v === 'utf8' || v === 'utf-8') return;
      if (typeof v !== 'string' || v === '' || normalizeEncoding(v) === undefined)
        throw unknownEncodingError(v);
    },
  ),
  // internal/streams/readable.js:310; _http_agent.js:381 sets it null
  row('encoding', 'net'),
  // internal/streams/writable.js:317
  row(
    'writableHighWaterMark',
    'net',
    (v, o) => o.highWaterMark == null && v != null,
    (v, o) => o.highWaterMark == null && hwm(v, 'options.writableHighWaterMark'),
  ),
  // internal/streams/duplex.js:92, :98, :105-121
  row('readable', 'net', (v) => v === false),
  row('writable', 'net', (v) => v === false),
  row('read', 'net', isFn),
  row('write', 'net', isFn),
  row('writev', 'net', isFn),
  row('destroy', 'net', isFn),
  row('final', 'net', isFn),
  row('construct', 'net', isFn),
  // internal/streams/duplex.js:123 addAbortSignal → validateAbortSignal; net.js:504
  row('signal', 'both', truthy, (v) => {
    if (v && (typeof v !== 'object' || !('aborted' in v)))
      type('signal', 'an instance of AbortSignal', v);
  }),
  // net.js:421, :424 → createHandle validateInt32(fd, 'fd', 0)
  row('handle', 'net', truthy),
  row(
    'fd',
    'net',
    (v, o) => !o.handle && v !== undefined,
    (v, o) => !o.handle && v !== undefined && int32(v, 'fd', 0),
  ),
  // net.js:462
  row('onread', 'both', (v) => {
    const r = v as { buffer?: unknown; callback?: unknown } | null;
    return (
      r !== null &&
      typeof r === 'object' &&
      (r.buffer instanceof Uint8Array || isFn(r.buffer)) &&
      isFn(r.callback)
    );
  }),
  // net.js:475 Boolean(); _http_agent.js:102 defaults it true; the transport sets TCP_NODELAY
  row('noDelay', 'both', (v) => !v),
  // net.js:476: TCP keep-alive is the transport's own (compat `http.md`)
  row('keepAlive', 'both'),
  // net.js:478
  row(
    'typeOfService',
    'net',
    (v) => v !== undefined,
    (v) => v !== undefined && int32(v, 'options.typeOfService', 0, 255),
  ),
  // net.js:494, :499: read only with a handle
  row('pauseOnCreate', 'net'),
  row('manualStart', 'net'),
  // net.js:515: rifty has no net.BlockList, so no value is one
  row('blockList', 'net', truthy, (v) => v && type('options.blockList', 'an net.BlockList', v)),
  // internal/tls/wrap.js:937, :892, :1121 (TLSSocket `_init`; session: OpenSSL's)
  row('pskCallback', 'tls', truthy, (v) => v && fn(v, 'pskCallback')),
  row('session', 'tls', truthy, (v) => {
    if (v && !ArrayBuffer.isView(v)) fail('ERR_INVALID_ARG_TYPE', 'Session must be a buffer');
  }),
  row('requestOCSP', 'tls', truthy),
  // net.js:245 (internal/tls/wrap.js:1778) setTimeout → getTimerDuration; the exchange applies it
  row('timeout', 'both', undefined, (v) => {
    if (!v) return;
    if (typeof v !== 'number') type('msecs', 'of type number', v);
    else if (v < 0 || !Number.isFinite(v))
      throw outOfRange('msecs', 'a non-negative finite number', v);
  }),
  // net.js:1311 ERR_MISSING_ARGS, :1324 `pipe = !!path`
  row('path', 'both', truthy, (v, o) => {
    if (o.port === undefined && v == null) {
      fail('ERR_MISSING_ARGS', 'The "options" or "port" or "path" argument must be specified');
    }
    if (v) str(v, 'options.path');
  }),
  // net.js:1371 `options.host || 'localhost'`
  row(
    'host',
    'both',
    (_, o, t) => hostOf(o) !== hostOf(t),
    (_, o) => str(o.host || 'localhost', 'options.host'),
  ),
  // net.js:1376
  row('localAddress', 'both', truthy, (v) => {
    if (v && !isIP(v as string)) fail('ERR_INVALID_IP_ADDRESS', `Invalid IP address: ${String(v)}`);
  }),
  // net.js:1380
  row('localPort', 'both', truthy, (v) => v && num(v, 'options.localPort')),
  // net.js:1384 validatePort, `port |= 0`
  row(
    'port',
    'both',
    (v, _, t) => ((v as number) | 0) !== t.port,
    (v) => {
      if (v === undefined) return;
      if (typeof v !== 'number' && typeof v !== 'string')
        type('options.port', 'one of type number or string', v);
      if ((typeof v === 'string' && v.trim() === '') || +v !== +v >>> 0 || +v > 0xffff) {
        const message = `Port should be >= 0 and < 65536. ${received(v)}.`;
        fail('ERR_SOCKET_BAD_PORT', message, RangeError);
      }
    },
  ),
  // net.js:1394, :1400 (read before the IP check)
  row(
    'autoSelectFamily',
    'both',
    (v, o) => v === false && named(o),
    (v) =>
      v != null && typeof v !== 'boolean' && type('options.autoSelectFamily', 'of type boolean', v),
  ),
  row(
    'autoSelectFamilyAttemptTimeout',
    'both',
    (v, o) => v != null && named(o),
    (v) => v != null && int32(v, 'options.autoSelectFamilyAttemptTimeout', 1),
  ),
  // net.js:1424 validateFunction
  row(
    'lookup',
    'both',
    (v, o) => v != null && named(o),
    (v, o) => v != null && named(o) && fn(v, 'options.lookup'),
  ),
  // net.js:1430 `hints || 0` → dns.js lookup validateNumber, validateHints (flags: the OS's)
  row(
    'hints',
    'both',
    (v, o) => !!v && named(o),
    (v, o) => {
      if (!v || !named(o) || o.lookup) return;
      num(v, 'options.hints');
      // dns.js:168 → internal/dns/utils.js validateHints, Linux ADDRCONFIG | ALL | V4MAPPED.
      const hints = (v as number) >>> 0;
      if (hints & ~(32 | 16 | 8)) argValue('hints', hints);
    },
  ),
  // net.js:1429 socketToDnsFamily → dns.js lookup validateOneOf(0, 4, 6)
  row(
    'family',
    'both',
    (v, o) => [4, 6].includes(dnsFamily(v) as number) && named(o),
    (v, o) => {
      const family = dnsFamily(v);
      if (family != null && named(o) && !o.lookup && ![0, 4, 6].includes(family as number))
        argValue('options.family', family, 'must be one of: 0, 4, 6');
    },
  ),
  // internal/tls/wrap.js:1790 setServername validateString(name, 'name'); '' sends no SNI (fetch always does)
  row(
    'servername',
    'tls',
    (v, o, t) => (v === '' ? named(o) : !!v && String(v).toLowerCase() !== hostOf(t)),
    (v) => v && str(v, 'name'),
  ),
])();

/** Every key classified here. */
export function classifiedConnectKeys(): ReadonlySet<string> {
  return new Set(CONNECT_OPTIONS.map((r) => r.key));
}

/**
 * Node's validation of the connect `options` (throws Node's error), then why the
 * transport cannot carry the connect, or `undefined` when it can: `target` is the
 * request's own host/port; `agentOptions` names whose option it is
 * (`http.Agent.x` / `http.request.x`).
 */
export function connectRefusal(
  options: Options,
  target: Target,
  tls: boolean,
  agentOptions?: Options,
): NotImplementedError | undefined {
  const rows = CONNECT_OPTIONS.filter((r) =>
    r.on === 'both'
      ? true
      : r.on === 'net'
        ? !tls
        : tls && (r.on === 'tls' || !options.secureContext),
  );
  // net.js:1324: pipe connections skip lookupAndConnect, including port validation.
  let skipConnect = false;
  let pipe = false;
  for (const r of rows) {
    // internal/tls/wrap.js:1776 skips timeout and connect for an existing socket.
    if (r.key === 'timeout' && tls && options.socket) skipConnect = true;
    if (r.key === 'servername' || (!skipConnect && !pipe)) r.check?.(options[r.key], options);
    if (r.key === 'path' && !skipConnect && options.path) pipe = true;
  }
  const r = rows.find((r) => (pipe ? r.key === 'path' : r.set?.(options[r.key], options, target)));
  if (r === undefined) return undefined;
  const key = r.key === 'path' && options.socketPath != null ? 'socketPath' : r.key;
  // A route the agent changed is its own; any other key is whoever set it.
  const agent =
    key === 'host' || key === 'port' || (agentOptions !== undefined && key in agentOptions);
  const fetchTls = r.on === 'tls' || r.on === 'ctx';
  const name = fetchTls
    ? `node:https.${agent ? 'Agent.' : ''}${key}`
    : `http.${agent ? 'Agent' : 'request'}.${key}`;
  const hint =
    key === 'host' || key === 'port'
      ? `the agent connects to ${String(options[key])}, not the request's ${String(target[key])}`
      : r.key === 'path'
        ? 'rifty has no IPC sockets'
        : key === 'noDelay'
          ? 'the transport connects with TCP_NODELAY'
          : fetchTls
            ? 'the page fetch performs its own validated TLS'
            : 'the transport owns the connection and cannot apply it';
  return new NotImplementedError(name, hint);
}
