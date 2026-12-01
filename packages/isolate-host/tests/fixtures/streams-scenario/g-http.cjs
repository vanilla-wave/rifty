// Consumers C8–C11, C23 (unit 8b inventory): rifty's http objects under Node's stream functions —
// server `req` (IncomingMessage), `req.socket` (PortRegistrySocket), `res` (ServerResponse), the
// `ClientRequest`, client `res` (IncomingMessageFromFetch) and its socket — with a server and a
// client in this program. `agent: false`: each request has its own connection, closed after it.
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
const { Readable, Writable, pipeline, finished, compose } = stream;
const kinds = (cs) => `chunks ${[...new Set(cs.map(kindOf))].join('|') || 'none'}`;
const text = (cs) => JSON.stringify(cs.map(String).join(''));
const chain = (o) =>
  `Stream:${o instanceof stream.Stream} Readable:${o instanceof Readable} Writable:${o instanceof Writable} isReadable:${stream.isReadable(o)} isWritable:${stream.isWritable(o)}`;
const sink = (into) =>
  new Writable({
    write(c, _e, cb) {
      into.push(c);
      cb();
    },
  });
const events = (o, out, sub, names = ['end', 'finish', 'close']) => {
  for (const n of names) o.on(n, () => out(sub, n));
  o.on('error', (e) => out(sub, `error ${e2s(e)}`));
};
let handler = () => {};
const server = http.createServer((req, res) => handler(req, res));
let port = 0;
const request = (opts, onRes) =>
  http.request({ port, host: '127.0.0.1', path: '/', agent: false, ...opts }, onRes);
/** The client's view of one request: `<status> <body> <kind of its chunks>` or the error. */
const fetchText = (opts, body) =>
  new Promise((resolve) => {
    const req = request(opts, (res) => {
      const got = [];
      res.setEncoding('utf8');
      res
        .on('data', (d) => got.push(d))
        .on('end', () => resolve(`${res.statusCode} ${got.join('')} ${kinds(got)}`));
      res.on('error', (e) => resolve(`res error ${e2s(e)}`));
    });
    req.on('error', (e) => resolve(`error ${e2s(e)}`));
    if (body !== undefined) req.write(body);
    req.end();
  });
const client = (out, end, opts, body) =>
  fetchText(opts, body).then((r) => {
    out('client', r);
    end('client');
  });
const sha = (h) => h.digest('hex').slice(0, 16);

