/**
 * The Agent matrix: what `http.Agent`/`https.Agent` show and do, and what a
 * request given one does, against Node. Axes come from Node itself
 * ({@link ENUMERATE}: the options its constructors and methods read, the members
 * of an instance and its prototype chain); values and call recipes are tables
 * here, and a Node name without one is a cell that says so. Each cell is one
 * async program step whose one-line log is compared (`agent-matrix.test.ts`).
 */

import { createConnectionCells } from './agent-matrix-create-connection.ts';
import { round2Cells } from './agent-matrix-r2.ts';
import { round3Cells } from './agent-matrix-r3.ts';
import { round4Cells } from './agent-matrix-r4.ts';

/** Node-only: the names the matrix is generated from, as JSON. */
export const ENUMERATE = `
const http = require('node:http');
const https = require('node:https');
const { EventEmitter } = require('node:events');
function reads(Ctor) {
  const options = new Set();
  const self = Object.create(Ctor.prototype);
  let store;
  Object.defineProperty(self, 'options', {
    configurable: true,
    set(v) { store = new Proxy(v, { get(t, k) { if (typeof k === 'string') options.add(k); return t[k]; } }); },
    get() { return store; },
  });
  Ctor.call(self, {});
  self.keepSocketAlive({ setKeepAlive() {}, unref() {}, setTimeout() {}, timeout: 0 });
  self.createConnection = () => null;
  self.createSocket({ getHeader() {} }, { host: 'h', port: 1 }, () => {});
  const named = new Set();
  Ctor.prototype.getName.call(self, new Proxy({}, { get(t, k) { if (typeof k === 'string') named.add(k); } }));
  const members = new Set(Object.getOwnPropertyNames(new Ctor()));
  for (let p = Ctor.prototype; p && p !== EventEmitter.prototype; p = Object.getPrototypeOf(p))
    for (const k of Object.getOwnPropertyNames(p)) if (k !== 'constructor') members.add(k);
  const statics = Object.getOwnPropertyNames(Ctor).filter((k) => !['length', 'name', 'prototype'].includes(k));
  return { options: [...options].sort(), named: [...named].sort(), members: [...members].sort(), statics };
}
console.log(JSON.stringify({ http: reads(http.Agent), https: reads(https.Agent) }));
`;

export interface Names {
  readonly options: readonly string[];
  readonly named: readonly string[];
  readonly members: readonly string[];
  readonly statics: readonly string[];
}
export interface Enumerated {
  readonly http: Names;
  readonly https: Names;
}

export type Route = 'loopback' | 'egress';
export interface Cell {
  readonly id: string;
  /** Needs a server: run on each route; else once (`loopback`). */
  readonly route: Route;
  /** Async function body; `ctx` in scope; returns the cell's log. */
  readonly code: string;
  /** The npm agents tree (`fixtures/npm/npm-agents`) is required. */
  readonly packages?: true;
}

/** A valid and an invalid value per constructor option (source text). */
const OPTION_VALUES: Record<string, readonly [string, string]> = {
  agentKeepAliveTimeoutBuffer: ['500', '-1'],
  defaultPort: ['8080', "'x'"],
  keepAlive: ['true', "'yes'"],
  keepAliveMsecs: ['5000', '-1'],
  maxCachedSessions: ['0', "'x'"],
  maxFreeSockets: ['2', '0'],
  maxSockets: ['2', '0'],
  maxTotalSockets: ['4', '0'],
  noDelay: ['false', "'x'"],
  path: ["'/p'", '1'],
  protocol: ["'http:'", "'ftp:'"],
  proxyEnv: ["{ HTTP_PROXY: 'http://127.0.0.1:9' }", "'x'"],
  scheduling: ["'fifo'", "'random'"],
  timeout: ['30', "'x'"],
};

/**
 * Agent options `addRequest` merges over the request's (`getName` reads them):
 * the agent's value on a request through it. `host`/`port`/`socketPath` name
 * where Node connects; the rest tune the connection.
 */
const MERGED_VALUES: Record<string, string> = {
  host: "'localhost'",
  port: 'ctx.other',
  socketPath: "'/nonexistent/rifty-agent.sock'",
  localAddress: "'127.0.0.1'",
  family: '4',
  ca: "'x'",
  cert: "'x'",
  key: "'x'",
  pfx: "'x'",
  ciphers: "'x'",
  clientCertEngine: "'x'",
  crl: "'x'",
  dhparam: "'x'",
  ecdhCurve: "'x'",
  honorCipherOrder: 'true',
  maxVersion: "'TLSv1.3'",
  minVersion: "'TLSv1.2'",
  privateKeyEngine: "'x'",
  privateKeyIdentifier: "'x'",
  rejectUnauthorized: 'false',
  secureOptions: '0',
  secureProtocol: "'TLS_method'",
  servername: "'example.com'",
  sessionIdContext: "'x'",
  sigalgs: "'x'",
};

