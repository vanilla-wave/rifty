# ADR 0594: An import job holds the event loop only through its host work; a drained loop ends an unsettled ES module entry as Node

Status: Accepted
Date: 2026-12

> TL;DR: an import job refs the loop only around its async load step (the transform); the
> evaluation itself holds nothing, so a drained loop with the entry still evaluating ends the
> program as Node: `Warning: Detected unsettled top-level await …` and status 13 — on hosts that
> can make sure the ended run's code never runs again (not the no-COI shared realm: §6–7).

## Context

`node <file>` v24.16.0: when the loop drains and the entry's evaluation is still pending, Node
prints V8's stalled-TLA report (`GetStalledTopLevelAwaitMessages`: static graph pre-order, a module
suspended in its own body) and ends with 13; a non-zero `process.exitCode` set first wins, without
the warning; `'exit'` listeners see 13 and may change it. A CommonJS entry's never-settling
`import()` just ends 0.

Rifty refed the loop for the whole `import()`/`nodeMainImports` job (ADR-0152 §1). A job suspended
forever held the realm until the host cap (isolate `timeout`, Workbench hang); a job awaiting only
unref'd work (`setTimeout().unref()`, `AbortSignal.timeout`, `timers/promises` `ref:false`) ran it
to completion: exit 0 with effects Node never produces.

## Decision

1. **Hold = host work only.** `cachedTransform` refs around `transformSource` (esbuild's strip:
   the one load step that leaves the microtask queue). `loader.import`, `nodeMainImports`, ESM and
   CJS `dynamicImport` count as pending imports from their start until their promise settles
   (`internal/pending-imports.ts`); the count holds the loop only where §6 keeps `main`'s outcome.
2. **Where the evaluation stalls.** The ESM rewrite wraps each top-level `await` operand in a
   `__tla(site, value)` marker recording the job's last await site (a `for await`: a `{__tla(site);`
   block around the statement and its labels, and its body, never its iterable, whose text V8
   names in `… is not async iterable`); no insertion adds a line: no line moves, a token after one
   on its line moves right by its length — the await's line, its operand's end line, a `for await`'s
   closing line (declared, `esm-tla-marker-columns`). A shared
   realm (§7) marks no site. `esm-unsettled-report.ts`
   rebuilds V8's walk over the job registry and Node's `FormatErrorMessage` text (line by V8 line
   terminators, UTF-8 caret rules) from the pre-rewrite source.
3. **One pending entry per realm.** `entry-unsettled-await.ts` keeps the entry's report in a
   `Symbol.for` realm slot (several bundles share a realm), cleared when the entry settles and
   forgotten at `runNodeEntry`'s start. `NodeProcessExit.beginNatural` takes it after submitted
   I/O and before `'exit'`: exit code unset or 0 → stderr warning, `exitCode = 13`.
4. **Hosts drain from launch.** A file/bin entry's drain runs alongside its evaluation
   (`drainProgramEntry`; the cap counts from the entry's end): isolate `runToExit`, kernel Worker
   (`runEntryToDrain`, serve lifecycle `drainFromLaunch`), no-COI child, parity runner. The no-COI
   toolchain realm (project command, toolchain bin) keeps `main`'s sequential drain, the entry's
   evaluation first (§7): a drain that ends the run (an `exit()`) while the evaluation is
   suspended would let it resume in a later run (review round 3). `-e` keeps its sequential
   drain: its ESM form (top-level await) is a
   loud gap of its own (`node-cli-esm-eval-context`); its CommonJS `import()` holds nothing now.
5. **Host work found unheld once the job's hold went** (sweep below) now holds as Node's pool
   request does: zlib one-shot calls until their callback, a `Gzip` stream's final block,
   `fs.createReadStream` over an async VFS (no-COI owner realm on OPFS) from open to end.
6. **Rule: a host reports a run ended only if it can make sure that run's code never runs again.**
   Where it cannot, or cannot tell the loop is drained, rifty keeps `main`'s outcome by running
   `main`'s hold — the same sites, the same lifetime, not a model of it: a pending import (an
   `import()`, the entry) holds the loop from its start until its promise settles
   (`internal/pending-imports.ts`: held iff `(shared || uncounted) && pending > 0`).

   | Host | Run ends with 13 | Why |
   |---|---|---|
   | isolate guest | yes | the isolate is disposed with the run |
   | COI Workbench (kernel Worker) | yes | the Worker is terminated with the process |
   | no-COI child (`no-coi-child-worker`) | yes | its own Worker, terminated with it |
   | parity runner | yes | one realm per run |
   | no-COI toolchain realm (project command, `runBin`) | no — `main`'s hold (§7) | shared realm outlives its runs |
   | any host, program that started a child process, a `Worker` or a `MessageChannel` | no — `main`'s hold | rifty cannot count Node's port listener ref (ADR-0447 gap) |

