# @riftydev/isolate-host

Run untrusted JavaScript from a Node service like `node -e <code>`. The code
runs in a fresh rifty runtime inside a V8 isolate (isolated-vm). Isolates live
in long-lived worker processes that the package spawns and reuses, up to 4
calls per worker. Decisions: ADR-0557, ADR-0563.

```js
import { runCode } from '@riftydev/isolate-host';

const { stdout, stderr, exitCode } = await runCode("console.log(6 * 7)");
// → { stdout: '42\n', stderr: '', exitCode: 0 }
```

## Install

```sh
npm install @riftydev/isolate-host@next   # a draft prerelease (dist-tag next)
```

From a rifty checkout, the packed tarball:

```sh
# in the rifty checkout
pnpm install && pnpm --filter @riftydev/isolate-host build
cd packages/isolate-host && pnpm pack          # → riftydev-isolate-host-0.1.0.tgz
# in the service
npm install /path/to/riftydev-isolate-host-0.1.0.tgz
```

Requirements: Node ≥ 24, an ESM importer. Tested on darwin-arm64 and
linux-x64 (CI); Windows is not tested. The only runtime dependency is
`isolated-vm@7.0.2`. It ships prebuilt binaries for linux-x64/arm64,
darwin-arm64 and win32-x64; other platforms need a C++ toolchain. Your service
starts with plain `node`. The package passes `--no-node-snapshot` to its own
workers.

## API

`runCode(code: string, options?) → Promise<RunCodeResult>`

| option | default | meaning |
|---|---|---|
| `allowSharedArrayBuffer` | true | false removes the global (`typeof SharedArrayBuffer === 'undefined'`), matching Node with `--enable-sharedarraybuffer-per-context`. Access to a shared wasm backing buffer throws `NotImplementedError('isolate-host.SharedArrayBuffer')` for this call. Ordinary buffers, wasm and Atomics keep their semantics. |
| `timeoutMs` | 30 000 | wall-clock deadline from the call |
| `memoryLimitMb` | 256 | isolate heap limit (min 8); adds 3 × this to its worker's RSS ceiling (B + 3 × the sum over the worker's calls, B ≥ 256 MiB: below). Below about 10 MiB (a sandbox `exec`: about 13) the rifty runtime itself does not fit and the run ends as `termination: 'memory'` (an `exec` whose files do not fit: `stateRefused: 'ERR_ISOLATE_HOST_SANDBOX_RESTORE'`, no guest code ran). Approximate, not a promise: the isolate pays for the guest bundle's text (8.1 MB), so the floor moves with `guest.js`'s size — leave headroom over it. Measured 2026-12-07, linux-x64, with the guest `URL` engine (ADR-0590): `runCode('console.log(1)')` at 10 all of 3 × 20; a sandbox `exec` of a file that writes one file at 12 295 of 300 (the other 5 refused as above), at 13 all of 100 (before it, 2026-12-06, 100 runs each, all CPUs / two: `runCode` at 9 none, at 10 100 / 97; `exec` at 11 99 / 88, at 12 100 / 100); unchanged by Node's young generation per isolate: 2026-12-09, main `0295d0daa` and it, two runs each, 10 / 13 on both, reference `isolate-host-unhandled-rejection-lost-to-gc/price.mjs`). Watched daily by `scripts/measure-edges.mjs` (workflow `nightly`: its run summary, red when the floor moved more than 1 MiB from these). The guest's files count in it: one write of N bytes needs up to 2N during the call, after it N plus what the program still holds. What a limit admits is approximate, both ways: isolated-vm's check acts at a full GC, so a program near or over its limit may end either way — on `main` `0295d0daa` too (2026-12-09, linux-x64, `runCode`, 4 at once, 40 a cell, load 5–11): at 64 a program keeping 75–90 MiB in 64 KiB arrays completed 32–38 of 40, 60 MiB 37–40, 48 MiB 40. From 128 up each isolate has Node's young generation (§What the guest gets, isolated-vm versions) carved from this heap, so V8 reaches its old-generation limit first and what gets through moves by shape — less for some (32 KiB strings: 3 900 at 128 — about 122 MiB of strings plus the runtime's ~10, over the limit — completed 39 of 40 on `main`, 0 of 40 now; 3 600 40 of 40 on both), more for others: at 128, 200 MiB of live data in 64 KiB arrays completed 15 of 40 (26 of 48 in another hold; before 0 of 88), 225 MiB 0 of 16; at 256 a program keeps about 259 MiB of 1 MiB arrays (before 250). A program under its limit that completed before still does (at 127 and 128: 88 MiB in 64 KiB arrays, 116 MiB in 1 MiB arrays, 78 MiB in small arrays, 40 of 40 each). The worker's RSS ceiling still bounds it: four 200 MiB programs at 128 peaked their worker at 697–1 010 MiB of its 1 792 (before 581–586), no worker lost. Watched: `scripts/measure-edges.mjs`; `backlog/distribution/isolate-host-memory-limit-admission-by-gc-timing` |
| `maxOutputBytes` | 1 MiB | stdout + stderr bytes kept |
| `hostFunctions` | none | your own functions, by name, for guest code's `require('rifty:host')`: [Host functions](#host-functions-adr-0591) |

Result:

- `stdout`, `stderr`: the bytes the guest wrote, decoded as UTF-8.
  `process.stdout.write('x')` gives `'x'`. Nothing is added by the host.
- `exitCode`: Node's status. It is `null` when the run was killed; Node's
  `spawnSync().status` is also `null` for a killed child.
- `termination`: `'timeout'` or `'memory'`, present only on a kill. `'memory'`
  means the call's own isolate hit its heap limit or a V8 fatal OOM, or the
  call, rerun alone, exhausted its worker. Keep an RSS cgroup around the
  workers (bound below).
- `truncated: true`: output passed `maxOutputBytes`. The excess was dropped,
  not buffered, and the run went on to its own exit.

Every call settles within `timeoutMs` + 1 s, measured from the call.

Each call is a new isolate: files, globals and timers do not carry over to any
other call, on the same worker or not. Calls may run concurrently: the first
4 share a worker, the next ones start another. One idle worker stays warm. A
worker does not keep your process alive, and it dies with your process.

When a worker is lost with no culprit known, each of its calls reruns once on
a worker of its own, within its original deadline — except a run that started a host function
(§Host functions): it rejects `ERR_ISOLATE_HOST_FUNCTION_CALLED`. Causes: a crash, the
OOM-killer, an external `kill`, or its RSS ceiling on a worker shared with
other calls. Alone, a call that exhausts its worker gets `memory`; an innocent one
completes. A call whose own worker is lost for an unknown reason, or whose
rerun does not finish before its deadline, rejects with an `Error` whose
`code` is `'ERR_ISOLATE_HOST_WORKER_LOST'`. Its message,
`isolate-host child exited unexpectedly (code …, signal …)`, contains no guest
text.

A rerun result looks like any other. `poolReruns() → number` counts the calls
of your process whose rerun's request reached a worker of its own whole (0 before
the first call; a rerun whose worker could not start, or whose request could not
be sent to it, ran nothing: a lost call, not counted): read it before and after a
batch.

`ERR_ISOLATE_HOST_WORKER_LOST` can be the call's own doing: a guest that
exhausts its worker only on its first attempt, or only late, is not caught by
its rerun and may run out of its deadline. Each retry also reruns the calls
that share its worker, at up to four processes. Retry such a call at most once,
and count the retry against the rate limit of its source.

How far RSS can go, for your RSS cgroup. The watchdog samples a worker's RSS every
25 ms against the ceiling B + 3 × A of its current busy period (idle to idle):

- A: the largest sum of `memoryLimitMb` over the calls it ran at the same time in
  that period, counted as each call joins. A does not fall while the worker stays
  busy.
