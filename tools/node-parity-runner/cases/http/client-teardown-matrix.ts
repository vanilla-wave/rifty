/**
 * The client teardown matrix: every way a guest ends an `http.request` early,
 * at every stage of the exchange, with and without `'error'` listeners, over a
 * kept-alive and a closing connection, on both rifty routes. Each cell is one
 * request; its ordered event log (request, response, socket, what is thrown
 * uncaught) is compared with Node's. Cells are generated from the axes, not
 * picked; a cell rifty cannot run says why in {@link excluded}.
 */

export const ACTIONS = [
  'none',
  'req.destroy()',
  'req.destroy(err)',
  'res.destroy()',
  'res.destroy(err)',
  'req.abort()',
  'signal',
  'timeout',
  'server-close',
  // `stream.pipeline(res, w)` from `'response'`, `w` failing its first write: the response is the consumer's.
  'pipeline',
  // … `w` failing 30 ms after its first write (after a short response has closed).
  'pipeline→late-fail',
  // … `w` taking every chunk: the callback against the streams' `'close'`.
  'pipeline→ok',
  // `res.destroy()`, its `'aborted'` listener destroying the request with an error.
  'res.destroy()+aborted→req.destroy(err)',
  // `req.end(chunk, cb)` and `req.destroy()` in one tick.
  'req.end()+req.destroy()',
  // `req.end(cb)` once more.
  'req.end(cb)',
  // follow-redirects (axios's Node transport) on a 3xx: `req.destroy()`, then `res.destroy()`.
  'req.destroy()+res.destroy()',
] as const;
export const STAGES = [
  // `req.end()` and the action in the same tick: no socket yet.
  'pre-socket',
  // In the request's `'socket'` listener: the socket still connects (a pooled one has).
  'at-socket',
  // A tick after `'socket'` (minipass-fetch's `signal` → `abort()`).
  'socket-tick',
  // 20 ms after `'socket'`; the server holds the response.
  'pre-response',
  // In the request's `'response'` listener (follow-redirects on a 3xx).
  'at-response',
  // The response's first body chunk; the server holds the rest.
  'mid-body',
  // A PUT the server answers (413) before the request body ends: the action at
  // the response's `'end'`, `req.end()` 10 ms later.
  'early',
  // 10 ms after the response's `'end'`, the request's `'finish'` and its `'close'`.
  'after-both',
  // A response whose body nobody reads (complete, not ended): 30 ms after
  // `'response'`; on a closing connection 10 ms after the request's `'close'`.
  'unread',
] as const;
export const ROUTES = [
  // A real Node server on this host at a non-loopback address: rifty's host fetch.
  'egress',
  // A server in the guest itself: rifty's port registry.
  'loopback',
] as const;

export type Action = (typeof ACTIONS)[number];
export type Stage = (typeof STAGES)[number];
export type Route = (typeof ROUTES)[number];

export interface Cell {
  readonly id: string;
  readonly route: Route;
  readonly stage: Stage;
  readonly action: Action;
  /** An `'error'` listener on the request / on the response. */
  readonly reqError: boolean;
  readonly resError: boolean;
  /** The server answers `Connection: close`. */
  readonly close: boolean;
  /** A POST that writes `'a'` (its callback logged) before `end('bc')`; else a bodyless `end()`. */
  readonly body: boolean;
}

/** Stages where the request's body is still on its way: a body is an axis there. */
const BODY_STAGES: readonly Stage[] = ['pre-socket', 'at-socket', 'socket-tick', 'pre-response'];
/** Stages before the request's connection is up. */
const CONNECTING: readonly Stage[] = ['pre-socket', 'at-socket', 'socket-tick'];

/** Axis points rifty cannot run, and why; they are not cells. */
export function excluded(route: Route, stage: Stage, action: Action): string | null {
  if (
    (action.startsWith('res.') || action === 'req.destroy()+res.destroy()') &&
    (CONNECTING.includes(stage) || stage === 'pre-response')
  )
    return 'no response exists yet';
  if (action === 'pipeline' && stage !== 'mid-body')
    return 'the failing write needs a body chunk the server has sent and not ended';
  if (action.startsWith('pipeline→') && stage !== 'mid-body' && stage !== 'at-response')
    return "a pipeline is attached at `'response'`: the stage is the body it meets (whole or held)";
  if (
    action === 'timeout' &&
    (CONNECTING.includes(stage) || stage === 'early' || stage === 'at-response')
  )
    return 'its 10 ms timer races the exchange (a timer against I/O has no stable answer)';
  if (action === 'server-close' && (stage === 'at-socket' || stage === 'socket-tick'))
    return 'the server has no connection of the request yet to close';
  if (action === 'req.end()+req.destroy()' && stage !== 'early')
    return 'the request has ended at every other stage (req.end(cb) and req.destroy() cover it)';
  if (route === 'loopback' && action === 'server-close')
    return "rifty's own server cannot close a connection (IncomingMessage.socket.destroy: NotImplementedError)";
  return null;
}

