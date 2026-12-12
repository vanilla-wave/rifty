/**
 * The connect-option boundary matrix: every key `connect-options.ts` classifies
 * × {absent, undefined, null, false, 0, '', Node's default, a valid non-default
 * value, an invalid value}, on the agent's options, on the request's (fresh
 * agent), and on the global agent mutated in place. Generated from
 * `CONNECT_OPTIONS`: a key added there gets cells, and one without samples here
 * fails (`connect-boundary-matrix.test.ts`). Http keys ride the loopback route
 * (the lookup's keys a named host), https keys an https request to a dead port.
 */
import {
  CONNECT_OPTIONS,
  type ConnectOption,
} from '../../../../packages/net/src/http/connect-options.ts';
import type { Cell } from './agent-matrix.ts';

/** Guest source per sample; `null`: Node has no such value (why beside it). */
export interface Samples {
  /** Node's default: `null` when its default is the key's absence. */
  readonly def: string | null;
  readonly valid: string | null;
  readonly invalid: string;
}

/** PEM inputs the https samples use (a test-time CA, `test-tls-ca.ts`). */
export interface Pems {
  readonly ca: string;
  readonly cert: string;
  readonly key: string;
}

const s = (def: string | null, valid: string | null, invalid: string): Samples => ({
  def,
  valid,
  invalid,
});
const FN = '() => {}';