- B: 256 MiB, or, if more, what finished calls left resident when it went busy —
  sampled while idle, after the last isolate is disposed, never above
  the ceiling those calls ran under. isolated-vm gives no signal that a disposed isolate is
  freed (it may be, on another thread, after `dispose()` returns): a read over 256 MiB right
  after the worker's last isolate ended (its run, or its heap limit) is re-read for up to
  100 ms — a guess, not a measured bound — after the run's result went out, no request read
  meanwhile; over the line then (or freed later than that) the worker retires as before. Every RSS read leaves out H: the bytes of the sandbox
  templates the worker holds (each template it was sent, for its life; held by design, no
  call's). A call's own request counts against its own
  allowance. A request still arriving — a sandbox run's state or a template, then its line —
  counts against no call until it is whole: the worker holds it as the bytes read
  (a state, a template: copied into one buffer of its size as it arrives) and leaves exactly those
  out (it reads into one 64 KiB buffer of its own, so no read is kept beside them). Exception: memory a finished call took past its ceiling within its last 25 ms sample is charged to the next call (the base is clamped to that ceiling: a computable bound, manager decision 2026-11-29, over a window not reached in real time).

B is above 256 MiB only on a worker that has retired (idle, its last isolate disposed, above 256 MiB + H, judged on
the same RSS read): it takes no new call, runs the calls already placed on it (at
most 4: placed before it read its retirement, their requests on their way) and then
ends. After a read over the line right after its last isolate ended (the re-read above), the
run's result and `gone` go out first, and a call placed meanwhile waits up to the 100 ms for the
stdin. Freed in time, the worker stays and runs it; still over the line, `retire` follows (after
`gone`), the call runs on that worker, which ends after it. Measured in this change's outside
review (linux-arm64 docker, RSS held over the line, next call written straight to that worker;
not a committed benchmark): next call to its exit median 140 ms, max 251, against 41 ms for the
same direct write without the re-read (through the pool it would go to another worker or a cold
spawn); a call whose `timeoutMs` is below ~115 ms placed then can time out without running. So one worker's RSS stays below

  256 MiB + H + 3 × (A + R) + Q + S

- H: the templates it holds (above), 0 without one: the four-library one is 84 MiB.
- A: as above, for the busy period in which it retired, if it did.
- R: 0, or for a retired worker the sum of `memoryLimitMb` of those up to 4 calls.
- Q: the request it is receiving or parsing, not yet any call's: the bytes of a
  sandbox run's state or a template (held once, as read; the samples leave them out) and what its
  line costs while it is parsed (a `runCode` line: its `code`; a sandbox run's: its
  `args`). That is a multiple of the line: its bytes, their join, the decoded text and
  the parsed request are alive at once, in one synchronous turn no sample sees.
  Approximate, measured (linux-x64, 3 runs each, the line alone on a worker): about 4 × for
  an ASCII line, about 6 × when one character of it is above U+00FF (the whole decoded text
  is then two bytes a character; both 2026-12-06, peak RSS of a 48 MiB line), 7.0–8.9 × for
  a line of many short strings (8.9 ×: the most reached, 30 MiB of two-character CJK strings;
  not proven to be the most there is). The first two are watched daily with the floor above
  (`scripts/measure-edges.mjs`, red when one moved more than 0.5 ×).
- S: what a guest allocates within one 25 ms sample. Approximate, measured (linux-x64, peak RSS,
  2026-12-06): about 500 MiB past a 448 MiB ceiling for `new Array(2 ** 28).fill(0)` (the most
  of 10 runs; earlier, by sampled `ps`: 216 MiB for wasm growing 10 MiB per ms). One allocation
  shape, not proven the most there is; nothing bounds S but the sample
  (`docs/backlog/distribution/isolate-host-rss-overshoot-past-ceiling.md`). Watched daily with the
  floor and Q (`scripts/measure-edges.mjs`), not pinned.

Example: a call at 1024 and a call at 64 run together (A = 1088); the 1024 one ends
and the 64 one goes on alone — that worker may still reach 256 + 3 × 1088 = 3520 MiB
(+ Q + S), not 448. With the defaults (256) a full worker: 3328 MiB + Q + S; a retired
one: 256 + 3 × (1024 + 1024) = 6400 MiB + Q + S; a call rerun alone:
256 MiB + 3 × its own limit + Q + S.
The pool runs at most (calls in flight + 1) workers at once: every worker but one
warm idle one holds a call. A call that timed out counts as in flight until its
isolate stops (at most ~1 s more for a guest that ignores termination). Size the
cgroup for your peak of concurrent calls times their workers' bounds.
Known point (PR #504): an `exec` with 120 MiB of `args` at `memoryLimitMb` 200 over a 30 MiB state, beside a `runCode`
at 16, loses its worker (both calls rerun) and ends `memory` in 14 of 16 runs; before its state left its line 16 of 16 exited 0. At
90 / 150 the two builds did not differ, at limit 1500 no worker was lost; nothing between was measured. Node refuses one argv above 128 KiB. Backlog
`distribution/isolate-host-exec-args-near-memory-limit`.

## Host functions (ADR-0591)

Give a run your own functions; guest code calls them and gets their results. This is the only way
a run reaches outside (no `fetch`, `http` or `net`: loud gaps).

```js
const r = await sandbox.exec('build.js', {
  hostFunctions: {
    quarterSales: async ({ quarter }, { signal }) => db.sales(quarter, { signal }),
    downloadImage: async (url, { signal }) => {
      if (!allowed(url)) throw Object.assign(new Error('host not allowed'), { code: 'E_DENIED' });
      return new Uint8Array(await (await fetch(url, { signal })).arrayBuffer());
    },
  },
});
// build.js (CommonJS)
const host = require('rifty:host');
host.quarterSales({ quarter: 'Q1' }).then((q1) => { /* … */ }); // settles as an I/O callback would
```

- `hostFunctions` of `runCode` and `exec`: an object of functions; anything else rejects
  `ERR_INVALID_ARG_TYPE` before guest code runs. `require('rifty:host')` is a frozen object with
  exactly those names (no prototype); a run given none has no such module (`MODULE_NOT_FOUND`).
  Not a Node builtin: not in `builtinModules`, `isBuiltin` false. In a file run the `import` forms
  reach it too (`import host from 'rifty:host'`, `import { name }`, `import()`); `runCode` has no
  `import()` (compat).
- One value each way, `fn(value, { signal })`; several ride one object. What crosses, exactly:
  `undefined`, `null`, booleans, numbers (`-0`, `NaN`), strings (lone surrogates too), `Uint8Array`
  (a `Buffer` arrives as a plain `Uint8Array` of its own bytes), dense arrays and plain objects of
  these (`__proto__` as an ordinary key). Anything else — functions, symbols, bigints, `Date`,
  `Map`, class instances, null-prototype objects, accessors, non-enumerable or symbol keys, holes,
  Proxies, cycles — is refused: from the guest a `TypeError` `ERR_ISOLATE_HOST_FUNCTION_VALUE` at
  the call, nothing called; from your function the guest's promise rejects with it. No getter or
  Proxy trap of the guest runs on your side. A value reached twice crosses twice.
- Limits, each a `RangeError` `ERR_ISOLATE_HOST_FUNCTION_LIMIT` (at the call, or the promise for a
  result): 32 MiB encoded per value each way (a string 1 byte a character up to U+00FF, else 2;
  +5 bytes a value, +4 a key), 32 MiB of arguments in flight per run, 64 calls in flight per run,
  nesting 64. Calls per run and your function's duration are not limited (it counts against
  `timeoutMs`): rate-limit in your function.
- Decoded in your process, on your event loop, a value costs more than its encoded size. Plan for
  **about 11 s of your event loop and 0.6 GiB of memory per call** at worst: a guest's 32 MiB of
  tiny items (one object of 3.4 M keys: your loop stalled 7.75 s at load 20–30, its decode
  6.8–10.8 s at load 32–43; 6.7 M empty objects: 1.5–3.4 s, heap +434 MiB, RSS +0.6 GiB;
  2026-12-09, linux-x64 WSL2, approximate, not pinned). A run has at most 32 MiB encoded in flight
  and can repeat it call after call: bound how many runs with functions you run at once, and know
  that a stalled loop delays every other run's result of your process — past its deadline, a
  `timeout` (compat row «A consumer whose event loop is starved past a call's deadline»; backlog
  `distribution/isolate-host-guest-stalls-consumer-loop-by-decode`).
- Your function's error reaches the guest as `new Error(message)` with its `code` (string or
  number), `stack` `Error: <message>` — no frame, path or other field of yours. A throw that is not
  an `Error` (`util.types.isNativeError`) gives `The host function "<name>" failed`. The message is
  yours: put nothing in it the guest should not see.
- Every end of the run — its exit, `process.exit()`, an uncaught error, `timeout`, `memory`,
  `signal`, `destroy()`, a lost worker — aborts the `signal` of each call still pending, and
  what it returns later reaches nobody. A call made once the run is exiting starts nothing, but
  one in a natural end's `'exit'` listener does (Node runs that I/O) and is aborted at once.
- **Not repeated.** A run that started one of your functions is never rerun: if its worker is lost
  it rejects `ERR_ISOLATE_HOST_FUNCTION_CALLED` (its reason first). Its outcome is unknown — your
  function's effects stay, the sandbox's files are those of before the run; you decide whether to
  repeat. A run lost before any call reruns once, as any.
- A run with functions runs alone on its worker, so no neighbour's crash or exhaustion can fail it
  after a call, and its own exhaustion is its `memory`. Cost: a worker per such run in flight; a
  serial service uses the warm one. Only that one idle worker stays warm (as for any run, with the
  templates it ran over); nothing else is kept ready, so each round of N concurrent runs with
  functions spawns up to N − 1 workers and sends each its template (the four-library one: 84 MiB).
  Approximate, not pinned (2026-12-09, linux-x64 WSL2 shared, load 8–14;
  `scripts/measure-template.mjs <artifact> --concurrent N [--host-call]`: `pdf.cjs` over the
  four-library template, 10 rounds, the same run without functions → with one host call first):

  | at once | `exec` median | workers seen in the 10 rounds | workers' RSS peak |
  |---|---|---|---|
  | 1 | 552 → 560 ms | 1 → 1 | 363 → 364 MiB |
  | 4 | 911 → 1142 ms | 6 → 31 | 785 → 1285 MiB |
  | 8 | 1109 → 1564 ms | 11 → 71 | 1489 → 2542 MiB |

  Your process pays for each new worker: it sends the template's pack to each. Rerun by the review
  of PR #725 (load 24–27, same command, merge-base → this, no functions → one call): your main
  thread's CPU per `exec` at 4 at once 11 → 45 ms, at 8 9.5 → 48 ms; your event loop busy 3 → 13 %
  and 5 → 23 %; workers and RSS as above (31 and 71; 1281 and 2528 MiB).

  A call's round trip (guest `await` to guest `await`, 200 sequential in one `runCode`, median of 5
  runs, same machine): about 0.3–0.5 ms for a number, 6.6–6.8 ms for a 1 MiB `Uint8Array` each way.
