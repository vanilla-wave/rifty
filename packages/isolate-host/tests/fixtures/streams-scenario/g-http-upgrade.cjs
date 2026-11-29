// Consumer C12 (unit 8b contract): the sockets of an HTTP upgrade (server `'upgrade'` and client
// `'upgrade'`) under Node's stream functions: a WebSocket handshake and one text frame.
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
row('handshake + frame through Readable.pipe(socket)', ['server', 'client'], (out, end) => {
  let n = 0;
  const both = () => {
    if (++n === 2) end();
  };
  onUpgrade = (_req, socket, head) => {
    out('server', `upgrade head=${head.length} ${chain(socket)}`);
    try {
      finished(socket, (...a) => out('server', `finished ${args(a)}`));
      out('server', 'finished accepted');
    } catch (e) {
      out('server', `finished threw ${e.code || e.name}`);
    }
    socket
      .on('end', () => out('server', 'end'))
      .on('close', () => {
        out('server', 'close');
        both();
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
      both();
    });
  });
  req.on('error', (e) => {
    out('client', `error ${e2s(e)}`);
    both();
  });
  req.end();
});
row('server socket.destroy(err) after the handshake', ['server', 'client'], (out, end) => {
  let n = 0;
  const both = () => {
    if (++n === 2) end();
  };
  onUpgrade = (_req, socket) => {
    socket
      .on('error', (e) => out('server', `error ${e2s(e)}`))
      .on('close', () => {
        out('server', `close destroyed=${socket.destroyed}`);
        both();
      });
    socket.write(HANDSHAKE, () => setTimeout(() => socket.destroy(new Error('uboom')), 20));
  };
  const req = upgrade();
  req.on('upgrade', (res, socket) => {
    out('client', `upgrade ${res.statusCode}`);
    socket.on('error', (e) => out('client', `error ${e.code}`));
    socket
      .on('end', () => out('client', 'end'))
      .on('close', () => {
        out('client', 'close');
        both();
      });
    socket.resume();
  });
  req.on('error', (e) => {
    out('client', `error ${e2s(e)}`);
    both();
  });
  req.end();
});
server.listen({ port: 0, host: '127.0.0.1' }, () => {
  port = server.address().port;
  ROWS.push({
    name: 'server.close()',
    subs: ['cb'],
    ms: 5000,
    run: (out, end) =>
      server.close((...a) => {
        out('cb', args(a));
        end();
      }),
  });
  runRows();
});