7. **Declared ceilings.**
   - No-COI shared realm (`markSharedRealm()` at owner init): `main`'s hold, `main`'s sequential
     drain, no site markers — `main`'s outcome for every program (no-COI pins equal `main`'s; new
     rows only). Ending a run as Node there let a suspended evaluation resume after the run (review
     rounds 1–3). Kill condition: a realm per run (`distribution/no-coi-node-process-realm`); owner
     `no-coi-suspended-evaluation-holds`, which also holds what D first enables (an `exit(n)` during
     a suspended evaluation ends with n and retires the realm).
   - Uncounted port refs: the ADR-0447 Proxy (and `worker_threads.Worker`) mark the realm; a child
     process too (rifty's spawn makes a channel through the guest constructor). Kill condition:
     Node's per-port listener ref counted and rifty's own channels unmarked; owner
     `message-port-listener-holds-esm-await`.

### Mechanism sweep (`fault-classes.md` §Class-kill)

No new coordination mechanism: the hold is ADR-0152's refcount, the natural ending is the existing
`beginNatural` chokepoint, the realm slot mirrors `nodeEvalLifecycle`. Inventory of host-async work
a guest can await (2026-12-09): fs callbacks/promises/watch/streams, timers, fetch, async wasm,
SubtleCrypto, WebSocket, BroadcastChannel, stdin/IPC ports, workers/children, http (remote and
in-realm) hold; crypto random/dns/readline-without-stdin are microtask-only. Unheld: zlib and the
async-VFS read stream (fixed here); `MessagePort` listeners (ADR-0447 "Listener referencing" gap;
review round 1 measured a same-realm port fed by a native timer and Worker ports with
`worker.unref()` ending 13 where Node and `main` printed: §6); global `CompressionStream` (browser
row `tla-compression-stream`, 32 MiB measured equal on both browser hosts). The pending-import
count of §6–7 is `main`'s per-import ref at its sites, kept as one ADR-0152 ref while it holds: no
new mechanism.

## Consequences

- Isolate, COI and the parity runner: an unsettled entry/dependency TLA, unref'd-only awaits and a
  CJS entry's stalled `import()` end as Node (isolate `esm-files` rows, parity runner, browser-unit
  node-file rows).
- no-COI toolchain realm: `main`'s outcome (§7) — a never-settling await does not end, one on
  unref'd work runs on and exits 0; Node ends 13 (no-COI node-file and shared-realm pinned rows).
- `'beforeExit'` is never emitted (owner `process-before-exit-event`): a TLA only a `beforeExit`
  listener settles ends 13, Node 0 — pinned row (no-COI toolchain realm: does not end, §7).
- A `for await` closed early whose `return()` never settles: Node's caret is at the `for` or at a
  `break`/`throw` directly in the body, rifty's at the loop target
  (`esm-unsettled-tla-for-await-close-position`).
- On the line of a top-level `await`, the line where its operand ends and the closing line of a
  `for await` loop, a stack frame reports a column further right by the marker text before it
  (isolate, COI, parity; no-COI marks nothing); every other line and every line number is `main`'s
  (`esm-tla-marker-columns`; rows `tla-frame-*`).
- An unref'd timer due within the drain's idle confirmation (≈ a few ms) can still fire
  (`node-eval-unref-timer-fires-during-drain`).
- A program that started a child process, a `Worker` or a `MessageChannel` keeps `main`'s outcome
  for an unsettled await (a hang, or run on to exit 0 over unref'd work), Node ends 13
  (`message-port-listener-holds-esm-await`).
- no-COI: a CommonJS callback on a native timer an ended run armed (`AbortSignal.timeout`) still
  runs in the shared realm, as on `main` (`no-coi-ended-run-native-timer-continuation`).
