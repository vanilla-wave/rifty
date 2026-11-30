// Consumer C5 (unit 8b inventory): a Worker's stdout/stderr (`Readable`s piped into the owner's
// `process.stdout`, or captured) under Node's stream functions.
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
const fs = require('node:fs');
const path = require('node:path');
const { Worker } = require('node:worker_threads');
const { Writable, pipeline, finished } = require('node:stream');
fs.writeFileSync(
  'w-out.cjs',
  "process.stdout.write('wout\\n');\nprocess.stderr.write('werr\\n');\n",
);
fs.writeFileSync(
  'w-slow.cjs',
  "process.stdout.write('first\\n');\nsetTimeout(() => process.stdout.write('second\\n'), 100);\n",
);
fs.writeFileSync('w-throw.cjs', "process.stdout.write('before\\n');\nthrow new Error('wboom');\n");
const sink = (into) =>
  new Writable({
    write(c, _e, cb) {
      into.push(c);
      cb();
    },
  });
const kinds = (cs) => `chunks ${[...new Set(cs.map(kindOf))].join('|') || 'none'}`;
const worker = (file, opts) => new Worker(path.resolve(file), opts);
row(
  'default: worker stdout piped into process.stdout',
  ['worker'],
  ['worker exit'],
  (out, end) => {
    const w = worker('w-out.cjs');
    w.on('exit', (c) => {
      out('worker', `exit ${c}`);
      end('worker exit');
    });
  },
  10000,
);
row(
  'stdout: true: pipeline(worker.stdout, sink), finished(worker.stderr)',
  ['stdout', 'stderr', 'worker'],
  ['pipeline cb', 'finished cb', 'worker exit'],
  (out, end) => {
    const w = worker('w-out.cjs', { stdout: true, stderr: true });
    const got = [];
    pipeline(w.stdout, sink(got), (...a) => {
      out(
        'stdout',
        `pipeline cb ${args(a)} body=${JSON.stringify(got.map(String).join(''))} ${kinds(got)}`,
      );
      end('pipeline cb');
    });
    const errs = [];
    w.stderr.on('data', (d) => errs.push(d));
    finished(w.stderr, (...a) => {
      out(
        'stderr',
        `finished ${args(a)} body=${JSON.stringify(errs.map(String).join(''))} ${kinds(errs)}`,
      );
      end('finished cb');
    });
    w.on('exit', (c) => {
      out('worker', `exit ${c}`);
      end('worker exit');
    });
  },
  10000,
);
row(
  'worker.stdout.destroy() mid-run',
  ['stdout', 'worker'],
  ['worker exit'],
  (out, end) => {
    const w = worker('w-slow.cjs', { stdout: true });
    w.stdout.once('data', (d) => {
      out('stdout', `data ${kindOf(d)} ${JSON.stringify(String(d))}`);
      w.stdout.destroy();
      out('stdout', `destroyed=${w.stdout.destroyed}`);
    });
    w.stdout.on('close', () => {
      out('stdout', 'close');
      w.terminate();
    });
    w.on('exit', (c) => {
      out('worker', `exit ${c}`);
      setTimeout(() => end('worker exit'), 20);
    });
  },
  10000,
);
row(
  'a worker that throws',
  ['stdout', 'worker'],
  ['worker exit'],
  (out, end) => {
    const w = worker('w-throw.cjs', { stdout: true });
    const got = [];
    w.stdout
      .on('data', (d) => got.push(d))
      .on('end', () =>
        out('stdout', `end body=${JSON.stringify(got.map(String).join(''))} ${kinds(got)}`),
      );
    w.on('error', (e) => out('worker', `error ${e2s(e)}`));
    w.on('exit', (c) => {
      out('worker', `exit ${c}`);
      setTimeout(() => end('worker exit'), 20);
    });
  },
  10000,
);
runRows();
