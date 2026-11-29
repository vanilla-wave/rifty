# Abort listeners on browser hosts — variants in Chromium (2026-11-29)

Probe for `runtime-js/stream-core-abort-listeners-host-event-target` (AL). Throwaway: nothing here is
product code; `packages/` is untouched. Oracle: live Node v24.16.0 (linux x64).

## What runs

Each program (`programs/*.cjs`, a function of the harness object `al`) runs in one guest realm of real
Chromium — a page, or a dedicated module worker it starts — set up as the browser hosts set up theirs
(runtime-js `worker-entry.ts`: memory VFS, rifty `process`, timers, web globals, clone admission,
`Buffer`), through rifty's module loader. `stream`/`stream/promises` are PR #471's generated core over
its bindings (`origin/t3/stream-core-node-sources-unwired` `7c774e383`), wired as PR #471's own
differential wires it (`createModuleLoaderWithBuiltinOverrides`, `rifty-core.mts`); `today` = rifty's
hand-written streams; runtime = main `eedba8c99` (the tree the recipe below makes).

Variants (`realm.ts` installs each before the runtime loads; `prepare.mjs` makes their files):

| | what | files |
|---|---|---|
| today | main's streams | — |
| A | PR #471 bindings as they are: fresh symbols, the host `EventTarget` ignores them | `bindings-A.ts` |
| B | Node's `abort_listener` attaches to `AbortSignal.any([signal])` of a host signal (reference B) | `bindings-B.ts`, `node-streams-B.js` |
| C | `c-patch.ts` `full`: `addEventListener`, `removeEventListener`, `Event.prototype.stopImmediatePropagation` patched; every listener a wrapper | `bindings-sym.ts` |
| Cl | `c-patch.ts` `lite`: only symbol-carrying listeners wrapped; the rescue runs inside `stopImmediatePropagation` | `bindings-sym.ts` |
| Cs | `c-patch.ts` `lite`, scope `AbortSignal`: the listener methods patched on `AbortSignal.prototype` only | `bindings-sym.ts` |
| D | PR #472's Node `EventTarget`/`Event`/`CustomEvent`/`AbortController`/`AbortSignal` (main's `packages/isolate-guest/src/guest/node-event-target/`, node-blob's `internal/webidl`) installed as the realm's globals; host `DOMException`, `TextEncoder`/`TextDecoder`, `queueMicrotask`, `performance.now` (`d/browser-shim.ts`) | `d/` |
| Df | D plus `d/fetch-bridge.ts`: the native `fetch` rifty's guest `fetch` captures turns a Node signal into a host one | `d/` |

C, Cl, D also bind the variant's resist symbol into io (`bindNodeEventTargetSymbols`), as the isolate
does, so rifty's `events.addAbortListener`/`once` resist too (`events.cjs`).

Programs: `m9` and `m10` (the streams-scenario fixtures' rows, `m10` with its mirror row and after-GC
lines), `et` (EventTarget semantics with the core's options), `life` (lifetime: 100 of each kind of object dropped, survivors after GC, per kind), `obs` (what a guest sees of C/D; page
DOM listeners), `bound` (host objects meeting the realm's classes), `events` (rifty's own abort
listeners), `bench` (ns per operation).

