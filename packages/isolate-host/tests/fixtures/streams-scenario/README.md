# node-streams scenario programs

The node-streams goal's scenario programs, run by the carrier (`../../streams-scenario.ts`, cases in
`../../streams-scenario.test.ts`, `tests/browser-unit/streams-scenario.spec.ts`,
`tests/no-coi/streams-scenario.spec.ts`) against live Node v24.16.0. This directory is their one
source: the goal's probe (`docs/backlog/epics/node-streams-as-in-node/reference/run.mjs`) reads them
here, and an edit here runs the carrier in CI.

- `c-*`: the goal's User scenario, with exceljs 4.4.0's closure as `node_modules`. Every host.
- `m1`–`m10`, `w1`, `b1`: the matrices (`<row> => <value>` lines), browser hosts.
- `m5-writestream.cjs` takes `--skip=<encodeURIComponent(row name)>`: that row prints `skipped` and runs
  nothing, on the Node side and the guest side alike (the carrier's declared row skips).

Each program writes its inputs and outputs in its own directory; the carrier compares every file
left there (`streams-scenario.ts` header). Programs print no `process` state.

- `g-*`: unit 8b's consumer programs (`../../stream-consumers.ts`), every host. Each carries this
  `row()` text verbatim (checked by `tools/node-parity-runner/cases/stream/consumer-guards.test.ts`):

```js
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
```
