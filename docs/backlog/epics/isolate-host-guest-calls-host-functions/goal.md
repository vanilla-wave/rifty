---
kind: epic
status: ready
title: Isolate host — guest code calls functions the host provides, the guest's only way out of the box
created: 2026-11-29
value: A Node service gives a run named functions of its own (data, a checked download, storage); the model's code in the sandbox calls them and gets their results, and the service decides and does the outside work — no direct network for the guest, ever.
user_story: As a Node service whose LLM agent writes document generators run in an isolate-host sandbox, I want the generator to ask my service for data and images through functions I provide and check, but today the guest reaches only rifty's own bridge (output, timers, clock, random) and `exec` refuses any such option.
tier: robust
---

## Outcome

A consumer of `@riftydev/isolate-host` passes named functions of its own to a run (`exec` of a
sandbox, `runCode`); guest code in that run calls them by name and gets each result back. The
function runs in the consumer's process, on its event loop, with the consumer's own access; the
host decides what to do with each request. Only plain values cross, both ways, checked as hostile
input on the trusted side; a host error reaches the guest as an error with the message and code the
function gave it; rifty adds nothing of the host (stack, paths, other fields). The guest's behaviour around a call — errors, order
against timers and I/O, the run ending with a call pending — is pinned by parity against Node.
Every ending of a run (natural, `process.exit()`, timeout, memory, abort, destroy, lost worker)
settles the calls in flight: the consumer's function is told to stop, its later result reaches no
guest. No guest call reaches a consumer's function twice: a run that has called one is not rerun
when its worker is lost. Direct guest network stays absent (declined, `docs/adr/README.md` §Declined concepts). The
README documents how to provide functions, what crosses, the limits and the not-repeated rule.

## User scenario

1. The service creates a sandbox over a template holding pptxgenjs 4.0.1 and writes the model's
   `/workspace/main.js`.
