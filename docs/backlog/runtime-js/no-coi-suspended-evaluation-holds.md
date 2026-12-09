---
area: runtime-js
status: draft
title: On no-COI a pending import holds the loop as on main, so an unsettled top-level await never ends and one on unref'd work runs on to exit 0, where Node ends 13
created: 2026-12-09
why: no-COI runs every `node` in one shared realm, which cannot make sure an ended run's code never runs again; ADR-0594 §7 keeps main's hold there, so a program Node stops with 13 hangs (never-settling await) or runs the rest of its body and its effects (await on unref'd work only)
blocked_by: [distribution/no-coi-node-process-realm]
sources: [docs/adr/runtime-js/0594-an-import-job-holds-the-event-loop-only-through-its-host-work-a-drained-loop-ends-an-unsettled-es-module-entry-as-node.md, docs/backlog/distribution/no-coi-node-process-realm.md, docs/public/compat/modules.md]
code: [packages/runtime-js/src/internal/pending-imports.ts, packages/workbench/src/workers/no-coi-toolchain-owner.ts, tests/no-coi/no-coi-shared-realm.spec.ts]
---

## Context

ADR-0594 rule: a host may report a run ended only if it can make sure that run's code never runs
again. Isolate, COI and the parity runner end the run with its realm; the no-COI shared realm
outlives it. There rifty runs `main`'s hold (`markSharedRealm()` at toolchain owner init): a pending
import — the entry, an `import()` — holds the loop until its promise settles, the entry's
evaluation is awaited before the drain, and no top-level await site is marked. The outcome is
`main`'s for every program (no-COI pins equal `main`'s), declared in compat `modules.md` /
`process.md`:

- never-settling await (`await new Promise(() => {})`, a dependency's): Node prints the warning
  and exits 13; no-COI does not end (the entry's evaluation is awaited before the drain). A
  CommonJS entry's never-settling `import()`: Node 0, no warning; no-COI ends at the 600 s drain cap
  (by the code; not measured). An `exit(n)` from a timer while such an await is suspended: Node n;
  no-COI does not end either, as `main` (review round 3, Opus and Sol probes, both trees).
  Rows `tla-unsettled-*`, `tla-exit-*`, `tla-cjs-import-never-settles`, `tla-before-exit` are left
  out of the no-COI `node-file-parity` run (`noCoiNeverEnding`): a hang has no race-free row.
- an `import()` that settles while a module of its graph stays suspended (it rejects: a sibling
  threw): the run ends with the promise, and the suspended module resumes inside a later run.
  Repro (review round 3, Opus): `main.mjs` `import('./a.mjs').then(() => {}, (e) =>
  console.log('caught ' + e.message))`, `a.mjs` `import './b.mjs'; import './c.mjs';`, `b.mjs`
  awaits `AbortSignal.timeout(200)` then writes `late.out` and prints, `c.mjs` throws `c`. Node
  v24.16.0: `caught c`, exit 0, nothing after (20 plain + 20 beside a busy loop). `main` and
  no-COI: run 1 `caught c`, 0; `b.mjs` prints and writes inside run 2 (pinned:
  `no-coi-shared-realm.spec.ts` «resumes in the next run, as on main»).
- await on unref'd work only (`setTimeout(r, 200).unref()`, `AbortSignal.timeout(200)`): Node 13,
  nothing after the await; no-COI runs it and exits 0. Pinned: no-COI `node-file-parity`
  `tla-unref-timer`, `tla-abort-signal-timeout`; `no-coi-shared-realm.spec.ts` rows on
  `late-entry.mjs` / `late-import.mjs`, the same-line row, `exit()` during the await (project
  command and `runBin`: the continuation runs before the run ends, status 7; Node 7, nothing after).

Why not end it as Node on no-COI (PR #735 review round 2, 2026-12-09): ending the run with the
evaluation suspended lets it resume after the run's end. Same-line repro, `main.mjs` =
`await new Promise((r) => { AbortSignal.timeout(200).onabort = r; }); fs.writeFileSync('late.txt',
'x'); console.log('LATE');`, line `node main.mjs; sleep 0.7; cat late.txt`: Node v24.16.0 `node`
13, no file, line status 1 (20 plain + 20 beside a busy loop); `main` 0, `LATE`, file written in
the run; the head with 13 on no-COI resumed it during `sleep` — file written after the end, line 0
(Sol), or the line hung on the sync-fs write (Opus, 3/3). Retiring the realm at the command's end
(the round-1 fix) cannot cover the rest of the same line. Options weighed:

- A — refuse the rest of the line loudly after such a `node` and retire at once: narrows the
  window to the command's flush, does not close it.
- B — rewrite each top-level await to park forever once its run ended: closes the class, but a new
  rewrite of every await risks the V8 error-text divergences round 1 found (`for await`).
- C (shipped) — `main`'s hold and drain on no-COI only; 13 stays on isolate, COI and the parity
  runner. Review round 3 found the first C (every suspended evaluation held: a model of `main`'s
  hold) differing from `main` where an import settles before its graph: it is now `main`'s sites.
- D — a realm per run on no-COI: an ended run's realm goes with it, so 13 is safe there.

## Kill condition

D lands (`distribution/no-coi-node-process-realm`): drop `markSharedRealm`, drain from launch as
the other hosts (`drainProgramEntry`), mark sites again, return the `noCoiNeverEnding` rows to the
no-COI run as `"node"`, repin the unref'd rows to Node's outcome. First thing D enables: an
`exit(n)` during a suspended evaluation ends with n and retires that run's realm (Node: n, nothing
after; review round 3 proposal). RED first: the pinned rows above turn red once a no-COI run ends at
its drain.
