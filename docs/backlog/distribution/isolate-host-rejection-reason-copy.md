---
area: distribution
status: draft
title: Isolate host — an unhandled rejection's report is built from isolated-vm's copy of the reason
created: 2026-11-22
why: "Ordinary agent code (`e.code = 'E_X'; Promise.reject(e)`, an `fs.promises` ENOENT, a subclass) loses props, `[cause]` and class name in the fatal report; Node prints them"
sources: [docs/public/compat/isolate-host.md, docs/adr/distribution/0557-run-guest-code-in-a-disposable-child-process-holding-a-rifty-v8-isolate-isolated-vm.md]
code: [packages/isolate-host/src/child/main.ts, packages/isolate-guest/src/guest/entry.ts]
---

## Context

Found by PR #421 external review round 2, located 2026-11-22 (read-only
trace, isolated-vm 7.0.2 unpatched): one point.
`src/isolate/environment.cc:500` `TaskEpilogue` hands the rejected promise's
result to `ExternalCopy::CopyThrownValue` (`src/external_copy/external_copy.cc:237-291`),
which keeps only the class family (Error/Range/Reference/Syntax/TypeError,
else CustomError with an inherited `name`), `message` and `stack`;
`CopyInto` (`:331-364`) rebuilds a plain `Exception::Error`. The host's
`onUnhandledRejection` (`child/main.ts:144`) then copies that into the guest
(`:146`), `entry.ts:293` → `handleRealmUnhandledRejection` → `fatalReportText`.
A synchronous throw never crosses the boundary and keeps everything. No guest
JS hook exists for an unhandled rejection in a bare V8 context, so the fix is
native: hand the guest a reference to the original reason (ReferenceHandle on
`promise->Result()`) instead of a copy, `derefInto()` on the host side — a
patched native dependency (IRREVERSIBLE: ADR + guest-package adaptations
inventory row). Rows `rejection-with-props-cause-subclass`,
`rejection-fs-enoent` (`node-file-pins.json` isolate) move to `node` then.
The copy also runs guest code (PR #486 rounds 7 and 8, 2026-11-30, linux-x64, Node v24.16.0, isolated-vm 7.0.2): `CopyThrownValue` reads the
reason's `message` and `stack` with an ordinary `[[Get]]` and converts them with `ToString` (`external_copy.cc:236-291`), so a Proxy trap, an
accessor, a class getter or a `message` object's `toString` runs in `TaskEpilogue`, after the task's microtasks and before the host's next call
(`main` at top level too). With `process.on('unhandledRejection', () => {}); process.on('exit', () => Promise.reject(<reason>))` Node exits 0 and
runs none of it, `main` exits 0 (its status was out before the copy), here the getter decides: `exitCode` 7 / 5 / 6 / 2 (Proxy, accessor, class
getter, `toString`); `process.exit(5)` → 5; a microtask it queues runs, prints and its file stays in the sandbox (the next command reads it); a
throw in one → 1 with the report; `while (true) {}` → `timeout` (in `runCode`; a sandbox run already was on `main`); allocating past the limit → `memory`.
Reach as measured: the guest's own run; nothing across runs or on the host was found. A getter there has no rifty frame and no microtask, and the
status has to be read after the rejections, so nothing on this side can tell its writes from a listener's; the only fix is the same native one.
Exit differential: 32 cell-lanes, the only ones where `main` has a sink of Node's and this host does not.
Owner: isolate-host (the isolated-vm boundary). Trigger: an agent report of
a rejection report missing its props or `[cause]`, or the next isolated-vm
upgrade or patch. The `UNCOPYABLE_REJECTION` branch (`child/main.ts:149`, `entry.ts:296`) looks
unreachable (`CopyThrownValue` does not throw) — recheck with the fix.

## Challenge

challenge: 2026-11-22 — finding capture; no premise critic (README §Challenge)
