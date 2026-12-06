---
area: distribution
status: draft
title: Isolate host — isolated-vm 7.0.2 lets a V8 background thread tear down a disposed isolate; with wasm code GC that deadlocks the worker
created: 2026-12-06
why: A deadlocked worker turns every call on it into `termination: 'timeout'` at its deadline (flake-sentry #597, `template-generated` seeds 145 ×2 and 149); the worker's flag removes the trigger rifty knows, not isolated-vm's ownership defect.
sources: [docs/public/compat/isolate-host.md, packages/isolate-guest/README.md, docs/adr/distribution/0563-run-runcode-in-a-pool-of-long-lived-worker-processes-each-hosting-many-isolates.md]
code: [packages/isolate-host/src/child/main.ts, packages/isolate-host/tests/wasm-code-gc.test.ts, packages/isolate-guest/README.md]
---

## Context

Node v24.16.0 (V8 13.6.233.17), isolated-vm 7.0.2 prebuild, linux-x64, 2026-12-06.

**Observed** (a stress of `template-generated`'s sequences, 4 lanes on 4 cores beside 2 busy loops; the worker started under gdb, threads dumped at
the hung call's deadline): two hangs, two captures, the same two stacks; both sides' stdout empty.

- a `V8Worker` thread: `BackgroundCompileJob::Run` → `ExecuteCompilationUnits` → `CompilationStateImpl::PublishCode` → `~WasmCodeRefScope` →
  `WasmCode::DecrementRefCount` → `WasmEngine::AddPotentiallyDeadCode` → `WasmEngine::TriggerGC` → `std::_Sp_counted_base::_M_release_last_use_cold`
  → `ivm::IsolateEnvironment::~IsolateEnvironment` → `Isolate::Delete` → `Isolate::Deinit` → `WasmEngine::DeleteCompileJobsOnIsolate` →
  `absl::Mutex::Lock` (waits for itself: `TriggerGC` runs under the WasmEngine's `mutex_`, `DeleteCompileJobsOnIsolate` takes it again);
- the main thread: `ivm::IsolateHandle::New` → `ivm::IsolateEnvironment::IsolateCtor` → `pthread_mutex_lock` (isolated-vm's static
  `isolate_allocator_mutex`, which `~IsolateEnvironment` holds across `isolate->Dispose()` — read in isolated-vm's source, not in the capture).

Mechanism (V8 `src/wasm/wasm-engine.cc`, isolated-vm `src/isolate/platform_delegate.cc`, read): with `--wasm-code-gc` (V8's default), once a
process's potentially dead wasm code passes 64 KiB + 10 % of its committed code, `TriggerGC` posts a `WasmGCForegroundTask` to every isolate
it knows, holding `mutex_`. isolated-vm's `IsolateTaskRunner::PostTask` locks its weak `IsolateEnvironment` into a `shared_ptr`; when the
isolate was disposed meanwhile, that temporary is the last owner and the environment is destroyed on the posting thread. Every guest compiles
wasm (the bundle's CJS lexer); tier-up leaves its Liftoff code dead, so a worker that has run enough guests passes the limit — per process,
cumulative, which is why one seed of a fixed 150-seed sequence keeps hitting it.

**Inferred, not captured**: the CI shapes. 2026-12-06 20:38Z: seed 145, plain `timeout` with its full stdout, over exit 0;
2026-12-06 (run 47709642822): seed 145, over `timeout` with stdout empty (the captured shape); 2026-12-01: seed 149, plain `timeout`, stdout empty
(its former item `isolate-host-empty-exec-timed-out-once`, folded here). A full stdout fits a guest that ended and a worker that blocked in `dispose()`
(the same mutex) before sending its exit frame. Confirming capture: the worker's threads at the deadline of a `timeout` that has its full stdout.

Rate before the flag: 6 hung `run`s in ≥ 101 376 logged runs under ~3 × CPU overload (4 lanes, 4 cores, 2 busy loops). CI: 2 of ~20
isolate-host jobs on 2026-12-06. After: see PR body (same harness).

**What the host sees**: every call on that worker ends `termination: 'timeout'` at its own `timeoutMs` (a call whose guest had finished
included: its exit frame was never sent — `stdout` as far as it reached the consumer); the worker sends no `gone` for them, so ~1 s after
each settles the pool retires it (no new call; ADR-0563 §4) and kills it once its calls are settled. No rerun: a timeout is the call's result.

**Mitigation** (this unit): every isolate host rifty ships or documents sets `v8.setFlagsFromString('--no-wasm-code-gc')` before its first
isolate — the pool worker (`src/child/main.ts`), the README embedder, the snapshot driver, `scripts/measure-snapshot.mjs`. Guarded by
`tests/wasm-code-gc.test.ts` (a worker's guest tiers up, no code GC runs; control: the same program in bare isolated-vm triggers it).

**Remaining defect** (declared ceiling): any other task a V8 background thread posts to a disposed isolate still tears it down on that
thread, outside isolated-vm's own locking; under `--stress-wasm-code-gc` without the fix one bare-isolated-vm stress ended in a segfault
(~20 000 isolates, one overloaded core), no deadlock reproduced there.

| Class | Authority | Kill condition |
|---|---|---|
| `upstream-edge` (isolated-vm 7.0.2 over Node v24.16.0) | the gdb stacks above + `tests/wasm-code-gc.test.ts` control row | an isolated-vm release whose `IsolateTaskRunner::PostTask` cannot become an isolate's last owner (task dropped, or teardown handed to the isolate's own thread); then the flag goes and the control row's twin reads `[wasm-gc]` in a worker |

Upstream issue — draft, not posted (the user decides):

> **Disposed isolate destroyed on a V8 background thread from `IsolateTaskRunner::PostTask`; deadlocks with wasm code GC**
>
> isolated-vm 7.0.2 (prebuild), Node v24.16.0 (V8 13.6.233.17), linux-x64.
>
> `IsolateTaskRunner::PostTask` (and the other `Post*Task`s) lock the runner's `weak_ptr<IsolateEnvironment>`. If the isolate was disposed
> while a V8 background thread posts to it, that temporary `shared_ptr` is the last reference and `~IsolateEnvironment` runs on the
> posting thread: `isolate->Dispose()` there, under `isolate_allocator_mutex`.
>
> With wasm code GC (V8's default), the posting thread holds `WasmEngine::mutex_` (`TriggerGC` posts a `WasmGCForegroundTask` to every
> isolate), and `Isolate::Deinit` → `WasmEngine::DeleteCompileJobsOnIsolate` takes the same mutex: the thread deadlocks on itself, and the
> next `new ivm.Isolate` blocks on `isolate_allocator_mutex` forever. Stack of the background thread:
>
> ```
> absl::Mutex::Lock()
> v8::internal::wasm::WasmEngine::DeleteCompileJobsOnIsolate(v8::internal::Isolate*)
> v8::internal::Isolate::Deinit()
> v8::internal::Isolate::Delete(v8::internal::Isolate*)
> ivm::IsolateEnvironment::~IsolateEnvironment()
> std::_Sp_counted_base<(__gnu_cxx::_Lock_policy)2>::_M_release_last_use_cold()
> v8::internal::wasm::WasmEngine::TriggerGC(signed char)
> v8::internal::wasm::WasmEngine::AddPotentiallyDeadCode(v8::internal::wasm::WasmCode*)
> v8::internal::wasm::WasmCode::DecrementRefCount(...)
> v8::internal::wasm::WasmCodeRefScope::~WasmCodeRefScope()
> v8::internal::wasm::(anonymous namespace)::CompilationStateImpl::PublishCode(...)
> v8::internal::wasm::(anonymous namespace)::ExecuteCompilationUnits(...)
> v8::internal::wasm::(anonymous namespace)::BackgroundCompileJob::Run(v8::JobDelegate*)
> v8::platform::DefaultJobWorker::Run()
> ```
>
> Main thread: `ivm::IsolateHandle::New` → `IsolateEnvironment::IsolateCtor` → `pthread_mutex_lock`.
>
> Reach: a process that creates and disposes many isolates whose code compiles WebAssembly and tiers up (Liftoff code replaced by
> TurboFan becomes potentially dead; past 64 KiB + 10 % of committed code V8 triggers the code GC). Rare and timing-dependent; we saw it
> about once in 17 000 runs under CPU overload. `--stress-wasm-code-gc --wasm-tiering-budget=1` makes the GC trigger on every tier-up.
> Workaround: `v8.setFlagsFromString('--no-wasm-code-gc')` before the first isolate.
>
> Expected: a task posted to a disposed isolate is dropped (or its teardown handed back to the isolate's own thread), never run as the
> isolate's destructor on the posting thread.

## Question

Whether rifty wants the upstream report filed (user's call), and what else posts to a disposed isolate once the code GC is off. Owner:
distribution (isolate host). Trigger: an isolated-vm release (kill condition above), a worker `timeout` with its full stdout captured with
its threads, or a segfaulting worker.

## Challenge

challenge: 2026-12-06 — none yet (factual capture)
