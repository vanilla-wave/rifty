// Consumer C12 (unit 8b inventory): the sockets of an HTTP upgrade (server `'upgrade'` and client
// `'upgrade'`) under Node's stream functions: a WebSocket handshake and one text frame.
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
const crypto = require('node:crypto');
const stream = require('node:stream');
const { Readable, Writable, finished } = stream;
const KEY = 'dGhlIHNhbXBsZSBub25jZQ==';
const ACCEPT = crypto
  .createHash('sha1')
  .update(`${KEY}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
  .digest('base64');
const HANDSHAKE = `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${ACCEPT}\r\n\r\n`;
const FRAME = Buffer.from([0x81, 0x02, 0x68, 0x69]); // FIN text «hi», server → client (unmasked)
const chain = (o) =>
  `Stream:${o instanceof stream.Stream} Readable:${o instanceof Readable} Writable:${o instanceof Writable} isReadable:${stream.isReadable(o)} isWritable:${stream.isWritable(o)}`;
let onUpgrade = () => {};
const server = http.createServer();
server.on('upgrade', (req, socket, head) => onUpgrade(req, socket, head));
let port = 0;
const upgrade = () =>
  http.request({
    port,
    host: '127.0.0.1',
    path: '/ws',
    headers: {
      Connection: 'Upgrade',
      Upgrade: 'websocket',
      'Sec-WebSocket-Key': KEY,
      'Sec-WebSocket-Version': '13',
    },
  });
// Server and client lines are separate subs: their relative order crosses the transport.
row(
  'handshake + frame through Readable.pipe(socket)',
  ['server', 'client'],
  ['server close', 'client close'],
  (out, end) => {
    onUpgrade = (_req, socket, head) => {
      out('server', `upgrade head=${head.length} ${chain(socket)}`);
      try {
        finished(socket, (...a) => out('server', `finished ${args(a)}`));
        out('server', 'finished accepted');
      } catch (e) {
        out('server', `finished threw ${e2s(e)}`);
      }
      socket
        .on('end', () => out('server', 'end'))
        .on('close', () => {
          out('server', 'close');
          end('server close');
        });
      socket.write(HANDSHAKE);
      Readable.from([FRAME]).pipe(socket);
    };
    const req = upgrade();
    req.on('upgrade', (res, socket, head) => {
      out('client', `upgrade ${res.statusCode} ${chain(socket)}`);
      let got = Buffer.from(head);
      socket.on('data', (d) => {
        got = Buffer.concat([got, d]);
      });
      socket.on('end', () => {
        out('client', `end bytes=${got.toString('hex')}`);
        socket.end();
      });
      socket.on('close', () => {
        out('client', 'close');
        end('client close');
      });
    });
    req.on('error', (e) => {
      out('client', `error ${e2s(e)}`);
      end('client close');
    });
    req.end();
  },
);
row(
  'server socket.destroy(err) after the handshake',
  ['server', 'client'],
  ['server close', 'client close'],
  (out, end) => {
    onUpgrade = (_req, socket) => {
      socket
        .on('error', (e) => out('server', `error ${e2s(e)}`))
        .on('close', () => {
          out('server', `close destroyed=${socket.destroyed}`);
          end('server close');
        });
      socket.write(HANDSHAKE, () => setTimeout(() => socket.destroy(new Error('uboom')), 20));
    };
    const req = upgrade();
    req.on('upgrade', (res, socket) => {
      out('client', `upgrade ${res.statusCode}`);
      socket.on('error', (e) => out('client', `error ${e2s(e)}`));
      socket
        .on('end', () => out('client', 'end'))
        .on('close', () => {
          out('client', 'close');
          end('client close');
        });
      socket.resume();
    });
    req.on('error', (e) => {
      out('client', `error ${e2s(e)}`);
      end('client close');
    });
    req.end();
  },
);
// The client's socket: its own destroy, and what the server's 'end' sees of it.
row(
  'client socket.destroy(err) after the handshake',
  ['client', 'server'],
  ['client close', 'server end'],
  (out, end) => {
    onUpgrade = (_req, socket) => {
      socket
        .on('error', () => {})
        .on('end', () => {
          out('server', 'end');
          socket.destroy();
          end('server end');
        })
        .on('close', () => end('server end'));
      socket.resume();
      socket.write(HANDSHAKE);
    };
    const req = upgrade();
    req.on('upgrade', (_res, socket) => {
      socket
        .on('error', (e) => out('client', `error ${e2s(e)}`))
        .on('close', () => {
          out('client', `close destroyed=${socket.destroyed}`);
          end('client close');
        });
      socket.resume();
      setTimeout(() => socket.destroy(new Error('cdestroy')), 20);
    });
    req.on('error', (e) => {
      out('client', `error ${e2s(e)}`);
      end();
    });
    req.end();
  },
);
server.listen({ port: 0, host: '127.0.0.1' }, () => {
  port = server.address().port;
  ROWS.push({
    name: 'server.close()',
    subs: ['cb'],
    ends: ['close cb'],
    ms: 5000,
    run: (out, end) =>
      server.close((...a) => {
        out('cb', args(a));
        end('close cb');
      }),
  });
  runRows();
});