// Per server object: its chain, finished(o) beside o's own events.
const SERVER = [
  ['req', (req) => req],
  ['req.socket', (req) => req.socket],
  ['res', (_req, res) => res],
];
for (const [what, pick] of SERVER) {
  row(
    `server ${what}: chain, finished`,
    ['chain', 'events', 'client'],
    ['finished cb', 'client'],
    (out, end) => {
      handler = (req, res) => {
        const o = pick(req, res);
        out('chain', chain(o));
        events(o, out, 'events');
        try {
          finished(o, (...a) => {
            out('events', `finished cb ${args(a)}`);
            end('finished cb');
          });
        } catch (e) {
          out('events', `finished threw ${e2s(e)}`);
          end('finished cb');
        }
        res.end('ok');
      };
      client(out, end, {});
    },
  );
}
row('Readable.from(req)', ['values', 'client'], ['req read', 'client'], (out, end) => {
  handler = (req, res) => {
    const vals = [];
    const done = (what, reply) => {
      out('values', what);
      res.end(reply);
      end('req read');
    };
    try {
      Readable.from(req)
        .on('data', (d) => vals.push(d))
        .on('end', () => done(`${text(vals)} ${kinds(vals)}`, 'read'))
        .on('error', (e) => done(`error ${e2s(e)}`, 'error'));
    } catch (e) {
      done(`threw ${e2s(e)}`, 'threw');
    }
  };
  client(out, end, { method: 'POST' }, 'posted');
});
row('compose(res)', ['compose', 'client'], ['duplex close', 'client'], (out, end) => {
  handler = (_req, res) => {
    let d;
    try {
      d = compose(res);
    } catch (e) {
      out('compose', `threw ${e2s(e)}`);
      res.end('direct');
      return end('duplex close');
    }
    d.on('error', (e) => out('compose', `error ${e2s(e)}`));
    d.on('finish', () => out('compose', 'finish')).on('close', () => {
      out('compose', 'close');
      end('duplex close');
    });
    d.end('via compose');
  };
  client(out, end, {});
});
row(
  'Readable.from(res) on the server',
  ['from', 'client'],
  ['from checked', 'client'],
  (out, end) => {
    handler = (_req, res) => {
      try {
        Readable.from(res).on('error', (e) => out('from', `error ${e2s(e)}`));
        out('from', 'ok');
      } catch (e) {
        out('from', `threw ${e2s(e)}`);
      }
      res.end('ok');
      end('from checked');
    };
    client(out, end, {});
  },
);
// Route B ordered this callback after the client's end once (`route-b-s5-consumers.txt`).
row('pipeline(Readable.from, res)', ['cb', 'client', 'order'], ['cb', 'client'], (out, end) => {
  const order = [];
  handler = (_req, res) =>
    pipeline(Readable.from(['a', 'b', 'c']), res, (...a) => {
      out('cb', args(a));
      order.push('cb');
      end('cb');
    });
  fetchText({}).then((r) => {
    out('client', r);
    order.push('client end');
    out('order', order.join(' < '));
    end('client');
  });
});
row('Readable.pipe(res)', ['res', 'client'], ['res close', 'client'], (out, end) => {
  handler = (_req, res) => {
    events(res, out, 'res', ['finish', 'close']);
    res.on('close', () => end('res close'));
    Readable.from(['x', 'y']).pipe(res);
  };
  client(out, end, {});
});
row('pipeline(req, sink) of a small POST body', ['cb', 'client'], ['client'], (out, end) => {
  handler = (req, res) => {
    const got = [];
    pipeline(req, sink(got), (...a) => {
      out('cb', `${args(a)} body=${text(got)} ${kinds(got)}`);
      res.end('got');
    });
  };
  client(out, end, { method: 'POST' }, 'hello');
});
// A 16 MiB POST in 1000 chunks against a sink that holds its first chunk for 300 ms: how far the sender
// and the sink ran ahead while it was held, then the whole body. Only what pauses can hold the sender back.
const CHUNKS = 1000;
const CHUNK = 16384;
const chunkAt = (i) => {
  const c = Buffer.alloc(CHUNK, (i * 31) & 255);
  c.writeUInt32LE(i, 0);
  return c;
};
row(
  'pipeline(req, sink) of a 16 MiB POST, the sink held, then released',
  ['held', 'produced', 'cb', 'client'],
  ['cb', 'client'],
  (out, end) => {
    const sent = crypto.createHash('sha256');
    const got = crypto.createHash('sha256');
    let produced = 0;
    let bytes = 0;
    let release;
    const held = new Promise((r) => {
      release = r;
    });
    const slow = new Writable({
      highWaterMark: 1024,
      write(c, _e, cb) {
        bytes += c.length;
        got.update(c);
        if (bytes === c.length) held.then(() => cb());
        else setImmediate(cb);
      },
    });
    const source = new Readable({
      read() {
        if (produced === CHUNKS) return this.push(null);
        const c = chunkAt(produced++);
        sent.update(c);
        this.push(c);
      },
    });
    handler = (req, res) => {
      pipeline(req, slow, (...a) => {
        out('cb', `${args(a)} bytes=${bytes} same=${sha(got) === sha(sent)}`);
        end('cb');
        res.end('got');
      });
      setTimeout(() => {
        out('held', `sink holds <=256 KiB: ${slow.writableLength <= 262144}`);
        out('produced', `>=1: ${produced >= 1}, <${CHUNKS}: ${produced < CHUNKS}`);
        out('produced', `count ${produced}`);
        release();
      }, 300);
    };
    const creq = request({ method: 'POST' }, (res) => {
      const got = [];
      res.setEncoding('utf8');
      res
        .on('data', (d) => got.push(d))
        .on('end', () => {
          out('client', `${res.statusCode} ${got.join('')}`);
          end('client');
        });
    });
    creq.on('error', (e) => out('client', `error ${e2s(e)}`));
    source.pipe(creq);
  },
  20000,
);
row(
  'ClientRequest: chain, pipeline(Readable.from, req), finished(req)',
  ['chain', 'req', 'server body', 'client'],
  ['req close', 'client'],
  (out, end) => {
    handler = (req, res) => {
      const got = [];
      req.setEncoding('utf8');
      req
        .on('data', (d) => got.push(d))
        .on('end', () => {
          out('server body', `${text(got)} ${kinds(got)}`);
          res.end('echo');
        });
    };
    const creq = request({ method: 'POST' }, (res) => {
      const got = [];
      res.setEncoding('utf8');
      res
        .on('data', (d) => got.push(d))
        .on('end', () => {
          out('client', `${res.statusCode} ${got.join('')}`);
          end('client');
        });
    });
    out('chain', chain(creq));
    events(creq, out, 'req', ['finish', 'close']);
    try {
      finished(creq, (...a) => out('req', `finished cb ${args(a)}`));
    } catch (e) {
      out('req', `finished threw ${e2s(e)}`);
    }
    creq.on('close', () => end('req close'));
    pipeline(Readable.from(['p', 'q']), creq, (...a) => out('req', `pipeline cb ${args(a)}`));
  },
);
row('ClientRequest.destroy(err) before end()', ['req'], ['req close'], (out, end) => {
  handler = (_req, res) => res.end('never read');
  const creq = request({ method: 'POST' });
  creq.on('error', (e) => out('req', `error ${e2s(e)}`));
  creq.on('close', () => {
    out('req', 'close');
    end('req close');
  });
  creq.write('a');
  creq.destroy(new Error('cboom'));
  out('req', `destroyed=${creq.destroyed}`);
});
row(
  'client res: chain, finished, pipeline(res, sink)',
  ['chain', 'res', 'body'],
  ['res close', 'pipeline cb'],
  (out, end) => {
    handler = (_req, res) => res.end('body!');
    request({}, (res) => {
      out('chain', chain(res));
      events(res, out, 'res', ['end', 'close']);
      finished(res, (...a) => out('res', `finished cb ${args(a)}`));
      const got = [];
      res.on('close', () => end('res close'));
      pipeline(res, sink(got), (...a) => {
        out('res', `pipeline cb ${args(a)}`);
        out('body', `${text(got)} ${kinds(got)}`);
        end('pipeline cb');
      });
    }).end();
  },
);
row('client res.socket: chain, finished', ['chain', 'socket'], ['finished cb'], (out, end) => {
  handler = (_req, res) => res.end('s');
  request({}, (res) => {
    const s = res.socket;
    out('chain', s ? chain(s) : String(s));
    if (s) {
      events(s, out, 'socket', ['end', 'close']);
      try {
        finished(s, (...a) => {
          out('socket', `finished cb ${args(a)}`);
          end('finished cb');
        });
      } catch (e) {
        out('socket', `finished threw ${e2s(e)}`);
        end();
      }
    } else end();
    res.resume();
  }).end();
});
row('Readable.from(client res)', ['values'], ['end'], (out, end) => {
  handler = (_req, res) => {
    res.write('v1');
    res.end('v2');
  };
  request({}, (res) => {
    const vals = [];
    Readable.from(res)
      .on('data', (d) => vals.push(d))
      .on('end', () => {
        out('values', `${text(vals)} ${kinds(vals)}`);
        end('end');
      });
  }).end();
});
row(
  'client res.destroy() mid-body',
  ['client res', 'server res'],
  ['client close', 'server close'],
  (out, end) => {
    handler = (_req, res) => {
      res.write('first');
      res.on('close', () => {
        out('server res', `close writableFinished=${res.writableFinished}`);
        end('server close');
      });
    };
    request({}, (res) => {
      res.once('data', (d) => {
        out('client res', `data ${d}`);
        res.on('close', () => {
          out('client res', `close destroyed=${res.destroyed}`);
          end('client close');
        });
        res.destroy();
      });
    }).end();
  },
);
// Route B read every chunk here (2001 of 2001; `route-b-s5-consumers.txt`): the source must pause on a
// full response and resume on 'drain' once the client reads. Node fills the socket buffers first, so how
// many chunks it reads is the machine's; `count` is masked on Node's side and exact on rifty's.
row(
  'Readable.pipe(res) of an unread response, then read',
  ['paused', 'reads', 'read'],
  ['client end'],
  (out, end) => {
    let reads = 0;
    const sent = crypto.createHash('sha256');
    handler = (_req, res) => {
      new Readable({
        read() {
          reads++;
          if (reads > CHUNKS) return this.push(null);
          const c = chunkAt(reads - 1);
          sent.update(c);
          this.push(c);
        },
      }).pipe(res);
    };
    request({}, (res) => {
      res.pause();
      setTimeout(() => {
        out('paused', `1<=reads<=700 ${reads >= 1 && reads <= 700}`);
        out('reads', `count ${reads}`);
        let bytes = 0;
        const got = crypto.createHash('sha256');
        res
          .on('data', (d) => {
            bytes += d.length;
            got.update(d);
          })
          .on('end', () => {
            out('read', `bytes=${bytes} of ${CHUNKS * CHUNK} same=${sha(got) === sha(sent)}`);
            end('client end');
          });
        res.resume();
      }, 300);
    }).end();
  },
  20000,
);
// Old-style and helper consumers of a readable rifty object.
row('new Readable().wrap(client res)', ['values'], ['end'], (out, end) => {
  handler = (_req, res) => {
    res.write('w1');
    res.end('w2');
  };
  request({}, (res) => {
    const vals = [];
    try {
      new Readable()
        .wrap(res)
        .on('data', (d) => vals.push(d))
        .on('end', () => {
          out('values', `${text(vals)} ${kinds(vals)}`);
          end('end');
        });
    } catch (e) {
      out('values', `threw ${e2s(e)}`);
      end();
    }
  }).end();
});
row(
  'stream/consumers text(req), for await over client res',
  ['text', 'for await'],
  ['text settled', 'loop done'],
  (out, end) => {
    handler = (req, res) => {
      require('node:stream/consumers')
        .text(req)
        .then(
          (t) => {
            out('text', JSON.stringify(t));
            res.write('f1');
            res.end('f2');
            end('text settled');
          },
          (e) => {
            out('text', `rejected ${e2s(e)}`);
            res.end();
            end('text settled');
          },
        );
    };
    const creq = request({ method: 'POST' }, async (res) => {
      const vals = [];
      try {
        for await (const c of res) vals.push(c);
        out('for await', `${text(vals)} ${kinds(vals)}`);
      } catch (e) {
        out('for await', `threw ${e2s(e)}`);
      }
      end('loop done');
    });
    creq.end('consumed');
  },
);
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
