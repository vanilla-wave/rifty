// Consumer C5 (unit 8b contract): a Worker's stdout/stderr (`Readable`s piped into the owner's
// `process.stdout`, or captured) under Node's stream functions.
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
      into.push(String(c));
      cb();
    },
  });
const worker = (file, opts) => new Worker(path.resolve(file), opts);
row(
  'default: worker stdout piped into process.stdout',
  ['worker'],
  (out, end) => {
    const w = worker('w-out.cjs');
    w.on('exit', (c) => {
      out('worker', `exit ${c}`);
      end();
    });
  },
  10000,
);
row(
  'stdout: true: pipeline(worker.stdout, sink), finished(worker.stderr)',
  ['stdout', 'stderr', 'worker'],
  (out, end) => {
    const w = worker('w-out.cjs', { stdout: true, stderr: true });
    const got = [];
    let n = 0;
    const all = () => {
      if (++n === 3) end();
    };
    pipeline(w.stdout, sink(got), (...a) => {
      out('stdout', `pipeline cb ${args(a)} body=${JSON.stringify(got.join(''))}`);
      all();
    });
    const errs = [];
    w.stderr.on('data', (d) => errs.push(String(d)));
    finished(w.stderr, (...a) => {
      out('stderr', `finished ${args(a)} body=${JSON.stringify(errs.join(''))}`);
      all();
    });
    w.on('exit', (c) => {
      out('worker', `exit ${c}`);
      all();
    });
  },
  10000,
);
row(
  'worker.stdout.destroy() mid-run',
  ['stdout', 'worker'],
  (out, end) => {
    const w = worker('w-slow.cjs', { stdout: true });
    w.stdout.once('data', (d) => {
      out('stdout', `data ${JSON.stringify(String(d))}`);
      w.stdout.destroy();
      out('stdout', `destroyed=${w.stdout.destroyed}`);
    });
    w.stdout.on('close', () => {
      out('stdout', 'close');
      w.terminate();
    });
    w.on('exit', (c) => {
      out('worker', `exit ${c}`);
      setTimeout(end, 20);
    });
  },
  10000,
);
row(
  'a worker that throws',
  ['stdout', 'worker'],
  (out, end) => {
    const w = worker('w-throw.cjs', { stdout: true });
    const got = [];
    w.stdout
      .on('data', (d) => got.push(String(d)))
      .on('end', () => out('stdout', `end body=${JSON.stringify(got.join(''))}`));
    w.on('error', (e) => out('worker', `error ${e2s(e)}`));
    w.on('exit', (c) => {
      out('worker', `exit ${c}`);
      setTimeout(end, 20);
    });
  },
  10000,
);
runRows();