- Your function awaiting an op of its own run's sandbox (`sb.readFile` …) waits until the run's
  deadline: ops queue behind the run.

## Sandbox: files and `node <path>` runs (ADR-0568)

One sandbox for one agent run: the host writes the model's files, runs one as
`node <path> [args]`, reads what it wrote (bytes, a PDF included), fixes and
runs again.

```js
import { createSandbox } from '@riftydev/isolate-host';

const sandbox = await createSandbox();
await sandbox.writeFile('main.js', `
  const fs = require('fs');
  fs.mkdirSync('out', { recursive: true });
  fs.writeFileSync(process.argv[2], Buffer.concat([Buffer.from('%PDF-1.4\\n'), Buffer.from([0, 255])]));
  console.log('wrote', process.argv[2]);
`);
const result = await sandbox.exec('main.js', { args: ['out/report.pdf'] });
// → { stdout: 'wrote out/report.pdf\n', stderr: '', exitCode: 0 }
// exitCode 0 does not mean the files were kept: check stateRefused.
if (result.stateRefused) throw new Error(`the run's files were not kept: ${result.stateRefused}`);
const pdf = await sandbox.readFile('out/report.pdf'); // Uint8Array, straight from the sandbox
await sandbox.destroy();
```

`createSandbox(options?) → Promise<Sandbox>`

| option | default | meaning |
|---|---|---|
| `snapshot` | — | bytes of `sandbox.snapshot()`: the new sandbox starts with those files |
| `maxFileBytes` | 32 MiB | largest file one `readFile`/`writeFile` moves (`ERR_FS_FILE_TOO_LARGE`) |
| `maxFsBytes` | 64 MiB | largest state, in the snapshot codec's budget units (ADR-0567: blob bytes + 384 per entry + 8 per path code unit + 80 per depth level): a host write past it rejects `ERR_ISOLATE_HOST_SANDBOX_FULL` and leaves the files as they were, times included, a run whose end state is past it gets `stateRefused`. Without a template a run needs an isolate of at least 2 × `maxFsBytes` + 16 MiB (the default 256 holds the default 64 MiB); raise both together. Below the budget of an empty sandbox (its two directories) `createSandbox` rejects `ERR_OUT_OF_RANGE` |
| `template` | — | a `produceDependencySnapshot` artifact (bytes) or the `{ id, version }` `registerTemplate` returned: its `node_modules` are the sandbox's `/node_modules` (§Sandbox template). `maxFsBytes` still bounds the sandbox's own files: the template's budget comes on top |

A fresh sandbox holds the empty directories `/workspace` (the cwd) and `/tmp`
(rifty's `os.tmpdir()`). Paths: a relative path resolves against
`/workspace`; `..` never leaves the sandbox's own `/`; a NUL is
`ERR_INVALID_ARG_VALUE`. Errors have Node's shape (`code`, `syscall`, `path`,
`ENOENT: no such file or directory, open '/workspace/x'`) and name only
sandbox paths. A symlink a run makes is kept as one (ADR-0596): `list` shows it as itself, the
other host ops follow it as Node's `fs` does (`readFile`; `writeFile` through a dangling one makes
its target), `remove` removes the link, never what it names — unless the path asks for a
directory (`link/`, `link/.`), when Node's `fs.rm` empties what it names, then refuses. Hard
links: none.

| method | does |
|---|---|
| `writeFile(path, data)` | `Uint8Array` or UTF-8 string; parents created |
| `readFile(path)` | `Uint8Array`, a copy (and `writeFile` copies its input) |
| `list(path = '/workspace')` | `{ name, type: 'file' \| 'directory' \| 'symlink', size, target? }[]`, by name; a symlink's `size` is its target's UTF-8 length (`lstat`), `target` its text |
| `remove(path)` | a file or a directory tree |
| `exec(path, options?)` | `node <path> [args]` in `/workspace`: `runCode`'s options plus `args` (strings) and `signal`; `env`, `cwd`, `stdin` are `NotImplementedError('isolate-host.sandbox-exec-<option>')`. The path is one file, never a shell command |
| `snapshot()` | the files as bytes (ADR-0567), taken between operations; over a template `NotImplementedError('isolate-host.sandbox-template-snapshot')` |
| `destroy()` | every operation whose promise has not settled yet (a run, a host op) and everything after reject `ERR_ISOLATE_HOST_SANDBOX_DESTROYED`; the state is dropped; resolves once no isolate of the sandbox runs (whenever it is called, also in the microtasks around a run's result) |

Cancel with an `AbortSignal`: `exec(path, { signal })`, and `{ signal }` as the last argument of
`writeFile`, `readFile`, `list`, `remove`, `snapshot`. Aborted before the operation starts (at the
call or while it waits its turn), it rejects at once with Node's `AbortError` (`name:
'AbortError'`, `code: 'ABORT_ERR'`, `cause`: `signal.reason`) and never takes effect; later
operations keep their order. A run aborted before `exec` has settled rejects the same way: its
isolate is disposed as at a deadline and the files are those of before the run (row below); the
sandbox stays usable. A host op once started completes. An abort after the operation settled
does nothing. `destroy()` wins: an operation not settled when it is called rejects
`ERR_ISOLATE_HOST_SANDBOX_DESTROYED` whatever its signal does — also one called with an already
aborted signal, when `destroy()` follows in the same tick: its `AbortError` comes a microtask
after the call, as with Node's `events.addAbortListener` and `execFile` (`fs.promises.readFile`
rejects at once), so it is not settled yet (it never runs). The signal is checked and
listened to as Node's own APIs do (`events.addAbortListener`): a value Node refuses is refused
with Node's error, a value your signal's own member throws is the rejection as it is, and your
own `abort` listener calling `stopImmediatePropagation()` does not stop the cancel.

Operations on one sandbox take effect one at a time, in call order, also when
you do not await them; sandboxes do not wait for each other. A run's
`timeoutMs` counts from when it starts, after earlier operations, and covers
encoding the state on your event loop (about one snapshot of the whole state:
~40 ms at 56 MB, table below), the worker's restore, the run and the capture.
Outside it, also on your event loop: decoding the run's state after it, about
one restore of the whole state. The state
travels to the worker as its own bytes, before the request's JSON line (the wire of
ADR-0563 §3): no text encoding either way.

Every host op that writes measures the state cap by encoding the whole state
once, so its cost follows the state's size, not the op's (over a template it counts the state, never encodes it: §Sandbox template). Measured (M3 Pro,
built package, machine load ~10 on 12 cores), one `writeFile` / one state
intake after a run: 1 MB state 1 / 2 ms; 16 MB 19 / 19 ms; 56 MB near the cap
69 / 67 ms; the densest state the default cap admits (119 472 empty
directories) 114 / 139 ms; the deepest (a 1 153-level chain) 93 / 113 ms;
100 one-byte writes near the cap ~6.6 s; 88 000 empty files: `createSandbox` from their snapshot 212 ms, one `writeFile` 137 ms, one `exec` 775 ms (load ~20). `list` and `remove` stay under 5 ms.
The worst host op and the worst intake are of one order.

Every error the sandbox API throws or rejects with names only sandbox paths, and its
`stack` is its first line only (no frame or path of your process). `stateRefused` codes are
chosen by the worker or your process from what they measured, never from the guest's text.

`exec` returns `runCode`'s result, plus `stateRefused` when the run ended on
its own but its files were not kept. What survives a run:

| the run | the files after it |
|---|---|
| exits (any code, `process.exit`, an uncaught throw or rejection) | as the run left them — work the realm still runs before the run's status is out included (compat Sandbox row "A run's lifecycle and exit status"); a guest that replaced intrinsics the capture uses can leave another tree (compat Sandbox row "The guest's realm while its state is captured") |
| `termination: 'timeout'` or `'memory'`, or aborted by its `signal` (`exec` rejects `AbortError`) | as before the run: a killed run's writes are rolled back (Node keeps them) |
| its worker lost (rerun once, alone; then `ERR_ISOLATE_HOST_WORKER_LOST`) | as before the run; the rerun starts from the same files |
| its state could not be sent whole (a throw while writing it to the worker, e.g. out of memory, or a write the worker's stdin refuses after the request's first write called back done): `exec` rejects with that error (a rerun's: `ERR_ISOLATE_HOST_WORKER_LOST` naming it), no rerun — also when the request had already reached the worker whole, in a `writev` batch with later requests that then failed: its run ends with the worker; that worker ends, its other calls rerun (among them a refused request whose first write did not call back done, also one whose head went in a `writev` batch that then failed counts as not sent and reruns — safe, its line never completes and the worker is killed) | as before the run |
| `stateRefused` (`ERR_FS_SNAPSHOT_TOO_LARGE`: the run's files are over `maxFsBytes` (write fewer or smaller files, or raise `maxFsBytes` with `memoryLimitMb`); `ERR_ISOLATE_HOST_SANDBOX_CAPTURE`: the end state could not be captured — most often the files did not fit the run's isolate memory (same remedies), else the run hit the `import()` gap or broke its own capture (rewrite that code); another `ERR_FS_SNAPSHOT_*`: the consumer's codec refused the bytes; `ERR_ISOLATE_HOST_SANDBOX_RESTORE`: the files did not fit the run's isolate or its worker, no guest code ran, `exitCode: null`; an isolate too small for the runtime itself is `termination: 'memory'`, as for `runCode`) | as before the run |

Each run is a fresh isolate, like a new `node` process: only files carry over.

The file runs as `node <path>` of Node v24.16.0: CommonJS or an ES module (`.mjs`, `"type":
"module"`, ESM syntax in a typeless `.js`) with `import`, `import()`, top-level `await`,
`import.meta` and `require(esm)`. A top-level `await` that never settles runs until `timeoutMs`
(Node exits 13); one whose only pending work is an unref'd timer (`setTimeout(…).unref()`,
`AbortSignal.timeout`, `timers/promises` with `ref: false`) runs on and exits 0 where Node stops
with 13. `data:` and `.wasm` imports and loader hooks (`module.register`) throw named
errors; where module loading differs from Node: compat `isolate-host.md`, `modules.md`.
**`exitCode: 0` with `stateRefused` means the run's writes were lost.** Check
`stateRefused` before you trust the files.

An unknown option name of `createSandbox`, `exec` or a host op is refused
(`ERR_INVALID_ARG_VALUE`), so a typo never leaves a limit unapplied. Every
input — paths, `args`, options, bytes (`writeFile`, `createSandbox({ snapshot })`)
— is read and copied at the call, even when the operation waits behind a run:
a later change to your array or object does not reach it.

Memory in your process. Between operations a sandbox holds no process and no
isolate, only its files — rifty's in-memory FS: about their size, plus ~400
bytes per entry (88 000 empty files, a 6.6 MiB snapshot, hold 37 MiB). During
an `exec` your process holds, for that run, the encoded state (also what is queued
to the worker), the run's end state and the new FS beside the old one. Peak (heap +
ArrayBuffers over the idle level) is at most 5 × S + 16 MiB per concurrent run
for a state of S — an upper bound over every measurement so far (S = 56 MB: 212
and 255 MiB for one run, 884–925 MiB for four at once; 16 MB: 88 / 276 MiB), not
a mean. Size your service's cgroup for the idle sandboxes' files plus 5 × S + 16
MiB per concurrent run, beside the workers' bound above. All of it is
bounded by `maxFsBytes` (over a template, by its cap: §Sandbox template). A run that timed out keeps your process alive until its isolate
has stopped, so `destroy` can wait for it. That wait is bounded: an isolate still running
1 s after its run's result (a builtin that ignores termination, or a broken worker that
never reports it stopped) retires its worker, which ends once its other calls have
settled (each within its own `timeoutMs` + 1 s). A sandbox you drop is ordinary garbage; the number of
live sandboxes is yours to cap.

Cost (M3 Pro, Node 24.16.0, medians, built package): `createSandbox` 0.01 ms; a warm
`exec` 17 ms with one small file, 21 ms with 66 files (~180 KiB), 265 ms with a 20 MiB
file (its state goes to the run and back as bytes); `writeFile` 10 KiB 0.14 ms on a small
sandbox, 24 ms on a 20 MiB one (each host write checks the state cap by measuring a snapshot);
an idle sandbox ~1.6 KiB plus its files.

If your result type has `exitCode: number`, map a killed run yourself from
`termination` (`exitCode: null` is never a guest's status).

## Sandbox template: libraries from a dependency artifact

Not in the published `0.1.0-draft.1` (`@next`): the next hand draft (CHANGELOG «Unreleased»). A `v*` tag does not publish this package yet ([publishing](../../docs/public/publishing.md#isolate-packages-manual-draft-channel-not-in-the-tag)).

The libraries your agent's code `require`s come prebuilt: in CI, `produceDependencySnapshot`
(`@riftydev/workbench`, runs in plain Node ≥ 24 from the published package) turns your
`package.json` + lock into an artifact; the host registers it once and starts every sandbox over
it. No network and no npm in the guest.

```js
// CI: node build-template.mjs  →  template.tar.gz  (rifty's tests run this step through the
// workspace producer, not this file; the published package in plain Node: library probe, PR #430)
import { readFileSync, writeFileSync } from 'node:fs';
import { produceDependencySnapshot } from '@riftydev/workbench';
const { archive } = await produceDependencySnapshot({
  templateId: 'documents',
  packageJsonText: readFileSync('package.json', 'utf8'), // pptxgenjs, pdf-lib, docx, exceljs
  packageLockText: readFileSync('package-lock.json', 'utf8'),
  registryUrl: process.env.NPM_REGISTRY, // the registry the lock resolves on
  profile: 'frozen', // or 'replay'; encoding: 'gzip' (default) or 'br'
});
writeFileSync('template.tar.gz', archive);
```

```js
// The service, once at start:
import { readFileSync } from 'node:fs';
import { createSandbox, registerTemplate } from '@riftydev/isolate-host';
const template = await registerTemplate(readFileSync('template.tar.gz')); // { id, version }

