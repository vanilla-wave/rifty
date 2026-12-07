---
area: distribution
status: draft
title: Isolate host — isolated-vm 7.0.2 lets a V8 background thread tear down a disposed isolate; with wasm code GC that deadlocks the worker
created: 2026-12-06
why: A deadlocked worker turns every call on it into `termination: 'timeout'` at its deadline (captured twice under a local stress of `template-generated`; its CI hits, flake-sentry #597 seeds 145 ×2 and 149, inferred); the worker's flag removes the trigger rifty knows, not isolated-vm's ownership defect.
sources: [docs/public/compat/isolate-host.md, packages/isolate-guest/README.md, docs/adr/distribution/0563-run-runcode-in-a-pool-of-long-lived-worker-processes-each-hosting-many-isolates.md]
code: [packages/isolate-host/src/child/main.ts, packages/isolate-host/tests/wasm-code-gc.test.ts, packages/isolate-guest/README.md]
---

## Context

Node v24.16.0 (V8 13.6.233.17), isolated-vm 7.0.2 prebuild, linux-x64, 2026-12-06.

**Observed** (a stress of `template-generated`'s sequences, 4 lanes on 4 cores beside 2 busy loops; the worker started under gdb, threads dumped at
the hung call's deadline): two hangs (seeds 12 and 14), two captures, the same two stacks; both sides of each pair `timeout`, stdout empty.

- a `V8Worker` thread: `BackgroundCompileJob::Run` → `ExecuteCompilationUnits` → `CompilationStateImpl::SchedulePublishCompilationResults` → `CompilationStateImpl::PublishCode` → `~WasmCodeRefScope` →
  `WasmCode::DecrementRefCount` → `WasmEngine::AddPotentiallyDeadCode` → `WasmEngine::TriggerGC` → `std::_Sp_counted_base::_M_release_last_use_cold`
  → `ivm::IsolateEnvironment::~IsolateEnvironment` → `Isolate::Delete` → `Isolate::Deinit` → `WasmEngine::DeleteCompileJobsOnIsolate` →
  `absl::Mutex::Lock` (waits for itself: `TriggerGC` runs under the WasmEngine's `mutex_`, `DeleteCompileJobsOnIsolate` takes it again). No
  `PostTask` frame between `TriggerGC` and the release: the attribution to isolated-vm's `IsolateTaskRunner::PostTaskImpl` is read from its source;
- the main thread: `ivm::IsolateHandle::New` → `ivm::IsolateEnvironment::IsolateCtor` → `pthread_mutex_lock` (isolated-vm's static
  `isolate_allocator_mutex`, which `~IsolateEnvironment` holds across `isolate->Dispose()` — read in isolated-vm's source, not in the capture).

Mechanism (V8 `src/wasm/wasm-engine.cc`, isolated-vm `src/isolate/platform_delegate.cc`, read): with `--wasm-code-gc` (V8's default), once a
process's potentially dead wasm code passes 64 KiB + 10 % of its committed code, `TriggerGC` posts a `WasmGCForegroundTask` to every isolate
it knows, holding `mutex_`. isolated-vm's `IsolateTaskRunner::PostTask` locks its weak `IsolateEnvironment` into a `shared_ptr`; when the
isolate was disposed meanwhile, that temporary is the last owner and the environment is destroyed on the posting thread. Every guest compiles
wasm (the bundle's CJS lexer); tier-up leaves its Liftoff code dead, so a worker that has run enough guests passes the limit — per process,
cumulative: in CI's fixed 150-seed order it would be crossed near the same seed (145 twice, 149 once — inferred, §Question); the stress, running seed subsets, hung at
seeds 12, 14, 40 and 111.

**Inferred, not captured**: the CI shapes. 2026-12-06 20:38Z: seed 145, plain `timeout` with its full stdout, over exit 0;
2026-12-06 (run 47709642822): seed 145, over `timeout` with stdout empty, plain exit 0 (the captured shape on one side); 2026-12-01: seed 149, plain `timeout`, stdout empty
(its former item `isolate-host-empty-exec-timed-out-once`, folded here). A full stdout fits a guest that ended and a worker that blocked in `dispose()`
(an unwound run's isolate is disposed before its exit frame is written, `src/child/main.ts` `report`) on the same mutex — so the stuck
teardown is another isolate of that worker (over and plain run at once there), not this call's: had the background thread owned this one, `dispose()` returns. Run 47709642822's "stdout empty" discriminates nothing (its program prints nothing). Confirming capture: at the
deadline of a `timeout` that has its full stdout, the worker's main thread in `IsolateHolder::Dispose` → `~IsolateEnvironment` → `pthread_mutex_lock`
(not in `new ivm.Isolate`) beside the V8Worker stack above.

Rate before the flag: 6 hung `run` ops (a pair each; one pair hung on both sides, two on one) in ≥ 101 376 counted executions (both
sides, `run` and `kill` ops) under ~3 × CPU overload (4 lanes, 4 cores, 2 busy loops). CI: 2 of ~20
isolate-host jobs on 2026-12-06. After: see PR body (same harness).

**What the host sees**: every call on that worker ends `termination: 'timeout'` at its own `timeoutMs`, `stdout` as far as it reached the
consumer (a rerun on a solo worker instead rejects `ERR_ISOLATE_HOST_WORKER_LOST`, `pool.ts` `#deadline`); the worker sends no `gone` for them,
so ~1 s after each settles the pool retires it (no new call; ADR-0563 §4) and kills it once its calls are settled. No rerun: a timeout is the
call's result. Inferred from the code, not captured: a call whose guest had finished can be among them (above).

**Mitigation** (this unit): every isolate host rifty ships or documents sets `v8.setFlagsFromString('--no-wasm-code-gc')` before its first
isolate — the pool worker (`src/child/main.ts`), the README embedder, the snapshot driver, `scripts/measure-snapshot.mjs`. Guarded by
`tests/wasm-code-gc.test.ts` (a worker's guest tiers up, no code GC runs; control: the same program in bare isolated-vm triggers it).

**Remaining defect** (declared ceiling): any other task a V8 background thread posts to a disposed isolate still tears it down on that
thread, outside isolated-vm's own locking. No bare-Node reproduction of the deadlock: a bare isolated-vm stress under
`--stress-wasm-code-gc --wasm-tiering-budget=1` (~20 000 isolates created and disposed, one overloaded core) did not deadlock; one run ended
in a segfault (exit by SIGSEGV, no core kept: an observation, not an artifact).

| Class | Authority | Drift-loud anchor | Kill condition |
|---|---|---|---|
| `upstream-edge` (isolated-vm 7.0.2 over Node v24.16.0) — its artifact is the gdb capture of a rifty worker, not a bare-Node run: until one exists, a `frozen-assumption` (open, §Question) | the gdb stacks above; V8 `wasm-engine.cc` and isolated-vm source (read) | `tests/wasm-code-gc.test.ts`: the control row reds if V8 stops triggering the code GC for this program, the worker row if the flag goes; isolated-vm pinned at 7.0.2 (`packages/isolate-host/package.json`) | an isolated-vm release whose `IsolateTaskRunner::PostTask` cannot become an isolate's last owner (task dropped, or teardown handed to the isolate's own thread); then the flag goes and the worker row reads `[wasm-gc]` |

Upstream issue — draft, not posted (the user decides):

> **Disposed isolate destroyed on a V8 background thread from `IsolateTaskRunner::PostTask`; deadlocks with wasm code GC**
>
> isolated-vm 7.0.2 (prebuild), Node v24.16.0 (V8 13.6.233.17), linux-x64.
>
> `IsolateTaskRunner::PostTask` (and the other `Post*Task`s) lock the runner's `weak_ptr<IsolateEnvironment>`. If the isolate was disposed
> while a V8 background thread posts to it, that temporary `shared_ptr` is the last reference and `~IsolateEnvironment` runs on the
> posting thread: `isolate->Dispose()` there, under `isolate_allocator_mutex`. (No `PostTask` frame appears in the stack below — likely
> inlined into `TriggerGC`; the attribution is from the source.)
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
> v8::internal::wasm::(anonymous namespace)::CompilationStateImpl::SchedulePublishCompilationResults(...)
> v8::internal::wasm::(anonymous namespace)::ExecuteCompilationUnits(...)
> v8::internal::wasm::(anonymous namespace)::BackgroundCompileJob::Run(v8::JobDelegate*)
> v8::platform::DefaultJobWorker::Run()
> ```
>
> Main thread: `ivm::IsolateHandle::New` → `IsolateEnvironment::IsolateCtor` → `pthread_mutex_lock`.
>
> Reach: a process that creates and disposes many isolates whose code compiles WebAssembly and tiers up (Liftoff code replaced by
> TurboFan becomes potentially dead; past 64 KiB + 10 % of committed code V8 triggers the code GC). Rare and timing-dependent: seen in our
> embedder about once in 17 000 isolate runs under CPU overload, captured twice with gdb. We have no standalone reproduction yet
> (`--stress-wasm-code-gc --wasm-tiering-budget=1` makes the code GC trigger on every tier-up, but did not deadlock a minimal create/dispose loop).
> Workaround: `v8.setFlagsFromString('--no-wasm-code-gc')` before the first isolate.
>
> Expected: a task posted to a disposed isolate is dropped (or its teardown handed back to the isolate's own thread), never run as the
> isolate's destructor on the posting thread.

## Question

- Whether rifty wants the upstream report filed (the user's call).
- What else posts to a disposed isolate once the code GC is off; a bare-Node reproduction (the class's missing artifact). Candidates to
  probe (from V8 13.x source, recalled, not checked): a guest's async `WebAssembly.compile`/`instantiate` whose run is killed mid-compile
  (its finisher task posted to the disposed isolate); `WasmEngine::LogCode` posting `LogCodesTask` under the same `mutex_` while code
  logging is on (an embedder's CPU profiler).
- Carried over from `isolate-host-empty-exec-timed-out-once` (a design question, not a decision): an unwound run's isolate is disposed
  before its exit frame is written, so a `dispose` that blocks loses that call's reply; «reply, then dispose, then the sample» would keep it,
  at the cost of a retire-vs-new-call ordering.
- The flag's memory cost, not measured (stopped with the machine overloaded, 2026-12-06): worker RSS and wasm code size with and
  without `--no-wasm-code-gc`, the guest lexer alone and one large real module, against README's §API floor (`S`, 256 + 3 × limit).
  Known so far (README-embedder probe, 20 guests × 5 CJS files): one shared NativeModule per process, 7 functions tiered up, ~83 KB of
  TurboFan code in all; no code GC triggered in those 20 with the GC on.
- In CI's fixed seed order the threshold is crossed near the same seed (145 twice, 149): a hypothesis (V8's potentially-dead-code
  counter is per process, reset only by a code GC); confirming trace: `--trace-wasm-code-gc` of an origin/main worker, marked with seeds.
- The other candidates that item named for a lone `timeout` stay open beside this one: a starved consumer
  (`isolate-host-starved-deadline-outcome`), memory pressure.

Owner: distribution (isolate host). Trigger: an isolated-vm release (kill condition above); a worker `timeout` with its full stdout, captured
with its threads (the confirming capture above) and the consumer's (event-loop delay, `schedstat`, `/proc/pressure/memory`); a segfaulting worker.

## Challenge

challenge: 2026-12-06 — none yet (factual capture)
