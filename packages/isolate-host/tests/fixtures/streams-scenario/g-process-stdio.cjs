// Consumers C13, C14 (unit 8b contract): `process.stdout`/`stderr`/`stdin` under Node's stream
// functions. Rows report on stdout; the stream a row ends is stderr.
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
const readline = require('node:readline');
const { Readable, Writable, pipeline, finished, addAbortSignal, compose } = stream;
const SHAPE = [
  'Stream',
  'Readable',
  'Writable',
  'isReadable',
  'isWritable',
  'finished',
  'addAbortSignal',
  'Readable.from',
  'compose',
];
function shape(o) {
  const t = (f) => {
    try {
      const v = f();
      return v === undefined ? 'ok' : String(v);
    } catch (e) {
      return `threw ${e.code || e.name}`;
    }
  };
  const fns = {
    Stream: () => o instanceof stream.Stream,
    Readable: () => o instanceof Readable,
    Writable: () => o instanceof Writable,
    isReadable: () => stream.isReadable(o),
    isWritable: () => stream.isWritable(o),
    finished: () => {
      finished(o, () => {});
    },
    addAbortSignal: () => {
      addAbortSignal(new AbortController().signal, o);
    },
    'Readable.from': () => {
      Readable.from(o).on('error', () => {});
    },
    compose: () => {
      compose(o).on('error', () => {});
    },
  };
  return SHAPE.map((n) => `${n}:${t(fns[n])}`).join(' ');
}
for (const name of ['stdout', 'stderr']) {
  row(`process.${name} shape`, ['shape'], (out, end) => {
    out('shape', shape(process[name]));
    end();
  });
}
row('Readable.pipe(process.stdout)', ['source', 'stdout'], (out, end) => {
  const src = Readable.from(['piped\n']);
  src.on('end', () =>
    setImmediate(() => {
      out(
        'source',
        `end data/end listeners ${src.listenerCount('data')}/${src.listenerCount('end')}`,
      );
      out('stdout', `writableEnded=${process.stdout.writableEnded}`);
      end();
    }),
  );
  src.pipe(process.stdout);
});
row('readline over a Readable', ['lines'], (out, end) => {
  const rl = readline.createInterface({ input: Readable.from(['a\nb', '\nc\n']) });
  rl.on('line', (l) => out('lines', l)).on('close', () => {
    out('lines', 'close');
    end();
  });
});
row('process.stdin shape', ['shape'], (out, end) => {
  out('shape', shape(process.stdin));
  end();
});
// 10 s: Node's /dev/null stdin (`ignore`) misses a 3 s bound under load (5/300 sequential).
row(
  'finished(process.stdin)',
  ['cb'],
  (out, end) => {
    finished(process.stdin, (...a) => {
      out('cb', args(a));
      end();
    });
    process.stdin.resume();
    // A stdin that never ends must not keep the program alive past its row.
    return () => process.stdin.pause();
  },
  10000,
);
runRows();
