// Consumer C25 (unit 8b inventory): WHATWG streams (the host's: Chromium's on the browser hosts)
// under Node's stream functions and adapters.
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
const stream = require('node:stream');
const { Readable, Writable, pipeline, finished } = stream;
const text = (chunks) =>
  `${JSON.stringify(chunks.map((c) => Buffer.from(c).toString()).join(''))} chunks ${[...new Set(chunks.map(kindOf))].join('|') || 'none'}`;
const webOf = (parts) =>
  new ReadableStream({
    start(c) {
      for (const p of parts) c.enqueue(new TextEncoder().encode(p));
      c.close();
    },
  });
row('Readable.fromWeb(new Response(...).body)', ['values'], ['end'], (out, end) => {
  const got = [];
  Readable.fromWeb(new Response('response body').body)
    .on('data', (d) => got.push(d))
    .on('end', () => {
      out('values', text(got));
      end('end');
    });
});
row('Readable.fromWeb(blob.stream())', ['values'], ['end'], (out, end) => {
  const got = [];
  Readable.fromWeb(new Blob(['blob ', 'body']).stream())
    .on('data', (d) => got.push(d))
    .on('end', () => {
      out('values', text(got));
      end('end');
    });
});
row('Readable.fromWeb: a reader error', ['events'], ['close'], (out, end) => {
  const r = Readable.fromWeb(
    new ReadableStream({
      pull(c) {
        c.error(new Error('werr'));
      },
    }),
  );
  r.on('error', (e) => out('events', `error ${e2s(e)}`)).on('close', () => {
    out('events', 'close');
    end('close');
  });
  r.resume();
});
row('Readable.toWeb', ['values'], ['read done'], (out, end) => {
  const reader = Readable.toWeb(Readable.from([Buffer.from('to'), Buffer.from('web')])).getReader();
  const got = [];
  const pump = () =>
    reader.read().then(({ done, value }) => {
      if (done) {
        out('values', text(got));
        return end('read done');
      }
      got.push(value);
      pump();
    });
  pump();
});
row('Writable.fromWeb', ['events', 'sink'], ['close'], (out, end) => {
  const got = [];
  const ws = new WritableStream({
    write(c) {
      got.push(c);
    },
    close() {
      out('sink', `close ${text(got)}`);
    },
  });
  const w = Writable.fromWeb(ws);
  w.on('finish', () => out('events', 'finish')).on('close', () => {
    out('events', 'close');
    end('close');
  });
  w.write('a');
  w.end('b');
});
row('pipeline(webReadable, sink)', ['cb'], ['pipeline cb'], (out, end) => {
  const got = [];
  try {
    pipeline(
      webOf(['p', 'q']),
      new Writable({
        write(c, _e, cb) {
          got.push(c);
          cb();
        },
      }),
      (...a) => {
        out('cb', `${args(a)} body=${text(got)}`);
        end('pipeline cb');
      },
    );
  } catch (e) {
    out('cb', `threw ${e2s(e)}`);
    end();
  }
});
row('finished(webReadable)', ['cb'], ['finished cb'], (out, end) => {
  const rs = webOf(['x']);
  try {
    finished(rs, (...a) => {
      out('cb', args(a));
      end('finished cb');
    });
  } catch (e) {
    out('cb', `threw ${e2s(e)}`);
    return end();
  }
  const reader = rs.getReader();
  const pump = () =>
    reader.read().then(({ done }) => {
      if (!done) pump();
    });
  pump();
});
// A Node Readable as a Fetch body: Fetch asks the stream core whether it was disturbed.
row(
  'a Readable as a Fetch body',
  ['Response', 'Request', 'disturbed'],
  ['Response settled', 'Request settled'],
  (out, end) => {
    const a = Readable.from(['a', 'b']);
    out('disturbed', `fresh ${stream.isDisturbed(a)}`);
    const settled = (sub, p) =>
      p
        .then(
          (t) => out(sub, `text ${JSON.stringify(t)}`),
          (e) => out(sub, `rejected ${e2s(e)}`),
        )
        .then(() => {
          if (sub === 'Response') out('disturbed', `read ${stream.isDisturbed(a)}`);
          end(`${sub} settled`);
        });
    const make = (sub, f) => {
      try {
        settled(sub, f());
      } catch (e) {
        out(sub, `threw ${e2s(e)}`);
        end(`${sub} settled`);
      }
    };
    make('Response', () => new Response(a).text());
    make('Request', () =>
      new Request('http://127.0.0.1/', {
        method: 'POST',
        body: Readable.from(['q']),
        duplex: 'half',
      }).text(),
    );
  },
);
// Last: today's `finished` rejects its own Promise beside the callback, an unhandled rejection that ends
// an in-process run.
row('finished(a Readable that errors)', ['cb', 'events'], ['finished cb'], (out, end) => {
  const r = new Readable({ read() {} });
  r.on('error', (e) => out('events', `error ${e2s(e)}`)).on('close', () => out('events', 'close'));
  finished(r, (...a) => {
    out('cb', args(a));
    setTimeout(() => end('finished cb'), 20);
  });
  r.destroy(new Error('ferr'));
});
runRows();