export function matrixCells(): Cell[] {
  const cells: Cell[] = [];
  for (const route of ROUTES)
    for (const stage of STAGES)
      for (const action of ACTIONS) {
        if (excluded(route, stage, action) !== null) continue;
        for (const reqError of [true, false])
          for (const resError of [true, false])
            for (const close of [false, true])
              for (const body of BODY_STAGES.includes(stage) ? [false, true] : [false]) {
                const id = `${route}/${stage}/${action}/${reqError ? 'R' : 'r'}${resError ? 'S' : 's'}/${close ? 'close' : 'keep-alive'}${body ? '/body' : ''}`;
                cells.push({ id, route, stage, action, reqError, resError, close, body });
              }
      }
  return cells;
}

/** The ms a cell waits after its action and the request's `'close'` before its log is read. */
const SETTLE_MS = 60;
/** A request that never closes (a response kept unread) is read this long after the action. */
const OPEN_READ_MS = 300;
/** A cell whose stage never comes (an earlier error) is read after this. */
const STAGE_DEADLINE_MS = 400;
/**
 * A cell's request is destroyed this long after its log was read (`END`), so no
 * 5 s timer (the agent's idle timeout, the server's `keepAliveTimeout`) lands
 * in the late window, however long the batch.
 */
const LATE_WINDOW_MS = 1000;

interface HandlerRequest {
  readonly url?: string;
  readonly socket: { destroy(): void };
  resume(): void;
  on(event: 'end', listener: () => void): unknown;
}

interface HandlerResponse {
  statusCode: number;
  setHeader(name: string, value: string): unknown;
  writeHead(status: number, headers: Record<string, number>): unknown;
  write(chunk: string): unknown;
  end(chunk?: string, cb?: () => void): unknown;
}

/**
 * Server behaviour, the same on the host (egress) and in the guest (loopback,
 * its source text). No named inner functions: the text runs untranspiled.
 */
export function serverHandler(
  held: (() => void)[],
  sockets: Map<string, { destroy(): void }>,
): (req: HandlerRequest, res: HandlerResponse) => void {
  return (req, res) => {
    const u = new URL(req.url ?? '/', 'http://x');
    const id = u.searchParams.get('id');
    if (id !== null) sockets.set(id, req.socket);
    if (u.searchParams.has('close')) res.setHeader('connection', 'close');
    if (u.pathname === '/release') {
      for (const end of held.splice(0)) {
        try {
          end();
        } catch {}
      }
      res.end('released');
      return;
    }
    if (u.pathname === '/kill') {
      // After its own answer: a client transport that reused the target's
      // connection for `/kill` still gets it.
      const target = sockets.get(u.searchParams.get('target') ?? '');
      res.end('killed', () => target?.destroy());
      return;
    }
    if (u.pathname === '/slow') {
      held.push(() => res.end('late'));
      req.resume();
      return;
    }
    if (u.pathname === '/hold') {
      res.writeHead(200, { 'content-length': 10 });
      res.write('first');
      held.push(() => res.end('rest!'));
      req.resume();
      return;
    }
    if (u.pathname === '/early') {
      res.statusCode = 413;
      res.end('no');
      req.resume();
      return;
    }
    req.resume();
    req.on('end', () => res.end('ok'));
  };
}

/**
 * One guest program running `cells` in order. `egress`: the host server's
 * `host:port`; `null` starts the server in the guest (loopback). Prints one
 * `CELL <id> | <events>` line per cell.
 */
