// Consumers C26, C27 (unit 8b contract): a `net.Server` connection socket (rifty's `HttpFramedSocket`,
// Node's `net.Socket`), driven by an in-program `http.get` to its port, and `new net.Socket()`.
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
const net = require('node:net');
const http = require('node:http');
const stream = require('node:stream');
const { Readable, Writable, finished } = stream;
const chain = (o) =>
  `Stream:${o instanceof stream.Stream} Readable:${o instanceof Readable} Writable:${o instanceof Writable} Duplex:${o instanceof stream.Duplex} isReadable:${stream.isReadable(o)} isWritable:${stream.isWritable(o)}`;
const settle = (n, end) => {
  let left = n;
  return () => {
    left -= 1;
    if (left === 0) end();
  };
};
let onSocket = () => {};
const server = net.createServer((sock) => onSocket(sock));
let port = 0;
const get = (out, done) => {
  http
    .get({ port, host: '127.0.0.1', path: '/x', agent: false }, (res) => {
      let b = '';
      res
        .on('data', (d) => {
          b += d;
        })
        .on('end', () => {
          out('client', `${res.statusCode} ${b}`);
          done();
        });
      res.on('error', (e) => {
        out('client', `res error ${e.code}`);
        done();
      });
    })
    .on('error', (e) => {
      out('client', `error ${e.code}`);
      done();
    });
};
row(
  'connection socket: request bytes, reply with end(data), finished',
  ['socket', 'client'],
  (out, end) => {
    const done = settle(2, end);
    onSocket = (sock) => {
      out('socket', chain(sock));
      let head = '';
      sock.once('data', (d) => out('socket', `first chunk Buffer:${Buffer.isBuffer(d)}`));
      sock.on('data', (d) => {
        head += Buffer.from(d).toString('latin1');
        if (head.includes('\r\n\r\n')) {
          out('socket', `request line ${JSON.stringify(head.split('\r\n')[0])}`);
          sock.end('HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nhi');
        }
      });
      sock.on('end', () => out('socket', 'end')).on('finish', () => out('socket', 'finish'));
      sock.on('close', () => {
        out('socket', 'close');
        done();
      });
      try {
        finished(sock, (...a) => out('socket', `finished cb ${args(a)}`));
      } catch (e) {
        out('socket', `finished threw ${e.code || e.name}`);
      }
    };
    get(out, done);
  },
);
row('connection socket: destroy(err)', ['socket', 'client'], (out, end) => {
  const done = settle(2, end);
  onSocket = (sock) => {
    sock.on('error', (e) => out('socket', `error ${e2s(e)}`));
    sock.on('close', () => {
      out('socket', `close destroyed=${sock.destroyed}`);
      done();
    });
    sock.once('data', () => sock.destroy(new Error('nboom')));
  };
  get(out, done);
});
row('new net.Socket()', ['socket'], (out, end) => {
  try {
    const s = new net.Socket();
    out('socket', `${chain(s)} destroyed=${s.destroyed}`);
    s.destroy();
  } catch (e) {
    out('socket', `threw ${e.code || e.name}`);
  }
  end();
});
server.listen(0, '127.0.0.1', () => {
  port = server.address().port;
  row('server.close()', ['cb'], (out, end) =>
    server.close((...a) => {
      out('cb', args(a));
      end();
    }),
  );
  runRows();
});