/** Call recipes per prototype method (`a`: a fresh agent of the module). */
const CALLS: Record<string, readonly (readonly [string, string])[]> = {
  getName: [
    ['empty', 'return a.getName() + " / " + a.getName({});'],
    ['host-port', "return a.getName({ host: 'h', port: 1 });"],
    [
      'all',
      "return a.getName({ host: 'h', port: 1, localAddress: 'l', family: 6, socketPath: '/s', ca: 'c', cert: 'e', servername: 'n', rejectUnauthorized: false, sigalgs: ['x'] });",
    ],
  ],
  createConnection: [
    [
      'direct',
      "const s = a.createConnection({ host: '127.0.0.1', port: 1 }); const e = await new Promise((r) => s.on('error', r)); return s.constructor.name + ' ' + e.code;",
    ],
  ],
  createSocket: [
    [
      'direct',
      "const s = await new Promise((r) => a.createSocket({ getHeader() {} }, { host: '127.0.0.1', port: 1 }, (e, s) => r(s))); const e = await new Promise((r) => s.on('error', r)); return s.constructor.name + ' ' + e.code + ' total=' + a.totalSocketCount;",
    ],
  ],
  addRequest: [
    [
      'fake-req',
      "const s = await new Promise((r) => a.addRequest({ getHeader() {}, onSocket: r }, { host: '127.0.0.1', port: 1 })); s.on('error', () => {}); return s.constructor.name + ' ' + Object.keys(a.sockets).join();",
    ],
  ],
  removeSocket: [
    [
      'listed',
      "const s = { writable: false }; a.sockets['h:1:'] = [s]; a.freeSockets['h:1:'] = [s]; a.removeSocket(s, { host: 'h', port: 1 }); return ctx.S(a.sockets) + ' ' + ctx.S(a.freeSockets);",
    ],
  ],
  keepSocketAlive: [
    [
      'hint',
      "const calls = []; const s = { timeout: 0, setKeepAlive: (...x) => calls.push('ka ' + x), unref: () => calls.push('unref'), setTimeout: (x) => calls.push('t ' + x), _httpMessage: { res: { headers: { 'keep-alive': 'timeout=5' } } } }; return a.keepSocketAlive(s) + ' ' + calls.join(';');",
    ],
  ],
  reuseSocket: [
    [
      'fake',
      "const calls = []; const req = {}; a.reuseSocket({ removeListener: (n) => calls.push('rm ' + n), ref: () => calls.push('ref') }, req); return req.reusedSocket + ' ' + calls.join(';');",
    ],
  ],
  destroy: [
    [
      'listed',
      "const calls = []; a.sockets.x = [{ destroy: () => calls.push('s') }]; a.freeSockets.y = [{ destroy: () => calls.push('f') }]; a.destroy(); return calls.join(';') + ' ' + Object.keys(a.sockets) + ' ' + Object.keys(a.freeSockets);",
    ],
  ],
  _getSession: [['miss', "return String(a._getSession('k'));"]],
  _cacheSession: [
    [
      'evict',
      "a.maxCachedSessions = 1; a._cacheSession('k1', Buffer.from('1')); a._cacheSession('k2', Buffer.from('2')); return ctx.S(a._sessionCache.list) + ' ' + String(a._getSession('k2'));",
    ],
  ],
  _evictSession: [
    [
      'listed',
      "a._cacheSession('k1', Buffer.from('1')); a._evictSession('k1'); return ctx.S(a._sessionCache);",
    ],
  ],
};

/** Agents a request is given (constructor options source). */
const AGENTS: Record<string, string> = {
  plain: '{}',
  keepAlive: '{ keepAlive: true }',
  'maxSockets:1': '{ maxSockets: 1 }',
  'keepAlive+maxSockets:1': '{ keepAlive: true, maxSockets: 1 }',
};

/**
 * Subclasses whose override decides, in Node, how the request gets its
 * connection. Each prints what it saw; `ctx.get` prints the outcome.
 */
const OVERRIDES: Record<string, string> = {
  createConnection: `class A extends ctx.http.Agent { createConnection(o, cb) { ctx.saw('createConnection ' + o.port); return ctx.net.createConnection(o, cb); } }`,
  createSocket: `class A extends ctx.http.Agent { createSocket(req, o, cb) { ctx.saw('createSocket'); return super.createSocket(req, o, cb); } }`,
  'addRequest+super': `class A extends ctx.http.Agent { addRequest(req, o) { ctx.saw('addRequest ' + o.host + ' ' + o.path); req.setHeader('x-agent', 'yes'); return super.addRequest(req, o); } }`,
  'addRequest+port-copy':
    'class A extends ctx.http.Agent { addRequest(req, o) { return super.addRequest(req, { ...o, port: ctx.other }); } }',
  'addRequest+port-mutate':
    'class A extends ctx.http.Agent { addRequest(req, o) { o.port = ctx.other; return super.addRequest(req, o); } }',
  'addRequest+this.options.port':
    'class A extends ctx.http.Agent { addRequest(req, o) { this.options.port = ctx.other; return super.addRequest(req, o); } }',
  'addRequest+onSocket(net.connect)': `class A extends ctx.http.Agent { addRequest(req, o) { ctx.saw('addRequest'); req.onSocket(ctx.net.connect(o.port, o.host)); } }`,
  'addRequest+onSocket(Duplex)': `class A extends ctx.http.Agent { addRequest(req, o) { ctx.saw('addRequest'); req.onSocket(new (require('node:stream').Duplex)({ read() {}, write(c, e, cb) { ctx.saw('wrote'); cb(); } })); } }`,
  'addRequest+path': `class A extends ctx.http.Agent { addRequest(req, o) { req.path = '/echo?rewritten'; return super.addRequest(req, o); } }`,
  'addRequest+nothing': `class A extends ctx.http.Agent { addRequest(req, o) { ctx.saw('addRequest'); } }`,
  getName: `class A extends ctx.http.Agent { getName(o) { const n = 'custom-' + super.getName(o); ctx.saw('getName'); return n; } }`,
  keepSocketAlive: `class A extends ctx.http.Agent { keepSocketAlive(s) { ctx.saw('keepSocketAlive'); return false; } }`,
  reuseSocket: `class A extends ctx.http.Agent { reuseSocket(s, r) { ctx.saw('reuseSocket'); return super.reuseSocket(s, r); } }`,
  'own createConnection property': `function A(o) { const a = new ctx.http.Agent(o); a.createConnection = function (o, cb) { ctx.saw('own createConnection'); return ctx.net.createConnection(o, cb); }; return a; }`,
};

/** The packages npm's network stack uses (`fixtures/npm/npm-agents`). */
const PACKAGES: Record<string, string> = {
  '@npmcli/agent': `const { Agent } = require('@npmcli/agent'); const A = function (o) { return new Agent({ ...o, timeout: 0 }); };`,
  '@npmcli/agent-plain-get': `const { Agent } = require('@npmcli/agent'); const A = function () { return new Agent(); };`,
  'agent-base connect()': `const { Agent: Base } = require('agent-base'); class A extends Base { connect(req, o) { ctx.saw('connect ' + o.port); return ctx.net.connect(o); } }`,
  'http-proxy-agent': `const { HttpProxyAgent } = require('http-proxy-agent'); const A = function (o) { return new HttpProxyAgent('http://u:p@127.0.0.1:' + ctx.dead, o); };`,
  'https-proxy-agent': `const { HttpsProxyAgent } = require('https-proxy-agent'); const A = function (o) { return new HttpsProxyAgent('http://127.0.0.1:' + ctx.dead, o); };`,
  'socks-proxy-agent': `const { SocksProxyAgent } = require('socks-proxy-agent'); const A = function (o) { return new SocksProxyAgent('socks5://127.0.0.1:' + ctx.dead, o); };`,
};

