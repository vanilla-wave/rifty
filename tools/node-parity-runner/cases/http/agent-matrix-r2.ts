/**
 * Round-2 parity cells for `agent-matrix.ts` (kept in a sibling file so
 * `agent-matrix.ts` stays under the 800-line ratchet): globalAgent in-place
 * mutations and protocol checks, https.Agent on http:, explicit empty SNI,
 * direct `proxyEnv` cases + invalid config, invalid `false`/`null` connect
 * options, empty `path`, request `defaultPort`, and refused-key mutation
 * guards.
 */
import type { Cell } from './agent-matrix.ts';

const GLOBAL_RESTORE =
  "finally { for (const k of ['createConnection', 'addRequest', 'createSocket']) delete g[k]; delete g.options.port; delete g.options.lookup; g.maxSockets = Infinity; g.keepAlive = true; g.destroy(); }";

export function round2Cells(): Cell[] {
  const cells: Cell[] = [];
  const lb = (id: string, code: string): void => {
    cells.push({ id: `request/loopback/${id}`, route: 'loopback', code });
  };
  const eg = (id: string, code: string): void => {
    cells.push({ id: `request/egress/${id}`, route: 'egress', code });
  };

  // B1: in-place mutations & protocol checks on built-in http.globalAgent / https.globalAgent
  lb(
    'globalAgent-mutate/options.port',
    `const g = ctx.http.globalAgent; g.destroy(); g.options.port = ctx.other; try { return await ctx.get({ omitAgent: true, path: '/echo' }, { brief: true }); } ${GLOBAL_RESTORE}`,
  );
  lb(
    'globalAgent-mutate/explicit-agent-options.port',
    `const g = ctx.http.globalAgent; g.destroy(); g.options.port = ctx.other; try { return await ctx.get({ agent: g, path: '/echo' }, { brief: true }); } ${GLOBAL_RESTORE}`,
  );
  lb(
    'globalAgent-mutate/addRequest',
    `const g = ctx.http.globalAgent; g.destroy(); const orig = g.addRequest; g.addRequest = function (req, o) { ctx.saw('ar'); return orig.call(this, req, { ...o, port: ctx.other }); }; try { return (await ctx.get({ omitAgent: true, path: '/echo' }, { brief: true })) + ' saw ' + ctx.seen(); } ${GLOBAL_RESTORE}`,
  );
  lb(
    'globalAgent-mutate/createConnection',
    `const g = ctx.http.globalAgent; g.destroy(); const orig = g.createConnection; g.createConnection = function (o, cb) { ctx.saw('cc'); return orig.call(this, { ...o, port: ctx.other }, cb); }; try { return (await ctx.get({ omitAgent: true, path: '/echo' }, { brief: true })) + ' saw ' + ctx.seen(); } ${GLOBAL_RESTORE}`,
  );
  lb(
    'globalAgent-mutate/proto-createConnection',
    `const g = ctx.http.globalAgent; g.destroy(); const P = ctx.http.Agent.prototype; const orig = P.createConnection; P.createConnection = function (o, cb) { ctx.saw('proto-cc'); return orig.call(this, o, cb); }; try { return (await ctx.get({ omitAgent: true, path: '/echo?proto' }, { brief: true })) + ' saw ' + ctx.seen(); } finally { P.createConnection = orig; g.destroy(); }`,
  );
  lb(
    'globalAgent-mutate/options.lookup',
    `const g = ctx.http.globalAgent; g.destroy(); let calls = 0; g.options.lookup = (h, o, cb) => { calls++; cb(Object.assign(new Error('denied'), { code: 'EPIN' })); }; try { return (await ctx.get({ omitAgent: true, url: 'http://localhost:' + ctx.base.port + '/echo' }, { brief: true })) + ' calls=' + calls; } ${GLOBAL_RESTORE}`,
  );
  lb(
    'globalAgent-mutate/maxSockets=1',
    `const g = ctx.http.globalAgent; g.destroy(); g.maxSockets = 1; const tag = ctx.tag(); try { await Promise.all([1, 2, 3].map((t) => new Promise((r) => ctx.http.get(ctx.url('/order?ms=60&cell=' + tag + '&t=' + t), (res) => { res.resume(); res.on('end', r); }).on('error', r)))); const log = await ctx.order(tag); return 'max ' + ctx.maxInFlight(log); } ${GLOBAL_RESTORE}`,
  );
  lb(
    'globalAgent-mutate/keepAlive=false',
    `const g = ctx.http.globalAgent; g.destroy(); g.keepAlive = false; try { return await ctx.get({ omitAgent: true, path: '/echo' }, { brief: true }); } ${GLOBAL_RESTORE}`,
  );
  lb(
    'globalAgent-protocol/http-with-https-globalAgent',
    `return ctx.get({ agent: ctx.https.globalAgent, path: '/echo' }, { brief: true });`,
  );
  eg(
    'globalAgent-protocol/https-with-http-globalAgent',
    `return ctx.get({ mod: ctx.https, url: 'https://' + ctx.base.host + ':' + ctx.dead + '/', agent: ctx.http.globalAgent }, { brief: true });`,
  );
  cells.push({
    id: 'construct/https/globalAgent-shape',
    route: 'loopback',
    code: `const g = ctx.https.globalAgent; return [typeof g.options, g instanceof ctx.https.Agent, g instanceof ctx.http.Agent, typeof g.addRequest, typeof g.destroy, g.keepAlive].join(' ');`,
  });

  // B2 (GPT Sol): https.Agent carrying http: protocol attempts TLS on plaintext server
  lb(
    'protocol-mismatch/https-agent-on-http',
    `const a = new ctx.https.Agent({ protocol: 'http:' }); return ctx.get({ agent: a, path: '/echo' }, { brief: true });`,
  );

  // B3 (GPT Sol): explicit SNI suppression (`servername: ''`) must be refused, not dropped
  eg(
    'https-agent-option/servername=empty',
    `return ctx.get({ mod: ctx.https, url: 'https://' + ctx.base.host + ':' + ctx.dead + '/', agent: new ctx.https.Agent({ servername: '' }) }, { brief: true });`,
  );

  // B2 (Claude): proxyEnv cases where Node connects directly (no throw for working behavior) + bad URL
  lb(
    'proxyEnv-direct/empty',
    `const a = new ctx.http.Agent({ proxyEnv: {} }); return ctx.get({ agent: a, path: '/echo' }, { brief: true });`,
  );
  lb(
    'proxyEnv-direct/https-only-var',
    `const a = new ctx.http.Agent({ proxyEnv: { HTTPS_PROXY: 'http://127.0.0.1:' + ctx.dead } }); return ctx.get({ agent: a, path: '/echo' }, { brief: true });`,
  );
  lb(
    'proxyEnv-direct/no-proxy-star',
    `const a = new ctx.http.Agent({ proxyEnv: { HTTP_PROXY: 'http://127.0.0.1:' + ctx.dead, NO_PROXY: '*' } }); return ctx.get({ agent: a, path: '/echo' }, { brief: true });`,
  );
  lb(
    'proxyEnv-direct/socks-ignored',
    `const a = new ctx.http.Agent({ proxyEnv: { HTTP_PROXY: 'socks5://127.0.0.1:' + ctx.dead } }); return ctx.get({ agent: a, path: '/echo' }, { brief: true });`,
  );
  lb(
    'proxyEnv-direct/no-proxy-vars',
    `const a = new ctx.http.Agent({ proxyEnv: { PATH: '/bin', HOME: '/x' } }); return ctx.get({ agent: a, path: '/echo' }, { brief: true });`,
  );
  cells.push({
    id: 'construct/http/option/proxyEnv/bad-url',
    route: 'loopback',
    code: `const a = new ctx.http.Agent({ proxyEnv: { HTTP_PROXY: 'http://[bad' } }); return ctx.fields(a);`,
  });

  // S1 (GPT Sol): `inert()` accepting `false`/`null` bypasses Node validation
  for (const key of [
    'fd',
    'highWaterMark',
    'readableHighWaterMark',
    'writableHighWaterMark',
    'defaultEncoding',
  ]) {
    lb(
      `agent-option-invalid/${key}=false`,
      `const a = new ctx.http.Agent({ ${key}: false }); return ctx.get({ agent: a, path: '/echo' }, { brief: true });`,
    );
  }
  eg(
    'https-agent-option-invalid/checkServerIdentity=false',
    `return ctx.get({ mod: ctx.https, url: 'https://' + ctx.base.host + ':' + ctx.dead + '/', agent: new ctx.https.Agent({ checkServerIdentity: false }) }, { brief: true });`,
  );
  eg(
    'https-agent-option-invalid/minDHSize=null',
    `return ctx.get({ mod: ctx.https, url: 'https://' + ctx.base.host + ':' + ctx.dead + '/', agent: new ctx.https.Agent({ minDHSize: null }) }, { brief: true });`,
  );

  // S2 (GPT Sol): empty string path ignored in Node, falsely refused in rifty
  lb(
    'agent-option/path=empty',
    `const a = new ctx.http.Agent(); a.options.path = ''; return ctx.get({ agent: a, path: '/echo' }, { brief: true });`,
  );

  // S2 (Claude): request-level `defaultPort` ignored (silent wrong port 80)
  lb(
    'request-option/defaultPort-with-agent',
    `const a = new ctx.http.Agent(); return await new Promise((r) => { const q = ctx.http.get({ host: ctx.base.host, path: '/echo', defaultPort: ctx.base.port, agent: a }, (res) => { let b = ''; res.on('data', (x) => (b += x)); res.on('end', () => r('status ' + res.statusCode + ' url ' + JSON.parse(b).u)); }); q.on('error', (e) => r('error ' + e.code)); });`,
  );
  lb(
    'request-option/defaultPort-no-agent',
    `return await new Promise((r) => { const q = ctx.http.get({ host: ctx.base.host, path: '/echo', defaultPort: ctx.base.port }, (res) => { let b = ''; res.on('data', (x) => (b += x)); res.on('end', () => r('status ' + res.statusCode + ' url ' + JSON.parse(b).u)); }); q.on('error', (e) => r('error ' + e.code)); });`,
  );

  // S1 (Claude): classifier mutation guards for refused connect keys previously unexercised
  lb(
    'agent-option/fd',
    `const a = new ctx.http.Agent({ fd: 99 }); return ctx.get({ agent: a, path: '/echo' }, { brief: true });`,
  );
  lb(
    'agent-option/onread',
    `const a = new ctx.http.Agent({ onread: { buffer: Buffer.alloc(16), callback() { return true; } } }); return ctx.get({ agent: a, path: '/echo' }, { brief: true });`,
  );
  lb(
    'agent-option/signal',
    `const ac = new AbortController(); ac.abort(); const a = new ctx.http.Agent({ signal: ac.signal }); return ctx.get({ agent: a, path: '/echo' }, { brief: true });`,
  );
  lb(
    'agent-option/highWaterMark',
    `const a = new ctx.http.Agent({ highWaterMark: 1024 }); return ctx.get({ agent: a, path: '/echo' }, { brief: true });`,
  );
  eg(
    'https-agent-option/pskCallback',
    `return ctx.get({ mod: ctx.https, url: 'https://' + ctx.base.host + ':' + ctx.dead + '/', agent: new ctx.https.Agent({ pskCallback: () => null }) }, { brief: true });`,
  );
  eg(
    'https-agent-option/session',
    `return ctx.get({ mod: ctx.https, url: 'https://' + ctx.base.host + ':' + ctx.dead + '/', agent: new ctx.https.Agent({ session: Buffer.from('x') }) }, { brief: true });`,
  );

  return cells;
}