export function samples(pem: Pems): Record<string, Samples> {
  const q = JSON.stringify;
  return {
    // net.Socket and its streams (http route).
    objectMode: s('false', null /* any truthy value throws */, 'true'),
    readableObjectMode: s('false', null /* any truthy value throws */, 'true'),
    writableObjectMode: s('false', null /* any truthy value throws */, 'true'),
    keepAliveInitialDelay: s(null, '5000', "'x'"),
    allowHalfOpen: s('false', 'true', "'x'"),
    emitClose: s(null, 'true', "'x'"),
    autoDestroy: s(null, 'false', "'x'"),
    decodeStrings: s(null, 'true', "'x'"),
    highWaterMark: s('65536', '1024', '-1'),
    readableHighWaterMark: s('65536', '1024', '-1'),
    writableHighWaterMark: s('65536', '1024', '-1'),
    defaultEncoding: s("'utf8'", "'latin1'", "'nope'"),
    encoding: s(null, "'utf8'", "'nope'"),
    readable: s('true', null /* false is the only other */, "'x'"),
    writable: s('true', null /* false is the only other */, "'x'"),
    read: s(null, FN, "'x'"),
    write: s(null, FN, "'x'"),
    writev: s(null, FN, "'x'"),
    destroy: s(null, FN, "'x'"),
    final: s(null, FN, "'x'"),
    construct: s(null, FN, "'x'"),
    signal: s(null, 'new AbortController().signal', "'x'"),
    handle: s(null, null /* a native handle is the runner's own */, "'x'"),
    fd: s(null, null /* an open fd is the runner's own */, '-1'),
    onread: s(null, '{ buffer: Buffer.alloc(64), callback: () => {} }', "'x'"),
    noDelay: s('true', null /* false is the only other */, "'x'"),
    keepAlive: s('false', 'true', "'x'"),
    typeOfService: s(null, '8', '300'),
    pauseOnCreate: s(null, 'true', "'x'"),
    manualStart: s(null, 'true', "'x'"),
    blockList: s(null, 'new ctx.net.BlockList()', "'x'"),
    timeout: s(null, '5000', "'x'"),
    // Socket.prototype.connect, lookupAndConnect (http route).
    path: s(null, "'/nonexistent/rifty-boundary.sock'", '1'),
    host: s("'localhost'", 'ctx.base.host', '1'),
    localAddress: s(null, "'127.0.0.1'", "'x'"),
    localPort: s(null, 'ctx.dead', "'x'"),
    port: s('ctx.base.port', 'ctx.other', '-1'),
    autoSelectFamily: s('true', 'false', "'x'"),
    autoSelectFamilyAttemptTimeout: s('250', '500', '0'),
    lookup: s(
      "require('dns').lookup",
      "(h, o, cb) => (o.all ? cb(null, [{ address: '127.0.0.1', family: 4 }]) : cb(null, '127.0.0.1', 4))",
      "'x'",
    ),
    hints: s('0', '32', "'x'"),
    family: s('0', '4', '5'),
    // tls.connect, createSecureContext (https route).
    rejectUnauthorized: s('true', 'false', "'x'"),
    checkServerIdentity: s("require('tls').checkServerIdentity", '() => undefined', "'x'"),
    minDHSize: s('1024', '2048', '0'),
    singleUse: s(null, 'true', "'x'"),
    secureContext: s(null, "require('tls').createSecureContext()", "'x'"),
    honorCipherOrder: s(null, 'true', "'x'"),
    secureProtocol: s(null, "'TLSv1_2_method'", "'nope'"),
    minVersion: s("'TLSv1.2'", "'TLSv1.3'", "'x'"),
    maxVersion: s("'TLSv1.3'", "'TLSv1.2'", "'x'"),
    secureOptions: s(null, '0x4000', '1.5'),
    ciphers: s("require('tls').DEFAULT_CIPHERS", "'ECDHE-ECDSA-AES128-GCM-SHA256'", "':'"),
    ca: s(null, q(pem.ca), '1'),
    allowPartialTrustChain: s(null, 'true', "'x'"),
    cert: s(null, q(pem.cert), '1'),
    key: s(null, q(pem.key), '1'),
    passphrase: s(null, "'pw'", '1'),
    sigalgs: s(null, "'ECDSA+SHA256'", '1'),
    privateKeyIdentifier: s(null, "'id'", '1'),
    privateKeyEngine: s(null, "'engine'", '1'),
    ecdhCurve: s("'auto'", "'prime256v1'", '1'),
    dhparam: s(null, "'auto'", '1'),
    crl: s(null, null /* no CRL fixture: content is OpenSSL's, refused for any value */, "'x'"),
    sessionIdContext: s(null, "'ctx'", '1'),
    pfx: s(null, null /* no PKCS#12 fixture: content is OpenSSL's */, "'x'"),
    clientCertEngine: s(null, "'engine'", '1'),
    ticketKeys: s(null, 'Buffer.alloc(48)', 'Buffer.alloc(1)'),
    sessionTimeout: s(null, '300', '-1'),
    socket: s(null, null /* a connected socket is the runner's own */, "'x'"),
    enableTrace: s('false', 'true', "'x'"),
    ALPNProtocols: s(null, "['http/1.1']", '1'),
    pskCallback: s(null, '() => null', "'x'"),
    session: s(null, null /* a real session needs a handshake */, "'x'"),
    requestOCSP: s(null, 'true', "'x'"),
    servername: s('ctx.base.host', "'example.com'", '1'),
  };
}

export const PLACEMENTS = ['agent', 'request', 'global'] as const;
const LOOKUP = new Set([
  'lookup',
  'hints',
  'family',
  'autoSelectFamily',
  'autoSelectFamilyAttemptTimeout',
]);
const https = (o: ConnectOption): boolean => o.on === 'tls' || o.on === 'ctx';

/** label → guest source (`undefined` source: the key absent). */
function values(own: Samples): [string, string | undefined][] {
  const out: [string, string | undefined][] = [
    ['absent', undefined],
    ['undefined', 'undefined'],
    ['null', 'null'],
    ['false', 'false'],
    ['0', '0'],
    ['empty', "''"],
  ];
  for (const [label, src] of [
    ['default', own.def],
    ['valid', own.valid],
    ['invalid', own.invalid],
  ] as const) {
    if (src !== null && !out.some(([, v]) => v === src)) out.push([label, src]);
  }
  return out;
}

