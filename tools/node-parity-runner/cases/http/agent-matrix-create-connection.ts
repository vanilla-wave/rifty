/**
 * `http.request({ createConnection })` without an agent (`_http_client.js:220,420`):
 * Node calls the function for the socket; rifty takes the default agent and does
 * not call it (declared, backlog net/http-client-socket-options; a function that
 * connects elsewhere: net/http-agent-connect-intent).
 */
import type { Cell } from './agent-matrix.ts';

/** A request with `createConnection` `fn` (and `extra` options); its log, then `calls=`. */
function withCreateConnection(fn: string, extra = ''): string {
  return `let calls = 0; const fn = ${fn}; const out = await Promise.race([ctx.wait(400).then(() => 'no answer'), new Promise((r) => { let q; try { q = ctx.http.get({ host: ctx.base.host, port: ctx.base.port, path: '/echo', createConnection: (...a) => { calls++; return fn(...a); }${extra} }, (s) => { let b = ''; s.on('data', (x) => (b += x)); s.on('end', () => r('status ' + s.statusCode + ' body ' + b.slice(0, 24))); }); } catch (e) { return r('THROW ' + (e.code ?? e.message)); } q.on('error', (e) => r('error ' + (e.code ?? e.name))); })]); return out + ' calls=' + calls;`;
}

export function createConnectionCells(): Cell[] {
  const cells: [string, string][] = [
    ['own-target', withCreateConnection('(o) => ctx.net.connect(o.port, o.host)')],
    ['other-target', withCreateConnection('(o) => ctx.net.connect(ctx.other, o.host)')],
    [
      'with-agent',
      withCreateConnection(
        '(o) => ctx.net.connect(ctx.other, o.host)',
        ', agent: new ctx.http.Agent()',
      ),
    ],
    ['throws', withCreateConnection("() => { throw new Error('boom'); }")],
    ['returns-nothing', withCreateConnection('() => undefined')],
  ];
  return cells.map(([name, code]) => ({
    id: `request/loopback/create-connection/${name}`,
    route: 'loopback',
    code,
  }));
}