/** TLS security options `tls.connect`/`createSecureContext` read outside `https.Agent.prototype.getName`. */
const EXTRA_TLS_AGENT_OPTIONS: Record<string, string> = {
  checkServerIdentity: `() => Object.assign(new Error('pin'), { code: 'EPIN' })`,
  secureContext: '{ context: {} }',
  passphrase: "'x'",
  ALPNProtocols: "['h2']",
};

const ROUTES: readonly Route[] = ['loopback', 'egress'];

function constructCells(mod: 'http' | 'https', names: Names): Cell[] {
  const C = `ctx.${mod}.Agent`;
  const cell = (id: string, code: string): Cell => ({
    id: `construct/${mod}/${id}`,
    route: 'loopback',
    code,
  });
  const cells: Cell[] = [
    cell(
      'shape',
      `const d = Object.getOwnPropertyDescriptor(ctx.${mod}, 'Agent'); return [typeof d.value, d.writable, d.enumerable, d.configurable, ${C}.name, ${C}.length, Object.getPrototypeOf(${C}) === (${mod === 'http' ? 'ctx.EventEmitter' : 'ctx.http.Agent'}), Object.getPrototypeOf(${C}.prototype) === (${mod === 'http' ? 'ctx.EventEmitter.prototype' : 'ctx.http.Agent.prototype'})].join(' ');`,
    ),
    cell('new', `return ctx.fields(new ${C}());`),
    cell('call', `const a = ${C}(); return (a instanceof ${C}) + ' ' + ctx.fields(a);`),
    cell(
      'inherits',
      `function Sub(o) { ${C}.call(this, o); } ctx.util.inherits(Sub, ${C}); const a = new Sub({ keepAlive: true }); return (a instanceof ${C}) + ' ' + (a instanceof Sub) + ' ' + ctx.fields(a);`,
    ),
    cell(
      'extends',
      `class Sub extends ${C} {} const a = new Sub(); return (a instanceof ${C}) + ' ' + a.constructor.name + ' ' + ctx.fields(a);`,
    ),
    cell(
      'extends+super-options',
      `class Sub extends ${C} { constructor() { super({ keepAlive: true, maxSockets: 3 }); } } return ctx.fields(new Sub());`,
    ),
    cell(
      'instanceof',
      `return [new ctx.http.Agent() instanceof ctx.https.Agent, new ctx.https.Agent() instanceof ctx.http.Agent, new ${C}() instanceof ctx.EventEmitter].join(' ');`,
    ),
    cell(
      'statics',
      `return ${JSON.stringify(names.statics)}.map((k) => k + '=' + ctx.S(${C}[k])).join(' ');`,
    ),
    cell(
      'option/scheduling/object',
      `try { new ${C}({ scheduling: {} }); return 'no throw'; } catch (e) { return e.code + ' ' + e.message; }`,
    ),
    cell(
      'free-listeners',
      `const a = new ${C}(); return a.listenerCount('free') + ' ' + a.eventNames().join();`,
    ),
  ];
  for (const name of names.options) {
    const values = OPTION_VALUES[name];
    if (!values) {
      cells.push(cell(`option/${name}`, `return 'NO VALUES for option ${name}';`));
      continue;
    }
    for (const [label, value] of [
      ['valid', values[0]],
      ['invalid', values[1]],
    ] as const) {
      cells.push(
        cell(
          `option/${name}/${label}`,
          `const a = new ${C}({ ${name}: ${value} }); return ctx.S(a.options.${name}) + ' ' + ctx.fields(a);`,
        ),
      );
    }
  }
  if (mod === 'https') {
    for (const name of names.named) {
      const value = MERGED_VALUES[name];
      if (value === undefined || ['host', 'port', 'socketPath'].includes(name)) continue;
      cells.push(
        cell(
          `tls-option/${name}`,
          `const a = new ${C}({ ${name}: ${value} }); return ctx.S(a.options.${name}) + ' ' + ctx.fields(a);`,
        ),
      );
    }
  }
  return cells;
}

function memberCells(mod: 'http' | 'https', names: Names): Cell[] {
  const cells: Cell[] = [];
  const C = `ctx.${mod}.Agent`;
  for (const name of names.members) {
    const base = `member/${mod}/${name}`;
    cells.push({
      id: `${base}/read`,
      route: 'loopback',
      code: `const a = new ${C}({ keepAlive: true }); return ctx.S(a[${JSON.stringify(name)}]);`,
    });
    const recipes = CALLS[name];
    if (recipes) {
      for (const [label, body] of recipes)
        cells.push({
          id: `${base}/call/${label}`,
          route: 'loopback',
          code: `const a = new ${C}(); ${body}`,
        });
    } else if (name in CALLS === false && /^[a-z_]/.test(name)) {
      // A data member is read around a request (`request/*/members`); a method with no recipe says so.
      cells.push({
        id: `${base}/call`,
        route: 'loopback',
        code: `const a = new ${C}(); return typeof a[${JSON.stringify(name)}] === 'function' ? 'NO CALL RECIPE for ${name}' : 'data';`,
      });
    }
  }
  return cells;
}