function cellCode(
  option: ConnectOption,
  placement: (typeof PLACEMENTS)[number],
  src?: string,
): string {
  const { key } = option;
  const k = JSON.stringify(key);
  const tls = https(option);
  const mod = tls ? 'ctx.https' : 'ctx.http';
  const target = tls
    ? `mod: ctx.https, host: ctx.base.host, port: ctx.dead, path: '/'`
    : `host: ${LOOKUP.has(key) ? "'localhost'" : 'ctx.base.host'}, path: '/echo'`;
  const opts = src === undefined ? '{}' : `{ [${k}]: (${src}) }`;
  if (placement === 'agent')
    return `const a = new ${mod}.Agent(${opts}); return ctx.get({ ${target}, agent: a }, { brief: true });`;
  if (placement === 'request')
    return `const a = new ${mod}.Agent(); return ctx.get({ ${target}, agent: a, extra: ${opts} }, { brief: true });`;
  const set = src === undefined ? `delete g.options[${k}];` : `g.options[${k}] = (${src});`;
  return `const g = ${mod}.globalAgent; const had = Object.hasOwn(g.options, ${k}); const old = g.options[${k}]; g.destroy(); ${set} try { return await ctx.get({ ${target}, omitAgent: true }, { brief: true }); } finally { if (had) g.options[${k}] = old; else delete g.options[${k}]; g.destroy(); }`;
}

/** Every key × value × placement; throws on a key without samples or samples without a key. */
export function boundaryCells(pem: Pems): Cell[] {
  const table = samples(pem);
  const keys = CONNECT_OPTIONS.map((o) => o.key);
  const unsampled = keys.filter((k) => !(k in table));
  const stray = Object.keys(table).filter((k) => !keys.includes(k));
  if (unsampled.length > 0 || stray.length > 0)
    throw new Error(
      `samples: missing ${unsampled.join(',') || '-'}; stray ${stray.join(',') || '-'}`,
    );
  const cells: Cell[] = [];
  for (const option of CONNECT_OPTIONS) {
    for (const placement of PLACEMENTS) {
      for (const [label, src] of values(table[option.key] as Samples)) {
        cells.push({
          id: `boundary/${https(option) ? 'https' : 'http'}/${placement}/${option.key}=${label}`,
          route: https(option) ? 'egress' : 'loopback',
          code: cellCode(option, placement, src),
        });
      }
    }
  }
  return cells;
}

/**
 * Cells whose sample rifty cannot build: the value is a member rifty's `tls`/`net`
 * lacks, so the cell throws before any connect. The rifty log each must give;
 * one equal to Node's is stale.
 */
const absent = (member: string): string => `THROW TypeError: ${member} is not a function`;
export const DECLARED: Readonly<Record<string, { why: string; rifty: string }>> = {
  ...Object.fromEntries(
    PLACEMENTS.flatMap((p) => [
      [
        `boundary/https/${p}/checkServerIdentity=default`,
        {
          why: "rifty's tls has no checkServerIdentity: the sample is an own undefined, which Node's validateFunction rejects",
          rifty:
            'THROW TypeError ERR_INVALID_ARG_TYPE: The "options.checkServerIdentity" property must be of type function. Received undefined',
        },
      ],
      [
        `boundary/https/${p}/secureContext=valid`,
        {
          why: "rifty's tls has no createSecureContext",
          rifty: absent('require(...).createSecureContext'),
        },
      ],
      [
        `boundary/http/${p}/blockList=valid`,
        {
          why: "rifty's net has no BlockList",
          rifty: 'THROW TypeError: ctx.net.BlockList is not a constructor',
        },
      ],
    ]),
  ),
};

/** The key a cell is about. */
export const cellKey = (id: string): string =>
  id.slice(id.lastIndexOf('/') + 1).replace(/=.*$/, '');

/** A loud refusal naming the key: thrown by the call or emitted as the request's `'error'`. */
export function refusesKey(rifty: string, key: string): boolean {
  const owner = '(?:http\\.(?:Agent|request)|node:https(?:\\.Agent)?)';
  const named = `Not implemented: ${owner}\\.${key}(?: \\(.*)?$`;
  return new RegExp(`^(?:THROW NotImplementedError: |error NotImplementedError:)${named}`).test(
    rifty,
  );
}
