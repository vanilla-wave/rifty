// Consumers C8–C11 (unit 8b inventory): `addAbortSignal` + abort on rifty's http objects (server
// `req`, `req.socket`, `res`, the `ClientRequest`); `g-http`'s twin, its own program because an abort
// listener's throw ends the in-process run. `agent: false`: one connection per request.
// --- rows: the same text in every g-* program (fixtures README; consumer-guards.test.ts checks) ---
// row(name, subs, ends, run, ms, unref): `run(out, end)` records `out(sub, value)` and reports each
// terminal event named in `ends` by `end(which)` (`end()`: all of them). When every one arrived, or at the
// deadline — one timer of `ms` (3 s by default), printing `<name>: TIMEOUT => <ms> ms, no <ends that did
// not arrive>` — the row runs the cleanup `run` returned (kill a child, close a socket; on a timeout
// only) and prints one `<name>: <sub> => <values>` line per declared sub, in declared order, values of one
// sub in event order. What a row records after its line (`late: <name>: <sub> => <value>`), a process
// warning (`warning: <name>:<code> => seen`) and an uncaught error (`uncaught: <error> => seen`; recorded,
// not fatal, so later rows run) print 250 ms after the last row, then `tail => done`; or, when the process
// exits first, then `exit before tail`. They are sorted by what they are about, each source keeps its
// own order; one recorded after the tail prints at once as `after tail: …`. `unref`: the deadline does not
// hold the loop.
const ROWS = [];
const NOTES = [];
let tailed = false;
const e2s = (e) =>
  e
    ? e.code
      ? String(e.code)
      : e.feature
        ? `${e.name} ${e.feature}`
        : `${e.name}:${e.message}`
    : 'none';
const kindOf = (c) =>
  typeof c === 'string'
    ? 'string'
    : Buffer.isBuffer(c)
      ? 'Buffer'
      : (c?.constructor?.name ?? typeof c);
const note = (key, value) => {
  if (tailed) console.log(`after tail: ${key} => ${value}`);
  else NOTES.push({ key, value });
};
const printNotes = () => {
  // Stable: what one source recorded keeps its order.
  NOTES.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  for (const { key, value } of NOTES.splice(0)) console.log(`${key} => ${value}`);
};
process.on('warning', (w) => note(`warning: ${w.name}${w.code ? `:${w.code}` : ''}`, 'seen'));
process.on('uncaughtException', (e) => note(`uncaught: ${e2s(e)}`, 'seen'));
process.on('exit', () => {
  if (tailed) return;
  printNotes();
  console.log('exit before tail');
});
const row = (name, subs, ends, run, ms = 3000, unref = false) =>
  ROWS.push({ name, subs, ends, run, ms, unref });
const args = (a) =>
  `args=${a.length} ${a.map((v) => (v instanceof Error ? e2s(v) : String(v))).join(' ')}`.trim();
function runRows() {
  const next = () => {
    const r = ROWS.shift();
    if (r === undefined) {
      setTimeout(() => {
        printNotes();
        tailed = true;
        console.log('tail => done');
      }, 250);
      return;
    }
    const seen = new Map(r.subs.map((s) => [s, []]));
    const left = new Set(r.ends);
    let open = true;
    const out = (sub, v) => {
      if (!seen.has(sub)) throw new Error(`${r.name}: undeclared sub ${sub}`);
      if (open) seen.get(sub).push(String(v));
      else note(`late: ${r.name}: ${sub}`, v);
    };
    let cleanup;
    const close = (timedOut) => {
      open = false;
      clearTimeout(timer);
      for (const [sub, vs] of seen)
        console.log(`${r.name}: ${sub} => ${vs.join(', ') || '(none)'}`);
      if (timedOut) {
        console.log(`${r.name}: TIMEOUT => ${r.ms} ms, no ${[...left].join(', ')}`);
        if (typeof cleanup === 'function') cleanup();
      }
      setTimeout(next, 20);
    };
    const end = (which) => {
      if (!open) return;
      if (which === undefined) left.clear();
      else if (r.ends.includes(which)) left.delete(which);
      else throw new Error(`${r.name}: undeclared end ${which}`);
      if (left.size === 0) close(false);
    };
    const timer = setTimeout(() => open && close(true), r.ms);
    if (r.unref) timer.unref();
    try {
      cleanup = r.run(out, end);
    } catch (e) {
      console.log(`${r.name}: threw => ${e2s(e)}`);
      end();
    }
  };
  next();
}
// --- end rows ---
const http = require('node:http');
const stream = require('node:stream');
const { addAbortSignal } = stream;
let handler = () => {};
const server = http.createServer((req, res) => handler(req, res));
let port = 0;
const request = (opts, onRes) =>
  http.request({ port, host: '127.0.0.1', path: '/', agent: false, ...opts }, onRes);
/** The client's view of one request: `<status> <body>` or the error code. */
const fetchText = (opts, body) =>
  new Promise((resolve) => {
    const req = request(opts, (res) => {
      let b = '';
      res.setEncoding('utf8');
      res
        .on('data', (d) => {
          b += d;
        })
        .on('end', () => resolve(`${res.statusCode} ${b}`));
      res.on('error', (e) => resolve(`res error ${e2s(e)}`));
    });
    req.on('error', (e) => resolve(`error ${e2s(e)}`));
    if (body !== undefined) req.write(body);
    req.end();
  });
const SERVER = [
  ['req', (req) => req],
  ['req.socket', (req) => req.socket],
  ['res', (_req, res) => res],
];
for (const [what, pick] of SERVER) {
  row(
    `server ${what}: addAbortSignal then abort`,
    ['o', 'client'],
    ['o close', 'client'],
    (out, end) => {
      handler = (req, res) => {
        const o = pick(req, res);
        const ac = new AbortController();
        try {
          addAbortSignal(ac.signal, o);
        } catch (e) {
          out('o', `addAbortSignal threw ${e2s(e)}`);
          res.end('not aborted');
          return end('o close');
        }
        o.on('error', (e) => out('o', `error ${e2s(e)}`));
        o.on('close', () => {
          out('o', `close destroyed=${o.destroyed}`);
          end('o close');
        });
        ac.abort();
        out('o', `after abort destroyed=${o.destroyed}`);
        setTimeout(() => {
          if (!res.writableEnded) res.end('still open');
        }, 50);
      };
      fetchText({}).then((r) => {
        out('client', r);
        end('client');
      });
    },
  );
}
row('ClientRequest: addAbortSignal then abort', ['req', 'server'], ['req close'], (out, end) => {
  handler = (req, res) => {
    req.on('close', () => out('server', 'req close'));
    req.resume();
  };
  const creq = request({ method: 'POST' });
  const ac = new AbortController();
  try {
    addAbortSignal(ac.signal, creq);
  } catch (e) {
    out('req', `addAbortSignal threw ${e2s(e)}`);
  }
  creq.on('error', (e) => out('req', `error ${e2s(e)}`));
  creq.on('close', () => {
    out('req', `close destroyed=${creq.destroyed}`);
    setTimeout(() => end('req close'), 50);
  });
  creq.write('a');
  setTimeout(() => {
    ac.abort();
    out('req', `after abort destroyed=${creq.destroyed}`);
  }, 20);
  return () => creq.destroy();
});
server.listen({ port: 0, host: '127.0.0.1' }, () => {
  port = server.address().port;
  row('server.close()', ['cb'], ['close cb'], (out, end) =>
    server.close((...a) => {
      out('cb', args(a));
      end('close cb');
    }),
  );
  runRows();
});