function requestCells(names: Names): Cell[] {
  const cells: Cell[] = [];
  for (const route of ROUTES) {
    const at = (id: string, code: string, packages?: true): void => {
      cells.push({ id: `request/${route}/${id}`, route, code, ...(packages ? { packages } : {}) });
    };
    for (const [label, opts] of Object.entries(AGENTS)) {
      at(
        `${label}/one`,
        `const a = new ctx.http.Agent(${opts}); return ctx.get({ agent: a, path: '/echo' }, { members: a });`,
      );
      at(
        `${label}/sequence`,
        `const a = new ctx.http.Agent(${opts}); const out = []; for (const i of [1, 2, 3]) out.push(await ctx.get({ agent: a, path: '/echo?n=' + i }, { brief: true })); return out.join(' || ') + ' || ' + ctx.pool(a);`,
      );
      at(
        `${label}/two-at-once`,
        `const a = new ctx.http.Agent(${opts}); const tag = ctx.tag(); await Promise.all([ctx.get({ agent: a, path: '/order?ms=60&cell=' + tag + '&t=a' }, { brief: true }), ctx.get({ agent: a, path: '/order?ms=0&cell=' + tag + '&t=b' }, { brief: true })]); return (await ctx.order(tag)) + ' || ' + ctx.pool(a);`,
      );
    }
    at('agent:false/one', `return ctx.get({ agent: false, path: '/echo' });`);
    at(
      'agent.destroy()/queued',
      `const a = new ctx.http.Agent({ keepAlive: true, maxSockets: 1 }); const first = ctx.get({ agent: a, path: '/echo?ms=60' }, { brief: true, events: true, at: { socket: () => setTimeout(() => a.destroy(), 10) } }); const second = ctx.get({ agent: a, path: '/echo' }, { brief: true, events: true }); const queued = ctx.pool(a); return (await first) + ' || ' + (await second) + ' || queued(' + queued + ') after(' + ctx.pool(a) + ')';`,
    );
    at(
      'agent-option/defaultPort',
      `const a = new ctx.http.Agent({ defaultPort: ctx.base.port }); return ctx.get({ url: 'http://' + ctx.base.host + '/echo', agent: a }, { brief: true });`,
    );
    at(
      'keylog-listener',
      `const a = new ctx.http.Agent({ keepAlive: true }); a.on('keylog', () => ctx.saw('keylog')); const r = await ctx.get({ agent: a, path: '/echo' }, { brief: true }); return r + ' || ' + a.eventNames().join() + ' || saw ' + ctx.seen();`,
    );
    at(
      'fifteen-at-once',
      `const a = new ctx.http.Agent({ keepAlive: true, maxSockets: 15 }); const all = await Promise.all(Array.from({ length: 15 }, (_, i) => ctx.get({ agent: a, path: '/echo?n=' + i }, { brief: true }))); return all.join(' ') + ' || ' + ctx.pool(a);`,
    );
    at(
      'http.get(url, {agent})',
      `const a = new ctx.http.Agent({ keepAlive: true }); return ctx.get({ url: ctx.url('/echo'), agent: a });`,
    );
    for (const [agentT, reqT] of [
      ['30', 'none'],
      ['30', '200'],
      ['30', '0'],
      ['200', '30'],
    ] as const) {
      at(
        `timeout/agent=${agentT}/request=${reqT}`,
        `const a = new ctx.http.Agent({ timeout: ${agentT} }); return ctx.get({ agent: a, path: '/echo?ms=100'${reqT === 'none' ? '' : `, timeout: ${reqT}`} }, { brief: true, events: true });`,
      );
    }
    for (const stage of ['socket', 'response', 'end'] as const) {
      at(
        `agent.destroy()/at-${stage}`,
        `const a = new ctx.http.Agent({ keepAlive: true }); return ctx.get({ agent: a, path: '/echo?ms=30' }, { brief: true, events: true, at: { ${stage}: () => a.destroy() }, members: a });`,
      );
    }
    at(
      'free-event',
      `const a = new ctx.http.Agent({ keepAlive: true }); const seen = []; a.on('free', (s, o) => seen.push('free ' + (s === lastSocket) + ' ' + o.host + ':' + (o.port === ctx.base.port))); let lastSocket; const r = await ctx.get({ agent: a, path: '/echo' }, { brief: true, at: { socket: (s) => (lastSocket = s) } }); await ctx.wait(20); return r + ' || ' + seen.join(';');`,
    );
    at(
      'http.request with https.Agent',
      `return ctx.get({ agent: new ctx.https.Agent(), path: '/echo' });`,
    );
    if (route === 'egress')
      at(
        'https.request with http.Agent',
        `return ctx.get({ mod: ctx.https, url: 'https://' + ctx.base.host + ':' + ctx.dead + '/', agent: new ctx.http.Agent() });`,
      );
    if (route === 'egress')
      at(
        'https.get with https.Agent (refused port)',
        `return ctx.get({ mod: ctx.https, url: 'https://' + ctx.base.host + ':' + ctx.dead + '/', agent: new ctx.https.Agent({ keepAlive: true }) }, { brief: true });`,
      );
    for (const name of names.named) {
      if (!['host', 'port', 'socketPath', 'localAddress', 'family'].includes(name)) continue;
      at(
        `agent-option/${name}`,
        `const a = new ctx.http.Agent({ ${name}: ${MERGED_VALUES[name]} }); return ctx.get({ agent: a, path: '/echo' }, { brief: true });`,
      );
    }
    at(
      'agent-option/proxyEnv',
      `const a = new ctx.http.Agent({ proxyEnv: { HTTP_PROXY: 'http://127.0.0.1:' + ctx.dead } }); return ctx.get({ agent: a, path: '/echo' }, { brief: true });`,
    );
    at(
      'agent-option/port-same-string',
      `const a = new ctx.http.Agent({ port: String(ctx.base.port) }); return ctx.get({ agent: a, path: '/echo' }, { brief: true });`,
    );
    at(
      'agent-option/localAddress=nonlocal',
      `const a = new ctx.http.Agent({ localAddress: '192.0.2.123' }); return ctx.get({ agent: a, path: '/echo' }, { brief: true });`,
    );
    at(
      'request-option/socketPath',
      `const a = new ctx.http.Agent(); return ctx.get({ agent: a, path: '/echo', socketPath: '/nonexistent/rifty-req.sock' }, { brief: true });`,
    );
    at(
      'no-agent/req.path-rewrite',
      `return await new Promise((resolve) => { const req = ctx.http.request({ host: ctx.base.host, port: ctx.base.port, path: '/echo?a=1' }, (res) => { let b = ''; res.on('data', (c) => (b += c)); res.on('end', () => resolve('status ' + res.statusCode + ' url ' + JSON.parse(b).u)); }); req.on('error', (e) => resolve('error ' + (e.code ?? e.name + ':' + String(e.message).split('\\n')[0]))); req.path = '/echo?b=2'; req.end(); });`,
    );
    // Queue fault rows: timeout-holder and dead-origin-maxTotalSockets kill the slot-release-on-close mutant (`onClose -> agent.removeSocket`).
    at(
      'queue-fault/destroy-queued',
      `const a = new ctx.http.Agent({ maxSockets: 1 }); const tag = ctx.tag(); const p1 = ctx.get({ agent: a, path: '/order?ms=60&cell=' + tag + '&t=1' }, { brief: true }); let r2; const p2 = new Promise((resolve) => { r2 = ctx.http.get({ host: ctx.base.host, port: ctx.base.port, path: '/order?ms=0&cell=' + tag + '&t=2', agent: a }, (res) => { res.resume(); res.on('end', () => resolve('unexpected')); }); r2.on('error', (e) => resolve('error ' + e.code)); }); setTimeout(() => r2.destroy(), 15); const p3 = ctx.get({ agent: a, path: '/order?ms=0&cell=' + tag + '&t=3' }, { brief: true }); const out = [await p1, await p2, await p3]; await ctx.wait(30); const log = await ctx.order(tag); return out.join(' || ') + ' || max=' + ctx.maxInFlight(log) + ' || ' + ctx.pool(a);`,
    );
    at(
      'queue-fault/abort-queued',
      `const a = new ctx.http.Agent({ maxSockets: 1 }); const tag = ctx.tag(); const ac = new AbortController(); const p1 = ctx.get({ agent: a, path: '/order?ms=60&cell=' + tag + '&t=1' }, { brief: true }); const p2 = ctx.get({ agent: a, path: '/order?ms=0&cell=' + tag + '&t=2', signal: ac.signal }, { brief: true }); setTimeout(() => ac.abort(), 15); const p3 = ctx.get({ agent: a, path: '/order?ms=0&cell=' + tag + '&t=3' }, { brief: true }); const out = [await p1, await p2, await p3]; await ctx.wait(30); const log = await ctx.order(tag); return out.join(' || ') + ' || max=' + ctx.maxInFlight(log) + ' || ' + ctx.pool(a);`,
    );
    at(
      'queue-fault/timeout-holder',
      `const a = new ctx.http.Agent({ maxSockets: 1 }); const p1 = new Promise((resolve) => { const r = ctx.http.get({ host: ctx.base.host, port: ctx.base.port, path: '/echo?ms=200', agent: a, timeout: 30 }, (res) => { res.resume(); res.on('end', () => resolve('unexpected')); }); r.on('timeout', () => r.destroy()); r.on('error', (e) => resolve('error ' + e.code)); }); const p2 = ctx.get({ agent: a, path: '/echo' }, { brief: true }); const out = [await p1, await p2]; await ctx.wait(30); return out.join(' || ') + ' || ' + ctx.pool(a);`,
    );
    at(
      'queue-fault/dead-origin-maxTotalSockets',
      `const a = new ctx.http.Agent({ maxTotalSockets: 1 }); const p1 = ctx.get({ host: ctx.base.host, port: ctx.dead, agent: a, path: '/' }, { brief: true }); const p2 = ctx.get({ agent: a, path: '/echo' }, { brief: true }); const out = [await p1, await p2]; await ctx.wait(30); return out.join(' || ') + ' || ' + ctx.pool(a);`,
    );
    at(
      'queue-fault/concurrency-30-max3',
      `const a = new ctx.http.Agent({ maxSockets: 3 }); const tag = ctx.tag(); const all = await Promise.all(Array.from({ length: 30 }, (_, i) => ctx.get({ agent: a, path: '/order?ms=15&cell=' + tag + '&t=' + i }, { brief: true }))); await ctx.wait(30); const log = await ctx.order(tag); const ok = all.filter((s) => s.startsWith('status 200')).length; return 'ok=' + ok + '/' + all.length + ' max=' + ctx.maxInFlight(log) + ' || ' + ctx.pool(a);`,
    );
    if (route === 'loopback') {
      // Connect options (`connect-options.ts`): `@`-rows have no effect over the transport, the rest refuse by name.
      const viaAgent = (opts: string, url = `ctx.url('/echo')`): string =>
        `let calls = 0; const a = new ctx.http.Agent({ ${opts} }); return (await ctx.get({ url: ${url}, agent: a }, { brief: true })) + ' calls=' + calls;`;
      const localhost = `'http://localhost:' + ctx.base.port + '/echo'`;
      const failingLookup = `lookup(h, o, cb) { calls++; cb(Object.assign(new Error('denied'), { code: 'EPIN' })); }`;
      at('agent-option/lookup@ip-host', viaAgent(failingLookup));
      at('agent-option/family=6@ip-host', viaAgent('family: 6'));
      at('agent-option/family=0@localhost', viaAgent('family: 0', localhost));
      at('agent-option/localPort=0@ip-host', viaAgent('localPort: 0'));
      at('agent-option/noDelay=false', viaAgent('noDelay: false'));
      at('agent-option/allowHalfOpen', viaAgent('allowHalfOpen: true'));
      at('agent-option/typeOfService', viaAgent('typeOfService: 8'));
      at('agent-option/autoSelectFamily=false', viaAgent('autoSelectFamily: false', localhost));
      const direct = (extra: string, url = `ctx.url('/echo')`): string =>
        `let calls = 0; const req = await ctx.get({ omitAgent: true, url: undefined, host: new URL(${url}).hostname, path: '/echo', extra: { ${extra} } }, { brief: true }); return req + ' calls=' + calls;`;
      at('no-agent/request-option/localAddress', direct(`localAddress: '127.0.0.1'`));
      at('no-agent/request-option/lookup', direct(failingLookup, localhost));
      at('no-agent/request-option/family=6@ip-host', direct('family: 6'));
      at(
        'agent-option/lookup',
        `let calls = 0; const a = new ctx.http.Agent({ lookup(h, o, cb) { calls++; cb(Object.assign(new Error('denied'), { code: 'EPIN' })); } }); return (await ctx.get({ url: 'http://localhost:' + ctx.base.port + '/echo', agent: a }, { brief: true })) + ' calls=' + calls;`,
      );
      at(
        'agent-option/family=6',
        `const v4 = ctx.http.createServer((q, s) => s.end('v4')); await new Promise((r) => v4.listen(0, '127.0.0.1', r)); try { const a = new ctx.http.Agent({ family: 6 }); return await ctx.get({ url: 'http://localhost:' + v4.address().port + '/echo', agent: a }, { brief: true }); } finally { v4.closeAllConnections?.(); v4.close(); }`,
      );
      at(
        'keepAlive-truthy-type',
        `const a = new ctx.http.Agent({ keepAlive: 'yes' }); const r = ctx.http.request({ host: ctx.base.host, port: ctx.base.port, path: '/echo', agent: a }); const out = typeof r.shouldKeepAlive + ' ' + r.shouldKeepAlive; r.on('error', () => {}); r.destroy(); a.destroy(); return out;`,
      );
      at(
        'globalAgent/http-agent-port',
        `const saved = ctx.http.globalAgent; const a = new ctx.http.Agent({ port: ctx.other }); ctx.http.globalAgent = a; try { return await ctx.get({ omitAgent: true, path: '/echo' }, { brief: true }); } finally { if (saved === undefined) delete ctx.http.globalAgent; else ctx.http.globalAgent = saved; a.destroy(); }`,
      );
      at(
        'globalAgent/http-proxy-agent/opts',
        `const { HttpProxyAgent } = require('http-proxy-agent'); const proxy = ctx.http.createServer((q, s) => s.end('PROXY ' + q.url)); await new Promise((r) => proxy.listen(0, '127.0.0.1', r)); const saved = ctx.http.globalAgent; const a = new HttpProxyAgent('http://127.0.0.1:' + proxy.address().port); ctx.http.globalAgent = a; try { return await ctx.get({ omitAgent: true, path: '/echo' }, { brief: true }); } finally { if (saved === undefined) delete ctx.http.globalAgent; else ctx.http.globalAgent = saved; a.destroy(); proxy.closeAllConnections?.(); proxy.close(); }`,
        true,
      );
      at(
        'globalAgent/http-proxy-agent/url',
        `const { HttpProxyAgent } = require('http-proxy-agent'); const proxy = ctx.http.createServer((q, s) => s.end('PROXY ' + q.url)); await new Promise((r) => proxy.listen(0, '127.0.0.1', r)); const saved = ctx.http.globalAgent; const a = new HttpProxyAgent('http://127.0.0.1:' + proxy.address().port); ctx.http.globalAgent = a; try { return await ctx.get({ omitAgent: true, url: ctx.url('/echo') }, { brief: true }); } finally { if (saved === undefined) delete ctx.http.globalAgent; else ctx.http.globalAgent = saved; a.destroy(); proxy.closeAllConnections?.(); proxy.close(); }`,
        true,
      );
      at(
        'defaultAgent/http-proxy-agent',
        `const { HttpProxyAgent } = require('http-proxy-agent'); const proxy = ctx.http.createServer((q, s) => s.end('PROXY ' + q.url)); await new Promise((r) => proxy.listen(0, '127.0.0.1', r)); const a = new HttpProxyAgent('http://127.0.0.1:' + proxy.address().port); try { return await ctx.get({ omitAgent: true, _defaultAgent: a, path: '/echo' }, { brief: true }); } finally { a.destroy(); proxy.closeAllConnections?.(); proxy.close(); }`,
        true,
      );
      at(
        'queue-als/onSocket-sync',
        `const { AsyncLocalStorage } = require('node:async_hooks'); const als = new AsyncLocalStorage(); const a = new ctx.http.Agent({ keepAlive: true, maxSockets: 1 }); const emit = a.emit; a.emit = function (name, ...args) { return name === 'free' ? als.run('releasing', () => emit.call(this, name, ...args)) : emit.call(this, name, ...args); }; const first = ctx.get({ agent: a, path: '/echo?ms=60' }, { brief: true }); let store; const second = als.run('queued', () => new Promise((resolve) => { const req = ctx.http.request({ host: ctx.base.host, port: ctx.base.port, path: '/echo', agent: a }, (res) => { res.resume(); res.on('end', resolve); }); req.on('error', resolve); const onSocket = req.onSocket; req.onSocket = function (...args) { store = als.getStore(); return onSocket.apply(this, args); }; req.end(); })); await Promise.all([first, second]); a.destroy(); return 'onSocket=' + store;`,
      );
      at(
        'queue-als/socket-event',
        `const { AsyncLocalStorage } = require('node:async_hooks'); const als = new AsyncLocalStorage(); const a = new ctx.http.Agent({ keepAlive: true, maxSockets: 1 }); const first = als.run('first', () => ctx.get({ agent: a, path: '/echo?ms=60' }, { brief: true })); const out = []; const second = als.run('queued', () => new Promise((resolve) => { const req = ctx.http.get({ host: ctx.base.host, port: ctx.base.port, path: '/echo', agent: a }, (res) => { out.push('response=' + als.getStore()); res.resume(); res.on('end', resolve); }); req.on('socket', () => out.push('socket=' + als.getStore())); req.on('error', resolve); })); await Promise.all([first, second]); a.destroy(); return out.join(' ');`,
      );
    }
    if (route === 'egress') {
      at(
        'globalAgent/https-proxy-agent',
        `const { HttpsProxyAgent } = require('https-proxy-agent'); const seen = []; const proxy = ctx.http.createServer((q, s) => s.end('x')); proxy.on('connect', (req, sock) => { seen.push('CONNECT ' + req.url); sock.end('HTTP/1.1 403 Forbidden\\r\\n\\r\\n'); }); await new Promise((r) => proxy.listen(0, '127.0.0.1', r)); const saved = ctx.https.globalAgent; const a = new HttpsProxyAgent('http://127.0.0.1:' + proxy.address().port); ctx.https.globalAgent = a; try { const r = await ctx.get({ mod: ctx.https, omitAgent: true, url: 'https://' + ctx.base.host + ':' + ctx.dead + '/' }, { brief: true }); return r + ' || proxy=' + (seen.join(';') || 'none'); } finally { ctx.https.globalAgent = saved; a.destroy(); proxy.closeAllConnections?.(); proxy.close(); }`,
        true,
      );
      at(
        'http-with-https-agent-option/ca',
        `return ctx.get({ mod: ctx.http, url: 'https://' + ctx.base.host + ':' + ctx.dead + '/', agent: new ctx.https.Agent({ ca: 'x' }) }, { brief: true });`,
      );
      at(
        'http-with-https-agent-option/checkServerIdentity',
        `return ctx.get({ mod: ctx.http, url: 'https://' + ctx.base.host + ':' + ctx.dead + '/', agent: new ctx.https.Agent({ checkServerIdentity: () => Object.assign(new Error('pin'), { code: 'EPIN' }) }) }, { brief: true });`,
      );
    }
    for (const [label, cls] of Object.entries(OVERRIDES)) {
      at(
        `override/${label}`,
        `${cls} const a = new A({ keepAlive: true }); const first = await ctx.get({ agent: a, path: '/echo' }, { brief: true, timeoutMs: 300 }); const second = await ctx.get({ agent: a, path: '/echo' }, { brief: true, timeoutMs: 300 }); await ctx.wait(20); return first + ' || ' + second + ' || saw ' + ctx.seen();`,
      );
    }
    for (const [label, make] of Object.entries(PACKAGES)) {
      at(
        `package/${label}`,
        `${make} const a = new A({ keepAlive: true }); try { const r = await ctx.get({ agent: a, path: '/echo' }, { brief: true, timeoutMs: 1000 }); return r + ' || saw ' + ctx.seen(); } finally { a.destroy?.(); }`,
        true,
      );
    }
  }
  // The https agent's own TLS options on a request it carries: Node applies them to its TLS connection.
  for (const name of names.named) {
    const value = MERGED_VALUES[name];
    if (
      value === undefined ||
      ['host', 'port', 'socketPath', 'localAddress', 'family'].includes(name)
    )
      continue;
    cells.push({
      id: `request/egress/https-agent-option/${name}`,
      route: 'egress',
      code: `return ctx.get({ mod: ctx.https, url: 'https://' + ctx.base.host + ':' + ctx.dead + '/', agent: new ctx.https.Agent({ ${name}: ${value} }) }, { brief: true });`,
    });
  }
  // No effect over the page fetch: Node's default, or the request's own host as servername.
  for (const [label, value] of [
    ['servername=host', 'servername: ctx.base.host'],
    ['rejectUnauthorized=true', 'rejectUnauthorized: true'],
    ['minDHSize=1024', 'minDHSize: 1024'],
  ]) {
    cells.push({
      id: `request/egress/https-agent-inert/${label}`,
      route: 'egress',
      code: `return ctx.get({ mod: ctx.https, url: 'https://' + ctx.base.host + ':' + ctx.dead + '/', agent: new ctx.https.Agent({ ${value} }) }, { brief: true });`,
    });
  }
  cells.push({
    id: 'request/egress/https-agent-option/minDHSize=2048',
    route: 'egress',
    code: `return ctx.get({ mod: ctx.https, url: 'https://' + ctx.base.host + ':' + ctx.dead + '/', agent: new ctx.https.Agent({ minDHSize: 2048 }) }, { brief: true });`,
  });
  for (const [name, value] of Object.entries(EXTRA_TLS_AGENT_OPTIONS)) {
    cells.push({
      id: `request/egress/https-agent-option/${name}`,
      route: 'egress',
      code: `return ctx.get({ mod: ctx.https, url: 'https://' + ctx.base.host + ':' + ctx.dead + '/', agent: new ctx.https.Agent({ ${name}: ${value} }) }, { brief: true });`,
    });
  }
  return cells;
}

