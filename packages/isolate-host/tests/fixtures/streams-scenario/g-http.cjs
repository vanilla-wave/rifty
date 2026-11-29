// Consumers C8–C11, C23 (unit 8b contract): rifty's http objects under Node's stream functions —
// server `req` (IncomingMessage), `req.socket` (PortRegistrySocket), `res` (ServerResponse), the
// `ClientRequest`, client `res` (IncomingMessageFromFetch) and its socket — with a server and a
// client in this program. `agent: false`: each request has its own connection, closed after it.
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

// Per server object: its chain, finished(o) beside o's own events, and an abort through addAbortSignal.
const SERVER = [
  ['req', (req) => req],
  ['req.socket', (req) => req.socket],
  ['res', (_req, res) => res],
];
for (const [what, pick] of SERVER) {
  row(`server ${what}: chain, finished`, ['chain', 'events', 'client'], (out, end) => {
    const done = settle(2, end);
    handler = (req, res) => {
      const o = pick(req, res);
      out('chain', chain(o));
      events(o, out, 'events');
      try {
        finished(o, (...a) => {
          out('events', `finished cb ${args(a)}`);
          done();
        });
      } catch (e) {
        out('events', `finished threw ${e.code || e.name}`);
        done();
      }
      res.end('ok');
    };
    fetchText({}).then((r) => {
      out('client', r);
      done();
    });
  });
}
row('Readable.from(req)', ['values', 'client'], (out, end) => {
  const done = settle(2, end);
  handler = (req, res) => {
    const vals = [];
    try {
      Readable.from(req)
        .on('data', (d) => vals.push(String(d)))
        .on('end', () => {
          out('values', JSON.stringify(vals.join('')));
          res.end('read');
          done();
        })
        .on('error', (e) => {
          out('values', `error ${e.code || e.name}`);
          res.end('error');
          done();
        });
    } catch (e) {
      out('values', `threw ${e.code || e.name}`);
      res.end('threw');
      done();
    }
  };
  fetchText({ method: 'POST' }, 'posted').then((r) => {
    out('client', r);
    done();
  });
});
row('compose(res)', ['compose', 'client'], (out, end) => {
  const done = settle(2, end);
  handler = (_req, res) => {
    let d;
    try {
      d = compose(res);
    } catch (e) {
      out('compose', `threw ${e.code || e.name}`);
      res.end('direct');
      return done();
    }
    d.on('error', (e) => out('compose', `error ${e.code || e.name}`));
    d.on('finish', () => out('compose', 'finish')).on('close', () => {
      out('compose', 'close');
      done();
    });
    d.end('via compose');
  };
  fetchText({}).then((r) => {
    out('client', r);
    done();
  });
});
row('Readable.from(res) on the server', ['from', 'client'], (out, end) => {
  const done = settle(2, end);
  handler = (_req, res) => {
    try {
      Readable.from(res).on('error', () => {});
      out('from', 'ok');
    } catch (e) {
      out('from', `threw ${e.code || e.name}`);
    }
    res.end('ok');
    done();
  };
  fetchText({}).then((r) => {
    out('client', r);
    done();
  });
});
// Route B ordered this callback after the client's end once (`route-b-s5-consumers.txt`).
row('pipeline(Readable.from, res)', ['cb', 'client', 'order'], (out, end) => {
  const done = settle(2, end);
  const order = [];
  handler = (_req, res) =>
    pipeline(Readable.from(['a', 'b', 'c']), res, (...a) => {
      out('cb', args(a));
      order.push('cb');
      done();
    });
  fetchText({}).then((r) => {
    out('client', r);
    order.push('client end');
    out('order', order.join(' < '));
    done();
  });
});
row('Readable.pipe(res)', ['res', 'client'], (out, end) => {
  const done = settle(2, end);
  handler = (_req, res) => {
    events(res, out, 'res', ['finish', 'close']);
    res.on('close', done);
    Readable.from(['x', 'y']).pipe(res);
  };
  fetchText({}).then((r) => {
    out('client', r);
    done();
  });
});
row('pipeline(req, sink) of a small POST body', ['cb', 'client'], (out, end) => {
  handler = (req, res) => {
    const got = [];
    pipeline(req, sink(got), (...a) => {
      out('cb', `${args(a)} body=${got.join('')}`);
      res.end('got');
    });
  };
  fetchText({ method: 'POST' }, 'hello').then((r) => {
    out('client', r);
    end();
  });
});
row(
  'pipeline(req, slow sink) of a 1 MiB POST body',
  ['cb', 'client'],
  (out, end) => {
    const body = Buffer.alloc(1 << 20);
    for (let i = 0; i < body.length; i++) body[i] = (i * 31) & 255;
    handler = (req, res) => {
      const h = crypto.createHash('sha256');
      let n = 0;
      const slow = new Writable({
        highWaterMark: 1024,
        write(c, _e, cb) {
          n += c.length;
          h.update(c);
          setImmediate(cb);
        },
      });
      pipeline(req, slow, (...a) => {
        out(
          'cb',
          `${args(a)} bytes=${n} same=${h.digest('hex') === crypto.createHash('sha256').update(body).digest('hex')}`,
        );
        res.end('got');
      });
    };
    fetchText({ method: 'POST' }, body).then((r) => {
      out('client', r);
      end();
    });
  },
  10000,
);
row(
  'ClientRequest: chain, pipeline(Readable.from, req), finished(req)',
  ['chain', 'req', 'server body', 'client'],
  (out, end) => {
    const done = settle(2, end);
    handler = (req, res) => {
      let b = '';
      req.setEncoding('utf8');
      req
        .on('data', (d) => {
          b += d;
        })
        .on('end', () => {
          out('server body', b);
          res.end('echo');
        });
    };
    const creq = request({ method: 'POST' }, (res) => {
      let b = '';
      res.setEncoding('utf8');
      res
        .on('data', (d) => {
          b += d;
        })
        .on('end', () => {
          out('client', `${res.statusCode} ${b}`);
          done();
        });
    });
    out('chain', chain(creq));
    events(creq, out, 'req', ['finish', 'close']);
    try {
      finished(creq, (...a) => out('req', `finished cb ${args(a)}`));
    } catch (e) {
      out('req', `finished threw ${e.code || e.name}`);
    }
    creq.on('close', done);
    pipeline(Readable.from(['p', 'q']), creq, (...a) => out('req', `pipeline cb ${args(a)}`));
  },
);
row('ClientRequest.destroy(err) before end()', ['req'], (out, end) => {
  handler = (_req, res) => res.end('never read');
  const creq = request({ method: 'POST' });
  creq.on('error', (e) => out('req', `error ${e2s(e)}`));
  creq.on('close', () => {
    out('req', 'close');
    end();
  });
  creq.write('a');
  creq.destroy(new Error('cboom'));
  out('req', `destroyed=${creq.destroyed}`);
});
row('client res: chain, finished, pipeline(res, sink)', ['chain', 'res', 'body'], (out, end) => {
  handler = (_req, res) => res.end('body!');
  request({}, (res) => {
    out('chain', chain(res));
    events(res, out, 'res', ['end', 'close']);
    finished(res, (...a) => out('res', `finished cb ${args(a)}`));
    const got = [];
    const done = settle(2, end);
    res.on('close', done);
    pipeline(res, sink(got), (...a) => {
      out('res', `pipeline cb ${args(a)}`);
      out('body', got.join(''));
      done();
    });
  }).end();
});
row('client res.socket: chain, finished', ['chain', 'socket'], (out, end) => {
  handler = (_req, res) => res.end('s');
  request({}, (res) => {
    const s = res.socket;
    out('chain', s ? chain(s) : String(s));
    if (s) {
      events(s, out, 'socket', ['end', 'close']);
      try {
        finished(s, (...a) => {
          out('socket', `finished cb ${args(a)}`);
          end();
        });
      } catch (e) {
        out('socket', `finished threw ${e.code || e.name}`);
        end();
      }
    } else end();
    res.resume();
  }).end();
});
row('Readable.from(client res)', ['values'], (out, end) => {
  handler = (_req, res) => {
    res.write('v1');
    res.end('v2');
  };
  request({}, (res) => {
    const vals = [];
    Readable.from(res)
      .on('data', (d) => vals.push(String(d)))
      .on('end', () => {
        out('values', JSON.stringify(vals.join('')));
        end();
      });
  }).end();
});
row('client res.destroy() mid-body', ['client res', 'server res'], (out, end) => {
  const done = settle(2, end);
  handler = (_req, res) => {
    res.write('first');
    res.on('close', () => {
      out('server res', `close writableFinished=${res.writableFinished}`);
      done();
    });
  };
  request({}, (res) => {
    res.once('data', (d) => {
      out('client res', `data ${d}`);
      res.on('close', () => {
        out('client res', `close destroyed=${res.destroyed}`);
        done();
      });
      res.destroy();
    });
  }).end();
});
// Route B read every chunk here (2001 of 2001; `route-b-s5-consumers.txt`): the source must pause on a
// full response and resume on 'drain' once the client reads. Node fills the socket buffers first: 348
// of 1000 reads on this Linux runner (29/30; the s5 setup's 56–96 differs), the bound twice that.
row(
  'Readable.pipe(res) of an unread response, then read',
  ['paused', 'read'],
  (out, end) => {
    let reads = 0;
    const N = 1000;
    const chunk = Buffer.alloc(16384, 97);
    handler = (_req, res) => {
      new Readable({
        read() {
          reads++;
          this.push(reads > N ? null : chunk);
        },
      }).pipe(res);
    };
    request({}, (res) => {
      res.pause();
      setTimeout(() => {
        out('paused', `1<=reads<=700 ${reads >= 1 && reads <= 700}`);
        let bytes = 0;
        res
          .on('data', (d) => {
            bytes += d.length;
          })
          .on('end', () => {
            out('read', `bytes=${bytes} of ${N * chunk.length}`);
            end();
          });
        res.resume();
      }, 300);
    }).end();
  },
  20000,
);
// Old-style and helper consumers of a readable rifty object.
row('new Readable().wrap(client res)', ['values'], (out, end) => {
  handler = (_req, res) => {
    res.write('w1');
    res.end('w2');
  };
  request({}, (res) => {
    const vals = [];
    try {
      new Readable()
        .wrap(res)
        .on('data', (d) => vals.push(String(d)))
        .on('end', () => {
          out('values', JSON.stringify(vals.join('')));
          end();
        });
    } catch (e) {
      out('values', `threw ${e2s(e)}`);
      end();
    }
  }).end();
});
row('stream/consumers text(req), for await over client res', ['text', 'for await'], (out, end) => {
  const done = settle(2, end);
  handler = (req, res) => {
    require('node:stream/consumers')
      .text(req)
      .then(
        (t) => {
          out('text', JSON.stringify(t));
          res.write('f1');
          res.end('f2');
          done();
        },
        (e) => {
          out('text', `rejected ${e2s(e)}`);
          res.end();
          done();
        },
      );
  };
  const creq = request({ method: 'POST' }, async (res) => {
    const vals = [];
    try {
      for await (const c of res) vals.push(String(c));
      out('for await', JSON.stringify(vals.join('')));
    } catch (e) {
      out('for await', `threw ${e2s(e)}`);
    }
    done();
  });
  creq.end('consumed');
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