2. It runs `exec('main.js', { args: ['out.pptx'], hostFunctions: { … } })` with two functions of its own
   (an option of the run; its spelling is the ADR's):
   `quarterSales({ quarter })` (reads its database) and `downloadImage(url)` (checks the URL
   against its allow-list, downloads, returns the bytes). `main.js` asks for two quarters
   concurrently, then for the image whose URL one answer named,
   puts the numbers in a chart and the image as `data:` bytes on a slide, writes `out.pptx` and
   exits 0. The service reads `out.pptx`: the deck live Node writes from the same `main.js` when
   the same two functions answer the same values.
3. The model's next version asks `downloadImage` for a URL outside the allow-list: the function
   throws `Object.assign(new Error('host not allowed'), { code: 'E_DENIED' })`; the guest's
   promise rejects with an `Error` carrying that message and code and no host frame. Uncaught, the run ends exit 1
   with the error on stderr as Node prints an uncaught error (declared compat ⚠️ of that report aside).
4. The guest passes a value that cannot cross (a function) or calls a name the run was not given:
   a loud error at the call, the consumer's function is not called.
5. A run with a call pending times out, is aborted by the service's `signal`, or its sandbox is
   destroyed: the run ends as it ends today (`termination: 'timeout'`, `AbortError`,
   `ERR_ISOLATE_HOST_SANDBOX_DESTROYED`) with its files rolled back; the consumer's function sees
   its abort signal; its result, if it comes later, reaches nobody.
6. Ending with a call pending behaves as Node with an I/O request pending: a guest that just
   returns waits for the call (the pending call keeps the run alive); `process.exit(2)` ends the
   run at once with status 2 and the pending call is aborted.
7. The run's worker is lost (say, an external kill) after `main.js` called a function: the run is
   not repeated. It rejects with an error that says the host was already called (not today's
   `ERR_ISOLATE_HOST_WORKER_LOST` alone, which says a rerun failed), the sandbox keeps the files of
   before the run, and the pending function sees its abort signal. A run that had called nothing
   reruns once, as today.
8. The same functions given to `runCode(code, …)` behave as in `exec` for what `runCode` has —
   the calls, the host error, the refusals, a timeout with a call pending, the ending rule, the
   not-repeated rule; its result carries no files (it has no `signal` and no sandbox to destroy).
9. The service owner reads the README: how to provide functions, the values that cross, the
   limits, the not-repeated rule, and that there is no network.

## Invariants

<!-- Each false on main @ 56370d4d1 for one reason: there is no call. Probes rerun 2026-11-30 on the
merge of that main, same output (`docs/backlog/distribution/reference/isolate-host-host-function-probes`,
`main-today`, `webfetch`, `rerun`): `exec('main.js', { hostFunctions })` rejects ERR_INVALID_ARG_VALUE, `runCode` ignores
the option, the consumer function is called 0 times, no guest module or global reaches one
(`HostFunctions` is rifty's fixed bridge, isolate-guest `contract.ts`); no frame carries a call
(`KIND` 1–8, isolate-host `protocol.ts`). I6's second half is false by behaviour: `Pool.rerun` reruns
every lost call (`pool.ts`; probe `rerun`: the guest ran again from its first line, unsaid).
Preserved, true today and not an invariant: no guest network (`fetch`, `http`/`https` stay loud). -->

- I1. Calls: in an `exec` or `runCode` given functions, guest code calls each by its name; the
  function runs once, in the consumer's process with the values the guest passed, for each accepted
  call (its name given, its values I2's, within I7's bounds) made before the run's end (I5) of a
  run that ends on its own; in any other run at most once (I6); and while the run lives the guest's promise settles with that call's own result or error — concurrent
  calls in any settlement order. A run sees exactly the functions given to it: another name, an inherited one
  (`constructor`, `__proto__`) included, is a loud guest error and calls nothing. An option that is
  not an object of functions rejects before any guest code runs, from both entries.
- I2. Values: string, number (`NaN`, `±Infinity`, `-0` too), boolean, `null`, `undefined` as a whole
  result, plain objects (`__proto__` an ordinary own key) and arrays of them, and bytes cross both
  ways exactly; a `Uint8Array` of any class (`Buffer`) crosses as its own range and arrives as a
  plain `Uint8Array`. The consumer gets fresh values of its own realm. Any other value — an
  accessor, a Proxy, a class instance, a function, an `AbortSignal` — is a `TypeError` at the side
  that produced it: from the guest the function is not called, from the consumer the guest's
  promise rejects. Never a silent conversion.
- I3. Host errors: a throw or rejection of the function, of any value, rejects the guest's promise
  with an `Error` carrying the function's own message and `code` (a string or number; another type,
  or one that cannot be read, is left out); a value that is no `Error`, or whose message is not a
  string or cannot be read, gives a fixed rifty
  message and no `code`. Rifty adds no stack, path or other field of the host (what the message says
  is the consumer's). Uncaught, it ends the run as
  that error thrown by a Node I/O callback's promise does, within the declared ⚠️ of the report.
- I4. Order, against Node v24.16.0 (`node main.js`; `node -e` for `runCode`) with the host module an
  in-process stand-in answering the same values over an outstanding I/O request: what Node
  guarantees — never synchronous, after the microtasks and ticks of the calling turn, in a turn of
  its own, the run kept alive by a pending call, `process.exit()` not waiting for it — holds; where
  Node itself varies, any of its outcomes. stdout, exit code and files equal Node's; no divergence
  beyond the compat rows declared before this goal.
- I5. Every ending settles the calls in flight — `process.exit()`, an uncaught error, a natural end
  (a call made in an `'exit'` listener), `timeout`, `memory`, abort, `destroy()`, a lost worker, a
  protocol violation: each pending function's signal is aborted, and what it answers later reaches
  no guest and no later run and is no unhandled rejection in the consumer. The run's end is
  whichever comes first: its first `process.exit()` or fatal error, the return of its natural end's
  last `'exit'` listener (a call made in one starts its function, aborted at once after), the kill,
  abort or loss. After it — a
  call in an `'exit'` listener that `process.exit()` or a fatal error ran, in work queued behind
  them, or during the capture, included, whatever
  guest code the declared lifecycle ⚠️ still run — no function starts; a cancelled run's late call
  frame is judged for format and dropped, no violation. Except I6, the run ends as it does today
  (files: live-sandbox I1). A function that never settles holds no slot, worker or sandbox past
  its run.
- I6. At most once: one guest call starts its function at most once. A run that started a function
  is not rerun when its worker is lost, and any rejection of a run by its worker — lost, its rerun
  lost or out of time, a protocol violation, a failed write — after a function started in any
  attempt says so, distinguishable from one where none did. A run that started none reruns as
  today.
- I7. Trust boundary, decided on the host side: every frame of a call is hostile input. One that
  names no call the worker holds or breaks the format or a bound is a protocol violation, buffered
  at most to its bound, and reaches no function. A guest that does not escape cannot call another
  run's functions, read their results or forge a settlement; an escaped worker's frames start only
  functions of runs that worker holds, within their bounds (what else an escape reaches is the
  trust model's). Value size each way, nesting and calls in flight per run are bounded, passing one
  is a loud guest error; the consumer process survives every case.
- I8. Giving functions weakens no existing guarantee: a run's own exhaustion of its worker is still
  its `memory` (live-sandbox I7: no guest makes its run read as an infrastructure failure), and a
  neighbour that does not escape still changes a run's result only by delay (ADR-0563 §7) — with
  I6, whether either had called a function or not.
- I9. Documented: the package README and the trust model name how functions are given, the values,
  errors, limits, the signal, the not-repeated rule and that its error means «outcome unknown»,
  that a function's effects are not rolled back with a killed run's files, that the function is the
  consumer's own code on hostile input, that waiting in it for an operation on the same sandbox
  waits until the run's deadline, and that there is no network; compat rows name every gap.

## Challenge

challenge: 2026-11-30 — 15 problems (two blockers: the not-repeated rule on a shared worker broke
live-sandbox I7 and the neighbour guarantee; an unkeepable promise about an escaped worker), all
resolved in the text: I8 and the placement Decision, I7's split, I5/I6 wording, the reentrancy
refusal dropped, direct routes rejected with evidence, live-sandbox I8 amended. Its one unasked
fork is settled by I8 (no guarantee weakened), so nothing is left for the user. Verdict, verbatim:
«Ценность из Outcome следует. На main инварианты ложны: вызова нет; вторая половина I6 подтверждена
`Pool.rerun`. Инварианта, уже истинного целиком, не нашёл […] Непрошенная живая развилка одна —
пункт 1, если агент не выберет 1(а). 15 problems» (1(а): own memory stays `memory`, a neighbour only
delays, placement in the ADR — chosen).

final-check: 2026-11-30 — PASS on the second pass (fresh read-only reviewer over the branch diff,
the user's answers in the thread, probes rerun, PR #483/#488/#489/#500/#504 via gh): first pass 7
should-fix + 7 nits, no blocker, resolved; second pass 2 should-fix (I1 over killed runs, the
placement cost under concurrency) + 4 nits, resolved in the reviewer's wording. No implementation
or end-to-end acceptance claimed.

## Decisions

- 2026-11-29 — user, each answer verbatim after the manager's line it answers (manager session,
  carried from `distribution/isolate-host-guest-calls-host-functions`, deleted with this
  directory):
  - on «Вызовы хоста из гостя — оформлять целью? Рекомендую да.» — «ок».
  - on «Рекомендую: прямой сети нет никогда;» (the manager's full sentence: «Рекомендую: прямой
    сети нет никогда; обращения наружу — только как вызов функции хоста, который хост сам
    исполняет и проверяет. Тогда отдельной возможности «сеть» не нужно.») — «Полностью согласен.
    Даже питаться не стоит. Мне кажется, это просто огромная дыра в безопасности.» («питаться» —
    voice input for «пытаться», the manager's reading). Declined concept: `docs/adr/README.md`
    §Declined concepts.
  - on «npm install на лету требует сети у гостя, а её нет вообще; нативные модули прямо
    записаны в «не цели» проекта.» — «Тут я согласен, потому что изолейт это скорее про то, что
    мы дали коробочку с содержимом и разрешили в ней что-то делать, а не про то, что нужно
    чего-то накачать, установить, и вот это вот все.»
- 2026-11-29 — the manager's reading, not the user's words: the isolate is a prepared box —
  contents are given, nothing is downloaded or installed inside; reaching outside happens only as
  a host function call that the host executes and checks.
- 2026-11-29 — agent (architecture, not a choice): the guest runs in a pool worker, the consumer's
  function in the consumer's process (ADR-0557 §6, ADR-0563); a call is a frame worker → consumer
  and a request line back. The worker never runs consumer code and holds no consumer object.
- 2026-11-29 — agent: the values that cross, both ways, are live-sandbox I8's set — string,
  number, boolean, `null`, plain object/array of them, `Uint8Array` (bytes exact) — plus
  `undefined` as a whole result (a function that returns nothing); anything else is a loud
  `TypeError` at the side that produced it, never a silent conversion (JSON would turn a `Date`
  into a string). Functions are given to a run as a function-valued option, which extends
  live-sandbox I8's wording: confirmed (В1 below). Over a later RPC either form
  (option or plain-data call events answered by a method) needs a server → client path; only
  the ergonomics differ, which are the ADR's.
- 2026-11-29 — agent (§Simplicity): a call is a promise only. A blocking form exists in
  isolated-vm (`applySyncPromise`, probe A4: the guest's whole loop frozen for the call) but the
  scenario is deliverable without it; it can be added later without breaking the contract.
- 2026-11-29 — agent: `fetch` served by a consumer function is not in this goal — the scenario
  does not need it and pptxgenjs's URL images use `https.get`, not `fetch` (probe `webfetch`); it
  would need `Response`/`Request`/`Headers`/web streams, each loud today (draft
  `distribution/isolate-guest-web-streams`). FIT critic 2026-11-29: a preferred extra, not a user
  fork (README §Challenge).
- 2026-11-29 — agent: both entries take the functions (scenario 8) — «Вызовы хоста из гостя»
  names no entry; `exec` and `runCode` are one pool call and `ExecOptions extends
  RunCodeOptions`, so the fault cases are the pool call's, run once per entry by the carrier;
  `runCode` today ignores an unknown option, `exec` refuses it (probe `main-today`).
- 2026-11-29 — not asked, settled: a call's time counts against the run's `timeoutMs` — live
  sandbox I6 («its `timeoutMs` runs from the moment it leaves the queue and covers restore, the
  run and the capture»), a wall-clock timer (probe A7). The consumer's function runs on the
  consumer's event loop — its own code, documented.
- 2026-11-30 — agent, replaces the draft's «such an op rejects loudly» (FIT critic): an op on a
  sandbox awaited inside a function its own run called queues behind that run (live-sandbox I4)
  until the run's deadline — bounded, not for ever. No mechanism (§Simplicity): the caller's async
  context is neither reliable nor needed, and `destroy()` from a function must work (live-sandbox
  I5). README names it. The run's files are in the worker meanwhile (ADR-0568 state model): a
  function that needs them gets bytes as an argument.
- rejected route: the host function runs inside the worker (the consumer ships its source) —
  violates Outcome «with the consumer's own access» and the trust model's «No secrets may be
  reachable by that user» (`docs/public/trust-model.md` §Isolate host).
- rejected route: isolated-vm's structured-clone copy as the value set (`Date`, `Map`, `BigInt`,
  cycles; probe A2) — violates live-sandbox I8; and values cross the process boundary as bytes
  anyway, so isolated-vm's rules are not what the consumer would see.
- 2026-11-29 — user, in this goal's thread, each answer verbatim after the line of the research
  summary it answers (`reference/research.md` §Вопросы holds the full questions В1–В5):
  - В1, on «Функции передаются запуску опцией hostFunctions. Значения остаются простыми, но сама опция — функция. Советую да.» — «ок. С важной оговоркой. Как будто мы идем к тому, что хост может и оркестратором стать, вот тогда понадобится давать разным "образам" разные возможности, но пока как будто до этого далеко».
  - В2, on «Повтор. Если прогон уже вызвал хост, при потере воркера он не повторяется, а падает с пометкой «хост уже вызывался». Советую да.» — «ок».
  - В3, on «Уровень robust. Советую да.» — «ок».
  - В4, on «Наружу гость ходит только явным вызовом функции хоста. fetch и https.get остаются громкой ошибкой.» — «да».
  - В5, on «Прогон — короткая задача «запрос → результат», без событий от хоста и без потоков. Советую да.» — «ок».
- 2026-11-30 — agent's readings of those answers, not the user's words: В1 amends live-sandbox I8
  for a function-valued run option (values stay plain) and settles functions per run now; its
  caveat is a direction, no obligation of this goal — different abilities per «образ» (read: per
  template/image) when the host orchestrates. The option is per run («передаются запуску»), so a
  default per image can be laid over it later. Orchestration is outside rifty
  in `AGENTS.md` §Mission today; that line is the user's to change, not changed here. В3 sets
  `tier: robust`. The summary also asked whether guest `fetch` may ever be run by the host; not
  answered, and not a question of this goal: it stays loud here (В4); kept on the Declined row.
- 2026-11-30 — agent (FIT critic): on a shared worker В2 alone would turn a run's own exhaustion and
  a neighbour's into «host already called» rejections (ADR-0563 §5 blames nobody there; only the
  rerun named `memory`). В2 does not ask for that, I8 forbids it. One honest placement exists
  already: a run given functions alone on its worker from the start (`solo`), its cost a process per
  concurrent such run. PR #500 (not merged): 108–114 ms CPU of cold compile plus 18–19 ms of spawn,
  which every serial template `exec` pays today; at 4–8 at once today's workers share it among up to
  4 calls, a run with functions does not; a `runCode` with functions pays what it does not
  today — ADR-0563 §Consequences, a process per call against a shared worker: 137 ms against 13 ms
  warm, 1118 against 414 MiB for 8 cold concurrent calls (ADR-0563's machine, an M3 Pro). The ADR's choice, not the goal's.
- 2026-11-30 — agent: no `abort` frame for the function's signal — every run ending is known in the
  consumer (its own cancel, a terminal frame, the worker's exit); the signal is aborted there.
- rejected route: rerun with an idempotency key (`runId`, call number) — violates I6 (and the number
  is not stable across attempts of a guest that reads time, random or settlement order).
- rejected route: inputs written as files before `exec` (works today for values known before the
  run) — violates Outcome «calls them by name and gets each result back»: scenario 2's image URL is
  computed by the run. Rounds (`requests.json` → the service answers with files → another `exec`)
  violate it too: the guest's state is lost between rounds, each costs an `exec` (~2 s over the
  template, PR #500, not merged) and a killed round's request is rolled back. A protocol over
  stdout has no way back: a run has no stdin.