export function matrixCells(names: Enumerated): Cell[] {
  return [
    ...constructCells('http', names.http),
    ...constructCells('https', names.https),
    ...memberCells('http', names.http),
    ...memberCells('https', names.https),
    ...requestCells(names.http),
    ...requestCells(names.https).filter((c) => /\/https-agent-(option|inert)\//.test(c.id)),
    ...round2Cells(),
    ...createConnectionCells(),
    ...round3Cells(),
    ...round4Cells(),
  ].filter((c, i, all) => all.findIndex((d) => d.id === c.id) === i);
}

/** Server behaviour, host (egress) and guest (loopback) alike. No named inner functions: runs as source. */
export function serverHandler(order: Map<string, string[]>) {
  return (
    req: {
      url?: string;
      method?: string;
      headers: Record<string, string | undefined>;
      on(e: string, f: (c?: unknown) => void): void;
    },
    res: { setHeader(n: string, v: string): void; statusCode: number; end(b?: string): void },
  ): void => {
    const u = new URL(req.url ?? '/', 'http://x');
    let size = 0;
    req.on('data', (c) => {
      size += (c as { length: number }).length;
    });
    req.on('end', () => {
      const ms = Number(u.searchParams.get('ms') ?? 0);
      if (u.pathname === '/order') {
        const cell = u.searchParams.get('cell') ?? '';
        const log = order.get(cell) ?? order.set(cell, []).get(cell) ?? [];
        log.push(`arrive ${u.searchParams.get('t')}`);
        setTimeout(() => {
          log.push(`end ${u.searchParams.get('t')}`);
          res.end('ok');
        }, ms);
        return;
      }
      if (u.pathname === '/order-log') {
        res.end((order.get(u.searchParams.get('cell') ?? '') ?? []).join(','));
        return;
      }
      const body = JSON.stringify({
        m: req.method,
        u: req.url,
        conn: req.headers.connection ?? null,
        x: req.headers['x-agent'] ?? null,
        pa: req.headers['proxy-authorization'] ?? null,
        size,
      });
      setTimeout(() => res.end(body), ms);
    });
  };
}

/** One guest program running `cells` in order; `egress`: the host server's `host:port`, `null`: loopback. */
export function matrixProgram(cells: readonly Cell[], egress: string | null, dead: number): string {
  return `
const http = require('node:http');
const https = require('node:https');
const util = require('node:util');
const net = require('node:net');
const { EventEmitter } = require('node:events');
const CELLS = [
${cells.map((c) => `  { id: ${JSON.stringify(c.id)}, run: async (ctx) => { ${c.code} } },`).join('\n')}
];
const uncaught = [];
process.on('uncaughtException', (e) => uncaught.push((e && e.code) + ':' + (e && e.message)));
const firstLine = (m) => String(m).split('\\n')[0];
const S = (v, depth = 0) => {
  if (v === null) return 'null';
  if (v === undefined) return 'undefined';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : String(v);
  if (typeof v === 'string') return JSON.stringify(v);
  if (typeof v === 'boolean' || typeof v === 'symbol') return String(v);
  if (typeof v === 'function') return 'fn ' + v.name + '/' + v.length;
  if (Buffer.isBuffer(v)) return 'Buffer(' + v.length + ')';
  if (Array.isArray(v)) return depth > 1 ? 'Array(' + v.length + ')' : '[' + v.map((x) => S(x, depth + 1)).join(',') + ']';
  const proto = Object.getPrototypeOf(v);
  const tag = proto === null ? '[null]' : proto === Object.prototype ? '' : proto.constructor.name;
  if (depth > 1) return tag + '{…}';
  return tag + '{' + Object.keys(v).sort().map((k) => k + ':' + S(v[k], depth + 1)).join(',') + '}';
};
const fields = (a) => Object.getOwnPropertyNames(a).filter((k) => !['_events', '_eventsCount', '_maxListeners'].includes(k)).sort().map((k) => k + '=' + S(a[k])).join(' ');
const E = (e) => 'THROW ' + (e && e.name) + (e && e.code ? ' ' + e.code : '') + ': ' + firstLine(e && e.message);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let saw = [];
let tags = 0;
const pool = (a) => 'sockets=' + S(Object.fromEntries(Object.entries(a.sockets).map(([k, v]) => [k, v.length]))) + ' free=' + S(Object.fromEntries(Object.entries(a.freeSockets).map(([k, v]) => [k, v.length]))) + ' requests=' + S(Object.fromEntries(Object.entries(a.requests).map(([k, v]) => [k, v.length]))) + ' total=' + a.totalSocketCount;

function get(o, view = {}) {
  return new Promise((resolve) => {
    const ev = [];
    let req;
    let done = false;
    const finish = (s) => { if (!done) { done = true; resolve(s); } };
    const mod = o.mod || http;
    const opts = { host: o.host ?? ctx.base.host, port: o.port ?? ctx.base.port, path: o.path };
    if (!o.omitAgent) opts.agent = o.agent;
    if (o._defaultAgent !== undefined) opts._defaultAgent = o._defaultAgent;
    if (o.socketPath !== undefined) opts.socketPath = o.socketPath;
    if (o.signal !== undefined) opts.signal = o.signal;
    if (o.timeout !== undefined) opts.timeout = o.timeout;
    Object.assign(opts, o.extra);
    try {
      req = o.url
        ? o.omitAgent
          ? mod.get(o.url)
          : mod.get(o.url, { agent: o.agent })
        : mod.get(opts);
    } catch (e) {
      return finish(E(e));
    }
    const head = [];
    if (!view.brief) head.push('req.agent===agent ' + (req.agent === o.agent), 'shouldKeepAlive ' + req.shouldKeepAlive);
    if (view.members) head.push('during(' + pool(view.members) + ')');
    req.on('socket', (s) => { ev.push('socket'); view.at?.socket?.(s); });
    req.on('timeout', () => ev.push('timeout'));
    req.on('close', () => ev.push('close'));
    req.on('error', (e) => { ev.push('error ' + (e.code ?? e.name + ':' + firstLine(e.message))); if (!req.res) setTimeout(() => finish(head.concat(view.events ? ev : ev.filter((x) => x.startsWith('error'))).join(' ')), 20); });
    req.on('response', (res) => {
      ev.push('response ' + res.statusCode);
      view.at?.response?.();
      let body = '';
      res.on('data', (c) => (body += c));
      res.on('error', (e) => ev.push('res-error ' + e.code));
      res.on('end', () => {
        ev.push('end');
        view.at?.end?.();
        setTimeout(() => {
          const parts = [...head, 'status ' + res.statusCode, 'body ' + body, 'reusedSocket ' + req.reusedSocket];
          if (!view.brief) parts.push('shouldKeepAlive.after ' + req.shouldKeepAlive, 'socket.destroyed ' + (req.socket && req.socket.destroyed));
          if (view.members) parts.push('after(' + pool(view.members) + ')');
          if (view.events) parts.push('events ' + ev.join(','));
          finish(parts.join(' '));
        }, 30);
      });
    });
    setTimeout(() => finish(head.concat(['no answer', 'events ' + ev.join(',')]).join(' ')), view.timeoutMs || 3000);
  });
}

const ctx = {
  http, https, util, net, EventEmitter, S, fields, wait, pool, get,
  dead: ${dead},
  saw: (s) => saw.push(s),
  seen: () => { const s = saw.join(';'); saw = []; return s; },
  tag: () => 'c' + ++tags + '-' + Math.random().toString(36).slice(2),
  url: (p) => 'http://' + ctx.base.host + ':' + ctx.base.port + p,
  order: (tag) => new Promise((r) => http.get(ctx.url('/order-log?cell=' + tag), { agent: false }, (res) => { let b = ''; res.on('data', (c) => (b += c)); res.on('end', () => r(b)); })),
  maxInFlight: (log) => { let cur = 0, hi = 0; for (const ev of log.split(',')) { if (ev.startsWith('arrive ')) hi = Math.max(hi, ++cur); else if (ev.startsWith('end ')) cur--; } return hi; },
};

(async () => {
  let server = null;
  let other = null;
  const order = new Map();
  const handler = (${serverHandler.toString()})(order);
  if (${JSON.stringify(egress)} === null) {
    server = http.createServer(handler);
    await new Promise((r) => server.listen(0, r));
    ctx.base = { host: '127.0.0.1', port: server.address().port };
  } else {
    const [host, port] = ${JSON.stringify(egress)}.split(':');
    ctx.base = { host, port: Number(port) };
  }
  other = http.createServer((q, s) => s.end('other'));
  await new Promise((r) => other.listen(0, r));
  ctx.other = other.address().port;
  for (const c of CELLS) {
    let log;
    try {
      log = String(await c.run(ctx));
    } catch (e) {
      log = E(e);
    }
    console.log('CELL ' + c.id + ' | ' + log.replaceAll(String(ctx.base.port), 'PORT').replaceAll(String(ctx.other), 'OTHER').replaceAll(String(ctx.dead), 'DEAD').replaceAll(ctx.base.host, 'HOST'));
    if (uncaught.length) console.log('CELL ' + c.id + '#uncaught | ' + uncaught.splice(0).join(' ; '));
  }
  for (const s of [server, other]) if (s) { s.closeAllConnections?.(); s.close(); }
  http.globalAgent?.destroy?.();
})();
`;
}

/** `CELL <id> | <log>` lines → id → log. */
export function parseCells(stdout: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const line of stdout.split('\n')) {
    if (!line.startsWith('CELL ')) continue;
    const bar = line.indexOf(' | ');
    out.set(line.slice(5, bar), line.slice(bar + 3));
  }
  return out;
}
