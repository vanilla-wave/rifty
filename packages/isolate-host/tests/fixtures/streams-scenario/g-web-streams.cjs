// Consumer C25 (unit 8b contract): WHATWG streams (the host's: Chromium's on the browser hosts)
// under Node's stream functions and adapters.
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
const stream = require('node:stream');
const { Readable, Writable, pipeline, finished } = stream;
const settle = (n, end) => {
  let left = n;
  return () => {
    left -= 1;
    if (left === 0) end();
  };
};
const text = (chunks) => chunks.map((c) => Buffer.from(c).toString()).join('');
const webOf = (parts) =>
  new ReadableStream({
    start(c) {
      for (const p of parts) c.enqueue(new TextEncoder().encode(p));
      c.close();
    },
  });
row('Readable.fromWeb(new Response(...).body)', ['values'], (out, end) => {
  const got = [];
  Readable.fromWeb(new Response('response body').body)
    .on('data', (d) => got.push(d))
    .on('end', () => {
      out('values', JSON.stringify(text(got)));
      end();
    });
});
row('Readable.fromWeb(blob.stream())', ['values'], (out, end) => {
  const got = [];
  Readable.fromWeb(new Blob(['blob ', 'body']).stream())
    .on('data', (d) => got.push(d))
    .on('end', () => {
      out('values', JSON.stringify(text(got)));
      end();
    });
});
row('Readable.fromWeb: a reader error', ['events'], (out, end) => {
  const r = Readable.fromWeb(
    new ReadableStream({
      pull(c) {
        c.error(new Error('werr'));
      },
    }),
  );
  r.on('error', (e) => out('events', `error ${e2s(e)}`)).on('close', () => {
    out('events', 'close');
    end();
  });
  r.resume();
});
row('Readable.toWeb', ['values'], (out, end) => {
  const reader = Readable.toWeb(Readable.from([Buffer.from('to'), Buffer.from('web')])).getReader();
  const got = [];
  const pump = () =>
    reader.read().then(({ done, value }) => {
      if (done) {
        out('values', JSON.stringify(text(got)));
        return end();
      }
      got.push(value);
      pump();
    });
  pump();
});
row('Writable.fromWeb', ['events', 'sink'], (out, end) => {
  const got = [];
  const ws = new WritableStream({
    write(c) {
      got.push(c);
    },
    close() {
      out('sink', `close ${JSON.stringify(text(got))}`);
    },
  });
  const w = Writable.fromWeb(ws);
  w.on('finish', () => out('events', 'finish')).on('close', () => {
    out('events', 'close');
    end();
  });
  w.write('a');
  w.end('b');
});
row('pipeline(webReadable, sink)', ['cb'], (out, end) => {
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
        out('cb', `${args(a)} body=${JSON.stringify(text(got))}`);
        end();
      },
    );
  } catch (e) {
    out('cb', `threw ${e.code || e.name}`);
    end();
  }
});
row('finished(webReadable)', ['cb'], (out, end) => {
  const rs = webOf(['x']);
  try {
    finished(rs, (...a) => {
      out('cb', args(a));
      end();
    });
  } catch (e) {
    out('cb', `threw ${e.code || e.name}`);
    return end();
  }
  const reader = rs.getReader();
  const pump = () =>
    reader.read().then(({ done }) => {
      if (!done) pump();
    });
  pump();
});
runRows();
