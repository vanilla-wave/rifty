// Consumers C26, C27 (unit 8b inventory): a `net.Server` connection socket (rifty's `HttpFramedSocket`,
// Node's `net.Socket`), driven by an in-program `http.get` to its port, and `new net.Socket()`.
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
const net = require('node:net');
const http = require('node:http');
const stream = require('node:stream');
const { Readable, Writable, finished } = stream;
const chain = (o) =>
  `Stream:${o instanceof stream.Stream} Readable:${o instanceof Readable} Writable:${o instanceof Writable} Duplex:${o instanceof stream.Duplex} isReadable:${stream.isReadable(o)} isWritable:${stream.isWritable(o)}`;
let onSocket = () => {};
const server = net.createServer((sock) => onSocket(sock));
let port = 0;
const get = (out, end) => {
  http
    .get({ port, host: '127.0.0.1', path: '/x', agent: false }, (res) => {
      let b = '';
      res
        .on('data', (d) => {
          b += d;
        })
        .on('end', () => {
          out('client', `${res.statusCode} ${b}`);
          end('client');
        });
      res.on('error', (e) => {
        out('client', `res error ${e2s(e)}`);
        end('client');
      });
    })
    .on('error', (e) => {
      out('client', `error ${e2s(e)}`);
      end('client');
    });
};
row(
  'connection socket: request bytes, reply with end(data), finished',
  ['socket', 'client'],
  ['socket close', 'client'],
  (out, end) => {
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
        end('socket close');
      });
      try {
        finished(sock, (...a) => out('socket', `finished cb ${args(a)}`));
      } catch (e) {
        out('socket', `finished threw ${e2s(e)}`);
      }
    };
    get(out, end);
  },
);
row(
  'connection socket: destroy(err)',
  ['socket', 'client'],
  ['socket close', 'client'],
  (out, end) => {
    onSocket = (sock) => {
      sock.on('error', (e) => out('socket', `error ${e2s(e)}`));
      sock.on('close', () => {
        out('socket', `close destroyed=${sock.destroyed}`);
        end('socket close');
      });
      sock.once('data', () => sock.destroy(new Error('nboom')));
    };
    get(out, end);
  },
);
row('new net.Socket()', ['socket'], ['the checks'], (out, end) => {
  try {
    const s = new net.Socket();
    out('socket', `${chain(s)} destroyed=${s.destroyed}`);
    s.destroy();
  } catch (e) {
    out('socket', `threw ${e2s(e)}`);
  }
  end('the checks');
});
server.listen(0, '127.0.0.1', () => {
  port = server.address().port;
  row('server.close()', ['cb'], ['close cb'], (out, end) =>
    server.close((...a) => {
      out('cb', args(a));
      end('close cb');
    }),
  );
  runRows();
});
