// Consumers C8–C11 (unit 8b contract): `addAbortSignal` + abort on rifty's http objects (server
// `req`, `req.socket`, `res`, the `ClientRequest`); `g-http`'s twin, its own program because an abort
// listener's throw ends the in-process run. `agent: false`: one connection per request.
// --- rows: the same text in every g-* program (fixtures README; consumer-guards.test.ts checks) ---
// row(name, subs, run, ms, unref): `run(out, end)` records `out(sub, value)`; at `end()`, or at its
// deadline — one timer of `ms` (3 s by default), printing `<name>: TIMEOUT => <ms> ms, nothing for
// <subs with no value>`, then the cleanup `run` returned (kill a child, close a socket) — the row prints
// one `<name>: <sub> => <values>` line per declared sub, in declared order, values of one sub in event
// order. What a row records after its line (`late: <name>: <sub> => <value>`), a process warning
// (`warning: <name>:<code> => seen`) and an uncaught error (`uncaught: <code> => seen`; recorded, not
// fatal, so later rows run) print sorted 500 ms after the last row, then `tail => done`; one recorded
// later prints at once as `after tail: …`. `unref`: the deadline does not hold the loop.
const ROWS = [];
const NOTES = [];
let tailed = false;
const e2s = (e) => (e ? (e.code ? String(e.code) : `${e.name}:${e.message}`) : 'none');
const note = (key, value) => {
  if (tailed) console.log(`after tail: ${key} => ${value}`);
  else NOTES.push(`${key} => ${value}`);
};
process.on('warning', (w) => note(`warning: ${w.name}${w.code ? `:${w.code}` : ''}`, 'seen'));
process.on('uncaughtException', (e) => note(`uncaught: ${e2s(e)}`, 'seen'));
process.on('exit', () => {
  if (!tailed) console.log('exit before tail');
});
const row = (name, subs, run, ms = 3000, unref = false) =>
  ROWS.push({ name, subs, run, ms, unref });
const args = (a) =>
  `args=${a.length} ${a.map((v) => (v instanceof Error ? e2s(v) : String(v))).join(' ')}`.trim();
function runRows() {
  const next = () => {
    const r = ROWS.shift();
    if (r === undefined) {
      setTimeout(() => {
        for (const line of NOTES.sort()) console.log(line);
        tailed = true;
        console.log('tail => done');
      }, 500);
      return;
    }
    const seen = new Map(r.subs.map((s) => [s, []]));
    let open = true;
    const out = (sub, v) => {
      if (!seen.has(sub)) throw new Error(`${r.name}: undeclared sub ${sub}`);
      if (open) seen.get(sub).push(String(v));
      else note(`late: ${r.name}: ${sub}`, v);
    };
    let cleanup;
    const end = (why) => {
      if (!open) return;
      open = false;
      clearTimeout(timer);
      for (const [sub, vs] of seen)
        console.log(`${r.name}: ${sub} => ${vs.join(', ') || '(none)'}`);
      if (why === 'TIMEOUT') {
        const none = [...seen].filter(([, vs]) => vs.length === 0).map(([sub]) => sub);
        console.log(
          `${r.name}: TIMEOUT => ${r.ms} ms, nothing for ${none.join(', ') || '(every sub had a value)'}`,
        );
        if (typeof cleanup === 'function') cleanup();
      }
      setTimeout(next, 20);
    };
    const timer = setTimeout(() => end('TIMEOUT'), r.ms);
    if (r.unref) timer.unref();
    try {
      cleanup = r.run(out, () => end());
    } catch (e) {
      console.log(`${r.name}: threw => ${e2s(e)}`);
      end();
    }
  };
  next();
}
// --- end rows ---
const http = require('node:http');
const crypto = require('node:crypto');
const stream = require('node:stream');
const { Readable, Writable, pipeline, finished, addAbortSignal, compose } = stream;
const chain = (o) =>
  `Stream:${o instanceof stream.Stream} Readable:${o instanceof Readable} Writable:${o instanceof Writable} isReadable:${stream.isReadable(o)} isWritable:${stream.isWritable(o)}`;
const sink = (into) =>
  new Writable({
    write(c, _e, cb) {
      into.push(String(c));
      cb();
    },
  });
const events = (o, out, sub, names = ['end', 'finish', 'close']) => {
  for (const n of names) o.on(n, () => out(sub, n));
  o.on('error', (e) => out(sub, `error ${e.code || e.name}`));
};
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
      res.on('error', (e) => resolve(`res error ${e.code || e.name}`));
    });
    req.on('error', (e) => resolve(`error ${e.code || e.name}`));
    if (body !== undefined) req.write(body);
    req.end();
  });
const settle = (n, end) => {
  let left = n;
  return () => {
    left -= 1;
    if (left === 0) end();
  };
};

const SERVER = [
  ['req', (req) => req],
  ['req.socket', (req) => req.socket],
  ['res', (_req, res) => res],
];
for (const [what, pick] of SERVER) {
  row(`server ${what}: addAbortSignal then abort`, ['o', 'client'], (out, end) => {
    const done = settle(2, end);
    handler = (req, res) => {
      const o = pick(req, res);
      const ac = new AbortController();
      try {
        addAbortSignal(ac.signal, o);
      } catch (e) {
        out('o', `addAbortSignal threw ${e.code || e.name}`);
        res.end('not aborted');
        return done();
      }
      o.on('error', (e) => out('o', `error ${e.code || e.name}`));
      o.on('close', () => {
        out('o', `close destroyed=${o.destroyed}`);
        done();
      });
      ac.abort();
      out('o', `after abort destroyed=${o.destroyed}`);
      setTimeout(() => {
        if (!res.writableEnded) res.end('still open');
      }, 50);
    };
    fetchText({}).then((r) => {
      out('client', r);
      done();
    });
  });
}
row('ClientRequest: addAbortSignal then abort', ['req', 'server'], (out, end) => {
  handler = (req, res) => {
    req.on('close', () => out('server', 'req close'));
    req.resume();
  };
  const creq = request({ method: 'POST' });
  const ac = new AbortController();
  try {
    addAbortSignal(ac.signal, creq);
  } catch (e) {
    out('req', `addAbortSignal threw ${e.code || e.name}`);
  }
  creq.on('error', (e) => out('req', `error ${e.code || e.name}`));
  creq.on('close', () => {
    out('req', `close destroyed=${creq.destroyed}`);
    setTimeout(end, 50);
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
  row('server.close()', ['cb'], (out, end) =>
    server.close((...a) => {
      out('cb', args(a));
      end();
    }),
  );
  runRows();
});