Listener counts: DevTools' `getEventListeners` over CDP (`Runtime.evaluate` with the command-line
API, in the page or, via `Target.sendMessageToTarget`, in the worker); under D, Node's `kEvents` walk
(Node's `getEventListeners` logic). Heap: CDP `Runtime.getHeapUsage` after three `gc()` 30 ms apart
(`--js-flags=--expose-gc`). Node: `getEventListeners`, `process.memoryUsage().heapUsed`, same GCs.

Harness pages: `coi` = `unit-harness.html` on the playground dev server (Workbench's COI headers),
`nocoi` = `no-coi-harness.html` on `vite.no-coi.config.ts` (the SDK's). These are the realms' header
contexts; the Workbench owner and the SDK sandbox themselves were not booted for the variants (their
`today` pins in `tests/browser-unit/streams-scenario.spec.ts` / `tests/no-coi/streams-scenario.spec.ts`
equal this probe's `today` on m9's first five rows and, by error class, `m10` row 1 — the vehicle
check; the item says which rows have no host pin).

## Rerun

```sh
export PATH=/home/user/.local/node/node-v24.16.0-linux-x64/bin:$PATH      # Node 24 (system node is 18)
git fetch origin main t3/stream-core-node-sources-unwired
# The commits the committed results were made from (moving branches are refused by prepare.mjs):
git worktree add --detach /tmp/al-wt eedba8c99 && (cd /tmp/al-wt && pnpm install --frozen-lockfile)   # main
node prepare.mjs /tmp/al-wt 7c774e383            # PR #471's core + variants + al-probe/ into the tree
# Chromium 108 (the floor; tools/floor-lane/run.mjs's install):
npm install --prefix /tmp/c108 --ignore-scripts playwright@1.28.1
PLAYWRIGHT_BROWSERS_PATH=/tmp/c108/browsers npx --package=node@18.20.8 -- node /tmp/c108/node_modules/playwright/cli.js install chromium
sh run-all.sh /tmp/al-wt /tmp/c108/browsers/chromium-1033/chrome-linux/chrome /tmp/al-runs.jsonl   # OUT must not exist
cp /tmp/al-runs.jsonl results/runs.jsonl; cp /tmp/al-runs.jsonl.noshim results/runs.jsonl.noshim
node report.mjs results/runs.jsonl > results/table.txt   # refuses a file holding a cell twice
node size.mjs /tmp/al-wt > results/size.txt
```

`node life-mutants.mjs /tmp/al-wt [--exe CHROME108]` reruns the lifetime rows per mutant (C, worker).
`run.mjs` alone: `--host coi|nocoi --exe <chrome> --variants … --realms … --only m9,m10 --out FILE`
(appends; `--out` required, never the committed file). It starts its own dev server and refuses a
port that already answers (another tree's server on a shared machine: `run-all.sh` uses 5531–5571). Current
Chromium = the workspace Playwright's (148.0.7778.96); 108 = Playwright 1.28.1's `chromium-1033`
(108.0.5359.29) driven by Playwright 1.60. On 108 `realm.ts` defines `Symbol.dispose`,
`Symbol.asyncDispose`, `Promise.withResolvers` first (`floorShim`), because PR #471's core cannot be
created there without them (`results/runs.jsonl.noshim`): a probe assumption, 8c's ES floor to decide.

## Results

- `results/runs.jsonl`: one record per (host page, Chromium, variant, realm) with setup facts
  (`installCallMs`: the variant's install call alone), every line, load average; plus the Node
  record. 65 records, made by the recipe above end to end on 2026-11-29 on the final prototype.
- `results/table.txt`: `report.mjs` — per row Node's line, then per column `=` or rifty's line.
- `results/size.txt`: `size.mjs` — bytes each variant adds (esbuild-minified, gzip -9).
- `results/bench-{1,2,3}.jsonl`: three repetitions of `node-column.mjs --only bench` and
  `run.mjs --host coi --only bench` (Chromium 148), under `flock -w 900 /tmp/rifty-heavy.lock`
  falling back to no lock (which one held was not recorded; load average in each record: 13.9–25.3).
- `results/runs.jsonl.noshim`: 108 without the floor shim.
- `results/life-mutants.txt`: `life-mutants.mjs` (does the lifetime probe see each structure of the C
  patch: one strong hold put back at a time, C, worker, Chromium 148 then 108 — the entry's `signal`
  is masked on 148, where the host itself keeps it, and caught on 108).

Limits: bench figures were taken with other work on the machine (load average in each record);
read them as ratios within one run. Heap deltas are one sample each. `today`'s m10 row 4 hangs 60 s
(the uncaught `cb is not a function`).