export function matrixProgram(cells: readonly Cell[], egress: string | null): string {
  return `
const http = require('node:http');
const stream = require('node:stream');
const CELLS = ${JSON.stringify(cells)};
const SETTLE = ${SETTLE_MS};
const OPEN_READ = ${OPEN_READ_MS};
const DEADLINE = ${STAGE_DEADLINE_MS};
const LATE_WINDOW = ${LATE_WINDOW_MS};
const ends = [];
let current = null;
const orphan = [];
// A cell's events after its log was read.
const late = new Map();
process.on('uncaughtException', (e) => (current ?? orphan).push('UNCAUGHT ' + (e && e.code) + ':' + (e && e.message)));
const text = (x) => (x instanceof Error ? ' ' + x.code + ':' + x.message : '');
const held = [];

function runCell(c, base) {
  return new Promise((resolve) => {
    const ev = [];
    current = ev;
    let snapped = false;
    const log = (e) => (snapped ? (late.get(c.id) ?? late.set(c.id, []).get(c.id)) : ev).push(e);
    const tag = (who, obj, names) => {
      for (const n of names) obj.on(n, (x) => log(who + ':' + n + text(x)));
    };
    const ac = c.action === 'signal' ? new AbortController() : null;
    const path = c.stage === 'early' ? '/early' : c.stage === 'pre-response' ? '/slow' : c.stage === 'mid-body' ? '/hold' : '/ok';
    const query = '?id=' + encodeURIComponent(c.id) + (c.close ? '&close=1' : '');
    const opts = { host: base.host, port: base.port, path: path + query, method: c.stage === 'early' ? 'PUT' : c.body ? 'POST' : 'GET' };
    if (ac) opts.signal = ac.signal;
    const req = http.request(opts);
    let res = null;
    let acted = false;
    let read = false;
    let closed = false;
    const afterClose = [];
    req.on('close', () => { closed = true; for (const f of afterClose.splice(0)) f(); });
    const whenClosed = (f) => (closed ? f() : afterClose.push(f));
    const done = () => {
      if (read) return;
      read = true;
      const finish = () => {
        if (snapped) return;
        snapped = true;
        if (current === ev) current = null;
        // The cell's own teardown: an error nobody listens for would be uncaught in whatever cell runs then.
        const end = () => {
          log('END');
          if (!c.reqError) req.on('error', (x) => log('UNCAUGHT req:error' + text(x)));
          if (res && !c.resError) res.on('error', (x) => log('UNCAUGHT res:error' + text(x)));
          req.destroy();
        };
        ends.push(new Promise((r) => setTimeout(() => { end(); r(); }, LATE_WINDOW)));
        resolve('CELL ' + c.id + ' | ' + ev.join(', ') + ' | req.destroyed=' + req.destroyed + (res ? ' res.destroyed=' + res.destroyed : ''));
      };
      let timer = setTimeout(finish, OPEN_READ);
      whenClosed(() => { clearTimeout(timer); timer = setTimeout(finish, SETTLE); });
    };
    const act = () => {
      if (acted) return;
      acted = true;
      log('ACT');
      switch (c.action) {
        case 'req.destroy()': req.destroy(); break;
        case 'req.destroy(err)': req.destroy(new Error('E')); break;
        case 'res.destroy()': res.destroy(); break;
        case 'res.destroy(err)': res.destroy(new Error('E')); break;
        case 'req.abort()': req.abort(); break;
        case 'signal': ac.abort(); break;
        case 'timeout': req.setTimeout(10, () => { log('timeout-cb'); req.destroy(); }); break;
        // Its own connection: the agent's pool would hand it the cell's freed socket.
        case 'server-close': http.get('http://' + base.host + ':' + base.port + '/kill?target=' + encodeURIComponent(c.id), { agent: false }, (r) => r.resume()); break;
        case 'pipeline': case 'pipeline→late-fail': case 'pipeline→ok': break;
        case 'res.destroy()+aborted→req.destroy(err)':
          res.on('aborted', () => req.destroy(new Error('E2')));
          res.destroy();
          break;
        case 'req.end()+req.destroy()':
          req.end('y', (e) => log('act-end-cb' + text(e)));
          req.destroy();
          break;
        case 'req.end(cb)': req.end((e) => log('act-end-cb' + text(e))); break;
        case 'req.destroy()+res.destroy()': req.destroy(); res.destroy(); break;
      }
      done();
    };
    tag('req', req, ['socket', 'finish', 'abort', 'close', 'timeout']);
    if (c.reqError) tag('req', req, ['error']);
    req.on('socket', (s) => {
      // A freed socket is the pool's: after the read, its events are not the cell's.
      let freed = false;
      for (const n of ['close', 'free'])
        s.on(n, () => {
          if (!(snapped && freed)) log('socket:' + n);
          if (n === 'free') freed = true;
        });
      if (c.stage === 'pre-response') setTimeout(act, 20);
      if (c.stage === 'at-socket') act();
      if (c.stage === 'socket-tick') process.nextTick(act);
    });
    req.on('response', (r) => {
      res = r;
      log('req:response ' + r.statusCode);
      tag('res', r, ['aborted', 'end', 'close', 'timeout']);
      if (c.resError) tag('res', r, ['error']);
      if (c.stage === 'at-response') act();
      if (c.stage === 'mid-body') r.once('data', act);
      if (c.stage === 'unread') {
        if (c.close) whenClosed(() => setTimeout(act, 10));
        else setTimeout(act, 30);
      }
      if (c.stage === 'early') r.on('end', () => { act(); setTimeout(() => req.end('z', () => log('req:end-cb')), 10); });
      if (c.stage === 'after-both') {
        let ended = false;
        let finished = req.writableFinished;
        const both = () => { if (ended && finished) whenClosed(() => setTimeout(act, 10)); };
        r.on('end', () => { ended = true; both(); });
        if (!finished) req.on('finish', () => { finished = true; both(); });
      }
      if (c.action.startsWith('pipeline')) {
        const write = c.action === 'pipeline' ? (chunk, enc, cb) => cb(new Error('W'))
          : c.action === 'pipeline→late-fail' ? (chunk, enc, cb) => setTimeout(() => cb(new Error('W')), 30)
          : (chunk, enc, cb) => cb();
        const w = new stream.Writable({ write });
        w.on('close', () => log('w:close'));
        stream.pipeline(r, w, (err) => log('pipeline-cb' + text(err)));
      } else if (c.stage !== 'unread') r.resume();
    });
    if (c.stage === 'early') req.write('a');
    else if (c.body) { req.write('a', (e) => log('write-cb' + text(e))); req.end('bc'); }
    else req.end();
    if (c.stage === 'pre-socket') act();
    setTimeout(() => { if (!acted) { log('NO-STAGE'); done(); } }, DEADLINE);
  });
}

(async () => {
  let base;
  let server = null;
  const sockets = new Map();
  if (${JSON.stringify(egress)} === null) {
    server = http.createServer((${serverHandler.toString()})(held, sockets));
    await new Promise((r) => server.listen(0, r));
    base = { host: '127.0.0.1', port: server.address().port };
  } else {
    const [host, port] = ${JSON.stringify(egress)}.split(':');
    base = { host, port: Number(port) };
  }
  for (const c of CELLS) console.log(await runCell(c, base));
  current = null;
  await Promise.all(ends);
  await new Promise((r) => setTimeout(r, SETTLE));
  await new Promise((r) => http.get('http://' + base.host + ':' + base.port + '/release', (x) => { x.resume(); x.on('end', r); }).on('error', r));
  http.globalAgent?.destroy?.();
  if (server) server.close();
  // What is thrown after a cell was read, cleanup included.
  await new Promise((r) => setTimeout(r, SETTLE));
  for (const c of CELLS) console.log('LATE ' + c.id + ' | ' + (late.get(c.id) ?? []).join(', '));
  console.log('ORPHAN | ' + (orphan.join(', ') || '(none)'));
})();
`;
}

/** `CELL <id> | <log>` lines → id → log; `LATE <id> | <log>` → id + {@link LATE}; the `ORPHAN | <log>` line → {@link ORPHAN}. */
export function parseCells(stdout: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const line of stdout.split('\n')) {
    if (line.startsWith('ORPHAN | ')) out.set(ORPHAN, line.slice('ORPHAN | '.length));
    const late = line.startsWith('LATE ');
    if (!late && !line.startsWith('CELL ')) continue;
    const bar = line.indexOf(' | ');
    out.set(line.slice(5, bar) + (late ? LATE : ''), line.slice(bar + 3));
  }
  return out;
}

/** The key of a program's uncaught errors after its cells were read. */
export const ORPHAN = 'ORPHAN';
/** A cell's events after its log was read, its own teardown (`END`) included: key `<id>#late`. */
export const LATE = '#late';