// Per agent turn:
const sandbox = await createSandbox({ template }); // the defaults hold
await sandbox.writeFile('main.js', `
  const { PDFDocument } = require('pdf-lib');
  require('docx'); require('pptxgenjs'); require('exceljs');
  PDFDocument.create().then(async (d) => {
    d.addPage();
    require('fs').writeFileSync(process.argv[2], await d.save());
  });
`);
const r = await sandbox.exec('main.js', { args: ['out.pdf'] });
if (r.exitCode !== 0 || r.stateRefused) throw new Error(r.stderr || r.stateRefused);
const pdf = await sandbox.readFile('out.pdf');
await sandbox.destroy();
```

- **What the guest sees.** The artifact's `payload/node_modules` at `/node_modules`, byte for byte,
  with the tar's file times (the producer writes 0: the epoch — all four times; `tar -x` would give
  the extraction time for atime and ctime), and nothing else of it: no `rifty/*`, no `package.json` or lock. `require('<lib>')` from
  `/workspace/main.js` resolves into it as Node's resolution does (`/workspace/node_modules`, then
  `/node_modules`).
- **Writable, one layer.** The template is decoded once into one immutable layer, shared by every
  sandbox over it and never written (ADR-0572); a sandbox holds only what differs. Writable: a change or deletion under `/node_modules`, by
  the run or by a host op, is that sandbox's alone, seen by its later runs; no other sandbox and no
  later sandbox sees it. A killed run's writes there roll back like any other. A read-only mode is
  not there (backlog `distribution/isolate-host-sandbox-template-read-only`): an option for it is
  refused like any unknown option (`ERR_INVALID_ARG_VALUE`).
- **Identity.** `{ id, version }` = the manifest's `templateId` and the producer's `snapshotId`
  (`sha256:` of the decoded tar — the same for the gzip and the br of one tar). Rebuilding the
  artifact with another lock gives another `version`.
- **Intake.** `registerTemplate(bytes)` or `createSandbox({ template: bytes })` accepts gzip or br,
  profile `replay` or `frozen`, and decodes an artifact once per process, concurrent calls included
  (the same bytes again cost a sha256 of them); your buffer is read at the call. The artifact is
  your CI's output, trusted input: no decompression bound beyond Node's own. The decode is
  synchronous: your event loop waits for it — the four libraries: the row `registerTemplate`, first
  (below); a template of 12 000 levels (one file under a chain, a tar without directory entries)
  about 3 s (2026-12-07, i5-13600KF; watched daily by `scripts/measure-edges.mjs`); the same chain
  with an entry per directory costs the cube of its depth at intake (2 000 levels: 5 s). A chain
  costs the square of its depth: its pack holds each entry's whole path, its budget charges each
  entry's depth and path (12 000 levels: a 276 MiB pack, a 6.7 GiB budget); no depth or size
  ceiling is declared (backlog `distribution/isolate-host-template-pack-quadratic-in-depth`). br carries no
  checksum: a corrupted br artifact is refused or registers under another `version` — compare it
  with the producer's `snapshotId`. A registered template is kept for the process's life (there is no unregister;
  each distinct artifact holds ~1× its encoded state). A broken, truncated or unsupported artifact
  rejects `ERR_ISOLATE_HOST_TEMPLATE_ARTIFACT` (the reason in its message), an identity never
  registered `ERR_ISOLATE_HOST_TEMPLATE_UNKNOWN` — before any sandbox exists.
- **Limits.** Nothing changed for you with the layer: `maxFsBytes` (default 64 MiB) bounds the
  sandbox's own files as without a template — the template's budget is added on top of it, the default
  holds, the refusals name your number — and a call is accepted or refused exactly where a sandbox holding
  the same files is (`template-generated.test.ts`). So removing or replacing template files frees
  their room, as before: at `maxFsBytes` 16 MiB over a 20 MiB template 15 files of 1 MiB fit, 35 after the
  template is removed, 20 template files replaced 1:1 fit, and a run that removes it and writes 30 MiB is kept (measured the same on both builds by the
  review of PR #517). What is carried is less: a run's state holds your files and a row per untouched entry of the directories
  you changed. Each run's isolate holds the template once (its bytes and index)
  beside your files; over a template a run's default `memoryLimitMb` is max(256, 3 × (your
  `maxFsBytes` + the template's budget) + 32 MiB), ≈ 503 MiB for the four libraries at the default —
  so your guest has more of it: 0 of 500 runs lost (five files, 100 each, linux-x64), the smallest limit
  one run passes with 96–112 MiB (a bisection, not a reliable limit; 2026-12-09, two runs each of main `0295d0daa` and Node's young generation
  per isolate (§What the guest gets): empty 96, pdf and pptx 104, xlsx 112 on both, docx 108 → 112). The workers' RSS ceiling follows
  the limits (B + 3 × the sum of the live runs' `memoryLimitMb`, §API): 1 765 MiB + H for one run at 503,
  6 292 MiB + H + Q + S for a full worker of four, a retired one 256 + 3 × (4 + 4) × 503 =
  12 328 MiB + H + Q + S (H: 84 MiB for these libraries; Q: what is being received, the template once per
  worker, your state, and a multiple of its line: §API); measured worker RSS (the runs' peaks, 2026-12-09, four pairs, load ~12) 364–401 MiB for one
  run (main `0295d0daa`: 351–388), 801–870 MiB for one worker with four (752–786).
- **Not kept.** `snapshot()` of a sandbox over a template and `createSandbox({ template, snapshot })`
  throw `NotImplementedError('isolate-host.sandbox-template-snapshot')`: a turn's sandbox is
  destroyed, the host keeps the files it took.

What it costs: an `exec` carries and restores what the sandbox holds of its own; the template goes to
a worker once (its first run over it) and into each run's isolate as one copy; a host op touches the
layer lazily. Measured on linux-x64 (WSL2, i5-13600KF, 20 threads, 27 GB, Node 24.16.0, isolated-vm 7.0.2;
the four libraries' `frozen` gzip artifact, 18.9 MiB), every run under a machine lock, its hold started at load1 ≤ 3 (the reference names them)
(`docs/backlog/distribution/reference/isolate-host-template-layer/`: raw runs, scripts, rules). Paired,
before = main `851b2c8b8` (PR #504), after = this layer, the two builds alternating, 13 / 14 / 14 / 5 of
14 / 14 / 14 / 6 pairs kept; a difference is before − after, median [min…max]:

| | before | after | before − after |
|---|---|---|---|
| warm `exec`, empty file | 1 264 ms | 93 | 1 167 [1 125…1 216] ms |
| pdf | 1 586 ms | 421 | 1 165 [794…1 392] ms |
| xlsx | 1 999 ms | 826 | 1 173 [1 130…1 356] ms |
| pdf, 8 at once, per `exec` | 4 742 ms | 729 | 4 003 [3 471…4 333] ms |
| your process's CPU per `exec`, empty / pdf / xlsx / pdf 8 at once | 1 015 / 1 088 / 1 115 / 975 ms | 4 / 9 / 14 / 10 | 1 011 / 1 078 / 1 102 / 966 ms |
| your process's peak over idle, empty / pdf / xlsx / pdf 8 at once | 147 / 148 / 147 / 602 MiB | 0 / 0 / 0 / 0 | |
| workers' peak RSS, empty / pdf / xlsx / pdf 8 at once (sum) | 611 / 696 / 635 / 3 496 MiB | 337 / 346 / 396 / 1 404 | |
| workers spawned, 13 / 14 / 14 / 40 execs | 13 / 14 / 14 / 10 | 0 / 1 / 0 / 7 | |

The after column's workers' peak RSS, re-run 2026-12-09 (the same `pair.mjs`, one hold at load 11.6–12.8, so no pair passes
its keep rule; 4 / 4 / 4 / 3 pairs, RSS as measured): main `0295d0daa` 351–352 / 361–369 / 377–388 / 1 475–1 502 MiB, with
Node's young generation per isolate (§What the guest gets) 364–366 / 378–386 / 389–401 / 1 594–1 626; workers spawned equal
(1 / 0 / 0 / 5 of each side). `exec` time, paired (with − without), median [min…max]: −15 [−23…1] / 28 [−141…72] /
−36 [−129…33] / 106 [82…716] ms — within this load's noise.

On the layer alone (not paired): `exec` of a new worker (spawn, the template received, a cold compile)
376 / 712 / 1 108 ms empty / pdf / xlsx alone, 919 [868…978] ms pdf 8 at once; docx / pptx warm 366 / 364;
`registerTemplate` 649 / 12 ms (first / the same bytes);
`createSandbox({ template })` 0.02 ms; an idle sandbox 14 KiB (after a `list` of everything 3.6 MiB, after the next
run 0.24 MiB); host `writeFile` 10 KiB 0.07 ms (into `pdf-lib` 0.38), `list('/node_modules')` 0.02 ms.
A worker keeps its templates: one worker served 120 empty runs in a row, two 120 pdf runs (the second from run 103), two 80 xlsx runs
(from run 17). Re-run 2026-12-09 (main `0295d0daa` and Node's young generation per isolate, interleaved in one
machine-lock hold, load 9–17, 4 series each): 120 empty and 120 pdf runs still on one worker (its RSS after a run up to
240–247 / 320–327 MiB on main, 257–260 / 327–337 with it); 80 xlsx runs: main's worker retires once (from run 50–56), with
Node's young generation twice (from runs 28–36 and 56–65). At 8 at once (two workers of 4) a worker retires over 256 MiB after 21 of 32
rounds of four, so one or both workers of a round are new: 513–569 ms on a kept worker, 865–984 on a new; 729 is that mixture (backlog `distribution/isolate-host-worker-retires-after-each-template-run`).
The bound that stands (ADR-0572): a host op's cost and an idle sandbox's memory grow with the template entries touched since
the last run and those of every directory you changed. At the worst, all 8 748 entries: a walk 43 ms and 3.6 MiB; a file written into each
of 789 directories (2.3 s, 5 ms each at the last of them): the next host write ~8 ms, an empty `exec` 236–247 ms (trigger: backlog
`distribution/isolate-host-template-layer-touched-entries`).

The numbers before the layer, kept for macOS and arm64, which are not re-measured on it (x64 here is also main `d57f31f18`, whose requests carried the state as base64):

Every `exec` restored and captured the whole state, the template's ~88 MB included, and every host write encoded it. Measured with
`node --expose-gc scripts/measure-template.mjs <artifact>` (`--concurrent N`, `--repeat N --limits
…`; public API only, every option at its default) on the four libraries' `frozen` gzip artifact
(pptxgenjs 4.0.1, pdf-lib 1.17.1, docx 9.15.3, exceljs 4.4.0; 8 753 tar entries), Node 24.16.0,
medians. macOS (2026-11-25): M3 Pro, 12 cores, load ~2–5. Linux arm64 (2026-11-25): a colima VM
container (`node:24.16.0-bookworm`, 4 CPUs, 7 GiB) on the same Mac. **Linux x64 (2026-11-29): a VM —
WSL2 on an i5-13600KF (20 threads), 27 GB, shared with other work; main `d57f31f18` (with #472, not
#485/#486, nor main merged later (#483, #487, …)), isolated-vm 7.0.2; a run is kept only if it started at load1 ≤ 3 under a machine lock
and the rest of the machine used ≤ 2.0 cores meanwhile** (method, raw outputs, the probe and the
split below: `docs/backlog/distribution/reference/isolate-host-exec-phases/`). x64 timed rows:
median [min–p95–max] over n samples (an even n: the upper of the two middle values). macOS and arm64 rows: medians of 3–7, not re-measured since;
their concurrent rows were taken with the script's old `ps` sampler, which forked from the measured
process every ≥ 50 ms (PR #500 review: on x64 it added ~2 s at 8 at once) — read them as upper
bounds:

| | macOS | Linux (arm64 VM) | Linux x64 (WSL2) |
|---|---|---|---|
| artifact | 18.9 MiB | | 18.9 MiB |
| `registerTemplate`, first / the same bytes again | 377 / 7 ms | 970 / 9 ms | 788 and 791 / 12 ms (2 processes) |
| the template's budget (on top of `maxFsBytes`) | 97 433 506 (92.9 MiB) | | |
| `createSandbox({ template })` | 91 ms | 147 ms | 154 [146–178–178] / 154 [144–179–179] ms, n 15 each, two processes |
| an idle sandbox in your process (heap + ArrayBuffers) | 86 MiB | 86 MiB | 86.3 MiB |
| host `writeFile` 10 KiB / `list('/node_modules')` | 113 / 0.03 ms | 148 / 0.04 ms | 168 [162–181] and 170 [165–188] / 0.03 ms, n 15 each |
| warm `exec`: empty file / pdf / docx / pptx / xlsx generator | 596 / 763 / 757 / 880 / 1 007 ms | 1 405 / 1 201 / 2 041 / 1 224 / 1 403 ms | 1 646 / 1 967 / 1 927 / 1 923 / 2 345 and 1 729 / 2 086 / 2 069 / 2 044 / 2 500 ms, n 15 each, two processes (rest of the machine 0.6 / 1.4 cores), p95 1 740 / 2 008 / 1 962 / 2 071 / 2 474 in the first; other passes discarded by the rule (rest 2.1–3.7, load rose to 11.8) |
| your process during one `exec` (pdf): peak over idle / longest event-loop stall | 406 MiB / 80 ms | 157 MiB / 122 ms | 129–196 MiB / 214–271 ms (two processes) |
| 4 sandboxes running pdf at once, 10 rounds: `exec` median / max, workers' RSS peak | 1 657 / 1 999 ms, 2.4 GiB | 2 638 / 3 235 ms, 2.3 GiB | 3 789 [3 072–4 559–5 056] ms, n 40; workers 2.4 GiB, your process 1.4 GiB |
| 8 at once: the same | 2 931 / 3 551 ms, 4.3 GiB | 6 000 / 8 039 ms, 2.9 GiB | 5 972 [4 520–7 065–7 436] ms, n 80; workers 4.5 GiB, your process 2.2 GiB. Other kept runs, n 40: 6 167, 5 689, 6 086, 6 284; without RSS sampling 5 635, 5 528 |
| pdf alone, the same script (15 rounds), the seven kept runs | | | 1 948–2 148 ms: without RSS sampling 1 989, 1 948; with it 1 962, 1 958, 2 069, 2 015 and 2 148 [1 959–2 324–2 324] |
| 4 / 8 at once running xlsx | | | 4 490 [3 671–5 043–5 172] ms, n 40 / 6 827 [5 067–8 089–8 398] ms, n 80; workers 2.1 / 4.2 GiB, your process 1.3 / 2.2 GiB |
| reruns (`poolReruns()`) / lost, every concurrent run of this column | | | 0 / 0 |
| your process's main thread: CPU per `exec` / event loop busy, alone; 4 at once; 8 at once | | | 0.65–0.74 s / 33–35 %; 0.59–0.60 s / 49–56 %; 0.57–0.63 s / 64–71 % |
| smallest `memoryLimitMb` one run passes with (4 MiB steps): empty / pdf / docx / pptx / xlsx | 212 / 216 / 224 / 220 / 220 | 188 / 196 / 196 / 200 / 200 | 188 / 196 / 196 / 196 / 200 (one bisection) |
| runs that lost their files, 100 each: at the default `memoryLimitMb`, empty / pdf / docx / pptx / xlsx | 0 / 0 / 0 / 0 / 0 | not run | not run (none lost in any concurrent run above) |
| the same, empty / pdf / xlsx, at 224 / 256 (two series) / 320 / 384 | 0 / pdf 5, then 0 / 0 / 0 | not run | not run |

On that main, Linux x64, each `exec` cost your process's thread ~0.6–0.7 s of CPU (encoding the 87.5 MB
state, writing it as base64, reading the end state back off the pipe, decoding it). The same 8 pdf
runs at once from 1 / 2 / 4 / 8 consumer processes: 5 860–6 114 / 4 319–4 431 / 3 241–3 390 /
3 159–3 239 ms (two runs each; alone ~2.0 s) — of the ~4 s that 8 at once add, ~1.6 s (1.4–1.8) goes with
splitting your process in two (its thread's work, and its heap, GC and spawn cost), ~1.2 s remains with nothing shared but the machine, and
~1.1 s (2 → 4) changes the calls per process and per worker together: not separated. Every `exec` landed on a newly spawned worker, which compiled the guest bundle cold
(~110 ms; backlog `distribution/isolate-host-worker-retires-after-each-template-run`).

That column is main `d57f31f18`, whose requests carried the state as base64. Since PR #504 they carry its bytes.
Paired on this machine, two builds alternating (14 of 14 / 14 of 14 / 6 of 6 pairs kept; a difference is before − after,
median [min…max]): an empty `exec` 372 [289…636] ms, pdf alone 403 [201…501], pdf 8 at once 1 592 [1 235…2 377] per `exec`;
consumer CPU per `exec` 296 / 295 / 281 ms; consumer peak RSS 8 at once 195 [171…233] MiB (alone: not claimed). Method,
raw runs and the removed phases: `docs/backlog/distribution/reference/isolate-host-byte-frame/`. The layer's rows are above.

Under concurrency some runs ran twice (all complete; `poolReruns()` counts them): the external
review of PR #460 counted ~12 % reruns at 4–8 runs at once on macOS, from two causes, so `exec`
latency there was up to twice a lone one's (compat Sandbox row «Concurrent runs over a template»):
the RSS watchdog losing a worker for what finished runs left resident — changed since (ADR-0563
Corrections 2026-11-29), carried by `tests/pool-admission.test.ts` on the real worker and pool, not
re-measured on macOS — and an `ENOBUFS` writing states to a worker, then swallowed (since: every
stdin write is bytes, and a refused one ends the worker with its failure named, compat row «A
request the worker's stdin refuses»). linux-x64 (WSL2, 20 CPUs, load 3–6,
`--rounds 20`, PR #488, 2026-11-29): 0 reruns of 160 at 8 at once and of 80 at 4, before the change
and after it; `exec` median 7.6 / 5.2 s (with the `ps` sampler); this table's x64 column: 0 reruns. Your process during 8 runs at once: 3.8–4.7 GiB on macOS (same review).

Deferred, so these numbers fall later without a change to this API: a live isolate
per agent turn (`distribution/isolate-host-sandbox-live-isolate-per-turn` — that one would change
what `memoryLimitMb` per `exec` bounds), lazy template reads
(`distribution/isolate-host-sandbox-template-lazy-read`).

## What the guest gets

The guest gets rifty's Node environment, which is not real Node: `require`,
`fs` over an in-memory filesystem (`runCode`: the empty directories `/workspace`,
the cwd, and `/tmp`, rifty's `os.tmpdir()`; a sandbox run: the sandbox's files),
`Buffer`, `process`, timers, `console`, the builtin modules as globals for
`runCode` only (`path`, `fs`, …, as `node -e` provides; a file run has none, as
`node <file>`), `TextEncoder`/`TextDecoder` (Node v24.16.0's `encoding.js`, ADR-0577: utf-8 and
the 33 encodings where Node equals WHATWG; big5, euc-jp, iso-2022-jp, shift_jis, euc-kr throw
`NotImplementedError` at construction),
`atob`/`btoa`, `crypto.getRandomValues`/`randomUUID` and `performance.now`, and `node:zlib`'s deflate family
(Node v24.16.0's own `lib/zlib.js` over a wasm build of Node's `deps/zlib`, ADR-0573: Node's bytes),
`URL`/`URLSearchParams` (Node v24.16.0's own `internal/url` over a wasm build of Node's `deps/ada`,
ADR-0590: Node's parsing, setters and errors; the engine starts at the first parse; `URL.createObjectURL`
throws `NotImplementedError`: no blob URL store).
Parity with `node -e` on Node 24 is tested on a corpus of model-style
snippets (`tests/parity.test.ts`).

Not available. Each of these throws `NotImplementedError` naming the API:

- network: `fetch`, `WebSocket`, any network use of `node:http`/`https`/`net`
  (they load with Node's shape; a request, server, socket or an Agent's pool
  throws when used), `node:tls`/`dgram`/`http2`;
- `structuredClone`, web streams,
  `AbortController`/`AbortSignal`, `Event`/`EventTarget`/`CustomEvent`,
  `Blob`/`File`, `Request`/`Response`/`Headers`/`FormData`,
  `MessageChannel`/`MessagePort`/`BroadcastChannel`, the other web-stream,
  `Performance*`, `Crypto*` and event classes, `URLPattern`, `navigator.locks`,
  `crypto.subtle`, `performance.mark`/`measure`/`nodeTiming`/…. Static members of these (`AbortSignal.timeout`,
  …) are missing and give a plain `TypeError`;
- ESM syntax in the code (`import … from`, top-level `await`). Node runs such
  input as a module; this host evaluates CommonJS only, so use `require()`.
  `import()` ends the run: its named error goes to stderr and the run exits 1,
  whatever the code does with the returned promise (a `.catch` cannot keep the
  run alive). Use `require()`.
- `child_process`, `worker_threads`, and `zlib`'s brotli and zstd: `NotImplementedError` at use, not at require.

Known differences:

- `console.log`/`util.inspect` formatting is simpler than Node's: no line
  breaking or grouping of long arrays and objects, typed arrays print as
  objects, default depth is 3.
- An uncaught error that is not a `throw` statement (e.g. `undefined.x`)
  prints without Node's `[eval]:1` source header.
- An unhandled rejection fails at rifty's next event-loop check, not at once: a
  `.catch` attached from a later timer may still run first. A rejection whose
  handler comes from a timer or immediate already due, or that is chained after
  an `fs.promises` call, can go unreported (exit 0; Node exits 1).
- An unhandled rejection is lost when a GC an allocation triggers collects its promise before the
  task ends (isolated-vm keeps it by weak handle,
  https://github.com/laverdet/isolated-vm/issues/589): `Promise.reject(err)`
  or an un-awaited `async` call followed, in the same turn, by more allocation than the isolate's
  young generation has left (from a limit of 128 each isolate gets Node's 16 MiB semi-spaces: past about 8 MiB from a
  fresh start; below 128 isolated-vm's, about 1 MiB or less; a smaller window in about window ÷ 16 MiB
  of programs, by the heap's phase — a program whose prior work puts its turn on a young GC loses it every run) gives `exitCode: 0` and an empty stderr where Node exits 1. Nothing in the result
  tells it from a clean exit, and an `unhandledRejection` listener does not
  fire. In guest code, handle every promise: end each chain and the async
  entry point with `.catch((e) => { console.error(e); process.exitCode = 1 })`.
- Work already queued when `process.exit()` runs (another microtask, a timer
  already due) still runs: its output is dropped and the status is the exit's,
  but it takes its time: an endless one ends the call as `timeout`, one that
  allocates past the heap limit as `termination: 'memory'`.
- An `unref()`'d timer may still fire during the few ms the run takes to
  confirm its loop is idle.
- An `unhandledRejection` listener receives a copy of the reason, and
  `promise` is `undefined`. A non-`Error` reason arrives as a generic `Error`.
- Identity is rifty's: `process.version`, `os.platform()`, `process.cwd()`,
  `process.argv`. `process.env` is empty. There is no stdin.

Matrix: `docs/public/compat/isolate-host.md`.

To run the same guest in an isolate you create yourself (your own isolated-vm,
your own topology), use `@riftydev/isolate-guest` (unstable, ADR-0558). The
guarantees on this page do not carry over to it.

## Security: what this does and does not protect

Tested:

- a guest cannot make `runCode` report a failure of the host's own, and
  cannot hang the call past `timeoutMs` + 1 s. One exception is outside the
  isolate: something can kill a worker, such as your cgroup's OOM-killer
  (which a guest can provoke by allocating). Each call on it then reruns once,
  alone, and a loss of that worker rejects it with
  `ERR_ISOLATE_HOST_WORKER_LOST`; a run that started a host function is not rerun
  (`ERR_ISOLATE_HOST_FUNCTION_CALLED`);
- a guest that does not escape changes another call's result only by
  delaying it. Memory blow-ups, hangs, `Atomics.wait`, builtins that ignore
  termination, and output or timer floods were tested next to 3 concurrent
  calls on one worker. A call whose deadline the delay outlives ends as
  `timeout`, or as `ERR_ISOLATE_HOST_WORKER_LOST` after its worker was lost;
- a guest can change its own result. It can forge its exit status (throw a
  `RIFTY_PROCESS_EXIT` lookalike, rewrite a caught exit signal) or replace JS
  intrinsics rifty's runtime uses. Either way its stdout, stderr and exit code
  can differ from Node's, and a failing program can read as exit 0 (compat
  ⚠️). That is a fidelity gap of its own run, not a way out of the isolate;

- the guest sees none of your process's globals or env;
- the guest gets no Node primitive or isolated-vm handle;
- the guest has no network. It reaches outside only through the host functions you give a run
  (§Host functions): they run in your process with your authority, so what one does for a guest —
  its value checked, its rate, its allow-list — is yours to bound;
- a guest's value reaches your function as fresh plain data of your realm: no getter or Proxy
  trap of the guest runs in your process (values are encoded in the guest and decoded by your
  process as hostile input), and nothing of your function's error but its message and `code`
  reaches the guest;
- limits end the guilty call or its worker, never your process.

Workers start with an empty environment. A worker is treated as hostile: it
reports through length-framed binary frames on a pipe that your process parses
itself. Each frame names its call, and a frame for a call that is not in
flight on that worker is a violation; a host call is judged against its run (its functions,
its next id, 64 and 32 MiB in flight, the codec's format) before anything starts, and one for a
run already settled starts nothing. What your process keeps is bounded by the output cap
(about 2× the cap while a frame is in flight) and, for a run with host functions, by the values
its calls in flight decode to (§Host functions: up to about 0.6 GiB and seconds of your event loop
for 32 MiB encoded). Transient RSS can reach several
times the cap: ~6.5× for one cap-sized frame, ~100 MiB for a flood of tiny
frames at the default 1 MiB cap. A malformed or
out-of-protocol frame kills the worker, and its calls reject with
`isolate-host child protocol violation: …`.

Not protected:

- **An isolate escape.** A V8 or isolated-vm bug can give the guest code
  execution as the worker's OS user, inside a process that hosts other calls'
  guests, now and later. Escaped code can read and change their code, data and
  output, read your process's environment (`/proc/<ppid>/environ`), the
  filesystem and the network. It can also call the host functions of every run with functions on
  its worker (one: such a run is alone on it) with any value the codec admits, up to 64 at once.
  The empty worker env only stops a leak through a rifty bug. **You must put the workers behind your own boundary:** a separate
  uid, a sandbox or container, an RSS cgroup, no secrets reachable by that
  user. Keep V8 up to date: upgrade Node point releases that patch V8.
- **Side channels between isolates of one worker** are an open class.
  By default `SharedArrayBuffer` and `Atomics` exist in the guest (no second thread, no
  memory shared with other isolates). `performance.now()` resolves to ~3 µs.
  Tenants that must not share a process need separate consumer processes.
- **Repeated attacks.** A guest can repeat any attack in new calls without
  bound. Limit the call rate per source yourself.

What a worker shares between its calls, and what bounds each part
(ADR-0563 §7):

| Shared | Bound |
|---|---|
| Process memory, in or out of the isolate heaps (wasm, resizable buffers, ICU, timers) | each call's isolate heap limit; the worker's RSS ceiling (B + 3 × the calls' limits, never lowered while it is busy: §API) kills it, and each call reruns alone, where an exhaustion is its own `memory`; an idle worker above 256 MiB is replaced |
| isolated-vm's thread pool (cores + 1 threads) | 4 calls per worker; an isolate still running 1 s after termination retires its worker, whose other calls finish there |
| The worker's event loop (guest writes, timers) | output capped per call; an interval re-arms only after its callback ran; requests are read linearly |
| CPU | the OS scheduler: delay only. On a 1–2 core machine the pool has fewer threads than a worker's 4 calls, so busy neighbours wait their turn |

## Cost

Each call builds a fresh isolate and loads a ~7 MB runtime bundle into it, on a
warm worker from a V8 code cache. N concurrent calls run in ⌈N/4⌉ workers.
There is no queue, so cap concurrency yourself. Reproduce with
`node scripts/measure.mjs` after `pnpm run build`. On an Apple M3 Pro, macOS,
Node v24.16.0 (darwin/arm64), at this commit:

```
first call (worker spawn, uncached compile): 127 ms
warm worker runCode('console.log(1)'): p50 13.1 ms, max 16.1 ms (20 sequential)
1 concurrent on one worker: 143 MiB peak worker RSS
2 concurrent on one worker: 165 MiB peak worker RSS
3 concurrent on one worker: 187 MiB peak worker RSS
4 concurrent on one worker: 211 MiB peak worker RSS
8 concurrent, cold (2 workers): 414 MiB peak total RSS, 658 ms wall
```

Node's young generation per isolate (16 MiB semi-spaces from a limit of 128, so a rejection's report survives more allocation: compat
«Unhandled rejection whose promise the GC collects»; what a limit admits: §API), 2026-12-09, linux-x64, `measure.mjs` with main `0295d0daa`
interleaved in one machine-lock hold, 4 runs each, load 10–17: worker RSS 1 / 2 / 3 / 4 concurrent 124–131 / 144–151 /
166–173 / 195–196 → 129 / 155 / 186 / 226–228 MiB, 8 cold 356 → 373–374 MiB. Its price in time: about +5–10 ms a call
(paired, with − without, load 6–7: empty `exec` +5.8 / +10.0 ms, `runCode` +4.8 / +6.2; at load 10–17 the warm p50 above
+1.3 to +4.5, once −2.2), the fresh isolate's larger young generation touched. Its price in workers: a worker holds more after its calls, so it retires
(over 256 MiB) sooner: 20 rounds of 4 allocating `runCode`s spawned 1 new worker on main in each of 4 runs, 2–3 with it (a later 5 pairs: 2–4);
back-to-back template runs: §Sandbox template. The absolute rows above are the earlier
quiet-machine ones (macOS, their date).

The same machine with a child process per call (ADR-0557, before this pool):
p50 137 ms per call; 8 concurrent calls peaked at 1118 MiB. Concurrent calls
sleep 500 ms. A guest's heap counts on top of this, up to `memoryLimitMb`.
Legacy `node:url` (ADR-0574, 2026-11-24, same machine): the bundle grew 47 706 B (gzip 11 147)
to 7 170 976 B (remeasured 2026-11-25, `836e9501a` + review-round-4 nits); a warm `runCode` of 1 000 `url.parse(…, true)` + `url.resolve` p50 19.3 ms
(31.4 ms before; an empty run 13.9 / 13.5 ms, 40 runs each).
Node's `TextDecoder`/`TextEncoder` (ADR-0577, 2026-11-26, same machine, on
main `d19d891b9` with Blob/File and `string_decoder`): `guest.js` 7 229 531 → 7 381 563 B (gzip -9
1 526 604 → 1 573 817, +47 213); warm `runCode('1')` medians, before the goal (`3d16cb7b8`) / main /
this, alternating triples, n = 200 each, three runs at load 4–6: 15.22 / 15.78 / 16.44,
15.53 / 15.99 / 16.66, 15.73 / 16.52 / 17.05 ms (p10–p90 of the first ~14.7–15.8 / 15.2–16.4 /
15.9–17.2) — this change +0.53 to +0.67, since the goal began +1.13 to +1.32 (main's share includes `string_decoder`, another goal's).
utf-8 medians of 9 (2026-11-25, base → this, ms): 20 000 × `new TextDecoder().decode(small)`
8.35 → 5.69, a reused decoder 3.80 → 3.33, 20 000 × small `Buffer#toString()` 6.27 → 5.29,
20 × 1 MiB `decode` 223 → 114, `toString` 221 → 114. First non-utf-8 decoder in an isolate:
windows-1252 0.7 ms (`single-byte.js` evaluates), utf-16le 2.0 ms, gb18030 4.3 ms (@exodus/bytes
and its table); the next ≤ 0.1 ms.
Node's `Blob`/`File` (ADR-0578, same machine): the bundle grew 41 655 B (`gzip -9` 10 408) to
7 223 180 B (2026-11-26, on main `c2250727d`); 2026-11-25, load ~13, warm `runCode('1')`, median of 40 with base and change
alternating, four runs: 15.0–17.3 → 15.3–17.6 ms (+0.27 to +0.72 ms). 200 000 parts `'ab'` →
`new Blob` + `text()`: 3.2 s (Node 0.3 s).
These are measurements, not promises.
Node's fs streams (ADR-0575 §3, unit 9-i, 2026-12-01, linux-x64, 20 cores, under the machine's lock, before → this, medians of 7, 3 and 150): a
sync call by descriptor checks that its file is still at its path, +0.6 µs: 200 000 × 16-byte `readSync` over one descriptor 0.75 → 1.38 µs
a call (1.8×, the worst realistic shape), `writeSync` into a 64 B file 2.41 → 3.08, `fstatSync` 0.65 → 1.29; an async `fs.read` (~105 µs) does not
show it. 30 000 writes of 100 B through a write stream 6.9 s → 24 ms, with `drain` 6.7 s → 80 ms; 10 MiB in 64 KiB chunks 221 → 296 ms, 50 MiB
7.9 → 8.4 s (then a write by descriptor copied the file; by range since 2026-12-09, ADR-0576 correction, not re-measured here). A batch's bytes are joined: 40 MiB unthrottled
needs `memoryLimitMb` 130 (128 before), the same with `drain` 89 (89). `guest.js` −25 KB; warm `runCode('1')` 35.4–35.7 → 35.6–36.3 ms.
On main 52651805a: `guest.js` 7 599 810 → 7 749 335 B with Node's stream core and fs streams (8c-i and 9-i); floors ×100, under the lock:
`runCode` 9: 0, 10 and 11: 100; `exec` 11 to 14: 100 (two CPUs: `exec` 11 83, 12 to 14 100).
`node:zlib` (Node's `lib/zlib.js` and the wasm engine, ADR-0573), 2026-12-06, linux-x64, under the lock, approximate: `guest.js`
7 750 554 → 7 886 425 B (+136 KB); floors ×20: `runCode` 9: 0, 10: 20 (unchanged); `exec` 11: 20 → 0, 12 and 13: 20; a
`gzipSync`/`gunzipSync` one-shot runs at `memoryLimitMb` 10 (engine memory is wasm, outside the heap limit; the RSS ceiling bounds it).
The engine compiles at the first call that needs it, about 9 ms (`gzipSync` of 1 byte; Node 0.8 ms), then about 0.2 ms (Node 0.05).
16 MiB of text, best of 3: `gzipSync` 27 MB/s (Node 34), `gunzipSync` 235 (Node 365), a `createGzip` stream in 64 KiB writes 23 (Node 31);
the bytes are Node's. An async write's work and its completion take two turns, as async `fs` (PR #586 review), 2026-12-06, two runs
each: `gzip` one-shot 23 → 19–22 MB/s (Node 32), `gunzip` one-shot 54–59 → 37–46 (Node 132–140), the `createGzip` stream 19–21 → 18–19 (Node 30);
`*Sync` unchanged. No thread pool: 500 concurrent `gzip` one-shots in an `exec` take about 0.5 s (Node 0.09), 1000 about 1.8 s, 3000 about 50 s
(every state alive at once; compat `isolate-host.md`), watched by `scripts/measure-edges.mjs`.
`process.stdout`/`stderr` as Node's core streams of a pipe (2026-12-07, linux-x64, approximate, base `3f40ac8f0` → `3b1b593e7`): `guest.js`
7 898 606 → 7 902 306 B (+3.7 KB); the sink under the primordials lint (PR #632 round 4, its own encodes): 7 904 791 B, +2.5 KB, and,
under load 7–13, interleaved with the build before it, no cost seen: 1e6 × `write('')` 47–55 s (before 55–65), 1e6 one-byte writes
44–47 s (49–55), one 10 MB utf8 write 144–165 ms (153–247), floors as below;
floors ×20: `runCode` 9: 0, 10: 20; `exec` 11: 1, 12: 20 (unchanged); an empty `runCode`, median of 20: 36.3 → 36.2 ms; 1e6 × `process.stdout.write('')` 45.9 → 46.7 s, 1e6 one-byte writes 48.1 → 47.7 s, 1e5 `console.log` 4.9 → 5.1 s
(one host call a write dominates).
Node's `URL` over ada.wasm (ADR-0590), 2026-12-07, linux-x64, under the lock, load 6–11, approximate: `guest.js` 7 920 027 →
8 140 971 B (+221 KB: the deflated module's 161 KB base64, Node's `internal/url` ~33 KB), `gzip -9` 1 713 213 → 1 847 347; floors as §API
(`exec` about 13); an empty `runCode`, median of 40, three alternating series: 41.0–46.3 → 41.8–45.3 ms (no cost above the noise). The
engine starts at the first parse, medians of 20: `new URL` 14.7 ms in `runCode` (zlib.wasm compiled too; 12.6 ms when the program
already used `node:zlib`), 15.0 ms in an `exec` (its startup parses none), then 0.2 ms (Node: 0.021 ms first); 1e5 × `new URL`
173 ms (Node 49). After the first parse, one embedder isolate after GC: heap +~50 KB over a run without it, external (wasm) memory
+0.2–0.5 MB, process RSS +7.9–9.7 MB (compiled ada and zlib code, their memories; +0.5–0.8 without a parse).
Node's deep equality (`internal/util/comparisons`, ADR-0593), 2026-12-09, linux-x64, load 7–17, approximate: `guest.js` 8 152 755 →
8 198 568 B (+46 KB), `gzip -9` 1 849 712 → 1 857 715; floors ×20 unchanged (`runCode` 9: 0, 10: 20; `exec` 11: 0, 12: 20; at 10 / 13
two equal 64 KiB / 1 MiB `Buffer`s compare 20 of 20, as before); an empty `runCode`, medians of 40 alternating base/after three
times: 48–61 → 42–63 ms (no cost above the noise). The first comparison of a cyclic value in a run overflows the stack once, as
Node: ~30 ms (Node 2–8 ms). Two equal `Buffer`s, `util.isDeepStrictEqual`, median of 20 warm, before → after: 1 MiB 1.0 → 2.6 ms,
16 MiB 13 → 38 ms (Node 0.03 / 1.5); 4M-element arrays 29 → 16 ms; an array or typed array of 4096 elements 0.07–0.13 → 0.2–0.4 ms
(its own string keys are listed up to that length, ~0.12 µs per typed-array element, ~0.24 per array element; longer: own symbols
only). Watched nightly (`scripts/measure-edges.mjs`: 1 MiB about 3 ms, 16 MiB about 40).
Node's `Buffer` pool (small `allocUnsafe`/`from`/`concat`/`readFileSync` results are views into one 8 KiB slab, branch
`t3/buffer-pool-as-node`), 2026-12-09, linux-x64, load 10–14, approximate, base `393e456d8` → this: `guest.js` 8 209 720 →
8 217 875 B (+8 KB), `gzip -9` 1 860 418 → 1 863 401; floors ×20 unchanged (`runCode` 9: 0, 10: 20; `exec` 11: 0, 12: 19 → 20,
13: 20); an empty `runCode`, medians of 40 alternating base/after three times: 50–57 → 52–55 ms (no cost above the noise). Each
run has its own pool (a fresh isolate per run); bytes rifty keeps or sends are copied out of it.
An unsettled top-level await ends as Node (ADR-0594), 2026-12-09, linux-x64, load ~10, approximate: `guest.js` 8 151 870 →
8 159 509 B (+7.6 KB: the `__tla` marker and the report), `gzip -9` 1 849 418 → 1 851 245; an empty `runCode`, median of 40, three
alternating series: 43.7–80.6 → 40.7–47.0 ms, an empty `.mjs` `exec`, median of 20: 60.8–106.6 → 57.0–67.1 ms (no cost above the noise).
`node:buffer`'s export list as Node (`constants`, `kMaxLength`, `kStringMaxLength`, `transcode`; branch `t3/node-buffer-exports`),
2026-12-09, linux-x64, load 15–19, approximate, base `417c711b6` → this: `guest.js` 8 220 162 → 8 227 909 B (+8 KB), `gzip -9`
1 864 011 → 1 866 636; floors ×20 unchanged (`runCode` 9: 0, 10: 20; `exec` 11: 0, 12: 20, 13: 20); an empty `runCode`, median
of 20: 64.1 → 62.5 ms (noise). `kStringMaxLength` is read at load (a binary search over ropes, no flat string): ~0.08 ms.
