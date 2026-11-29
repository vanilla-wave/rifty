---
kind: epic
status: draft
title: Isolate host — guest code calls functions the host provides, the guest's only way out of the box
created: 2026-11-29
value: A Node service gives a run named functions of its own (data, a checked download, storage); the model's code in the sandbox calls them and gets their results, and the service decides and does the outside work — no direct network for the guest, ever.
user_story: As a Node service whose LLM agent writes document generators run in an isolate-host sandbox, I want the generator to ask my service for data and images through functions I provide and check, but today the guest reaches only rifty's own bridge (output, timers, clock, random) and `exec` refuses any such option.
---

## Outcome

A consumer of `@riftydev/isolate-host` passes named functions of its own to a run (`exec` of a
sandbox, `runCode`); guest code in that run calls them by name and gets each result back. The
function runs in the consumer's process, on its event loop, with the consumer's own access; the
host decides what to do with each request. Only plain values cross, both ways, checked as hostile
input on the trusted side; a host error reaches the guest as an error with the host's message and
code and nothing of the host's stack or paths. The guest's behaviour around a call — errors, order
against timers and I/O, the run ending with a call pending — is pinned by parity against Node.
Every ending of a run (natural, `process.exit()`, timeout, memory, abort, destroy, lost worker)
settles the calls in flight: the consumer's function is told to stop, its later result reaches no
guest. Direct guest network stays absent (declined, `docs/adr/README.md` §Declined concepts). The
README documents how to provide functions, what crosses, the limits and the rerun rule.

## User scenario

<!-- Draft: steps 2 and 7 depend on the `owner: user` lines in map.md (how functions are given, rerun). -->

1. The service creates a sandbox over a template holding pptxgenjs 4.0.1 and writes the model's
   `/workspace/main.js`.
2. It runs `exec('main.js', { args: ['out.pptx'], <functions> })` with two functions of its own:
   `quarterSales({ quarter })` (reads its database) and `downloadImage(url)` (checks the URL
   against its allow-list, downloads, returns the bytes). `main.js` calls both — concurrently —
   puts the numbers in a chart and the image as `data:` bytes on a slide, writes `out.pptx` and
   exits 0. The service reads `out.pptx`: the deck live Node writes from the same `main.js` when
   the same two functions answer the same values.
3. The model's next version asks `downloadImage` for a URL outside the allow-list: the function
   throws `Object.assign(new Error('host not allowed'), { code: 'E_DENIED' })`; the guest's
   promise rejects with an `Error` carrying that message and code and no host frame or path. Uncaught, the run ends exit 1
   with the error on stderr as Node prints an uncaught error.
4. The guest passes a value that cannot cross (a function) or calls a name the run was not given:
   a loud error at the call, the consumer's function is not called.
5. A run with a call pending times out, is aborted by the service's `signal`, or its sandbox is
   destroyed: the run ends as it ends today (`termination: 'timeout'`, `AbortError`,
   `ERR_ISOLATE_HOST_SANDBOX_DESTROYED`) with its files rolled back; the consumer's function sees
   its abort signal; its result, if it comes later, reaches nobody.
6. Ending with a call pending behaves as Node with an I/O request pending: a guest that just
   returns waits for the call (the pending call keeps the run alive); `process.exit(2)` ends the
   run at once with status 2 and the pending call is aborted.
7. The run's worker is lost after `main.js` called a function: the run follows the rerun rule
   (map.md, `owner: user`).
8. The same functions given to `runCode(code, …)` behave as in `exec` for what `runCode` has —
   the calls, the host error, the refusals, a timeout with a call pending, the ending rule, the
   rerun rule; its result carries no files (it has no `signal` and no sandbox to destroy).
9. The service owner reads the README: how to provide functions, the values that cross, the
   limits, the rerun rule, and that there is no network.

## Invariants

<!-- Drafted at FIT step 4 after the user's answers (map.md `owner: user`). False on main
@ 7dca73539 (probes: docs/backlog/distribution/reference/isolate-host-host-function-probes):
`exec('main.js', { hostFunctions })` rejects ERR_INVALID_ARG_VALUE, `runCode` ignores it, the
consumer function is called 0 times; no guest module or global reaches a consumer function
(`HostFunctions` is rifty's fixed bridge, isolate-guest `contract.ts`); the worker → consumer
frames carry no call (`KIND` 1–8, isolate-host `protocol.ts`). -->

## Challenge

challenge: 2026-11-29 — the user's decisions recorded (draft); premise critic pending (FIT step 6)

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
  live-sandbox I8's wording: map.md `owner: user` (confirmation). Over a later RPC either form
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
- 2026-11-29 — agent: an op on a sandbox issued from inside a consumer function called by that
  sandbox's run (its own async context) would wait behind the run (live-sandbox I4) for ever: it
  rejects loudly instead. Ops from anyone else keep I4's queue.
  The run's files are in the worker meanwhile (ADR-0568 state model): a function that needs them
  gets bytes as an argument.
- rejected route: the host function runs inside the worker (the consumer ships its source) —
  violates Outcome «with the consumer's own access» and the trust model's «No secrets may be
  reachable by that user» (`docs/public/trust-model.md` §Isolate host).
- rejected route: isolated-vm's structured-clone copy as the value set (`Date`, `Map`, `BigInt`,
  cycles; probe A2) — violates live-sandbox I8; and values cross the process boundary as bytes
  anyway, so isolated-vm's rules are not what the consumer would see.
- 2026-11-29 — tier proposed `robust` (the manager asked it confirmed by the user, map.md): the
  Outcome promises that every ending of a run settles its calls in flight, and the feature sits
  on live-sandbox's robust I1, I5, I7; `works` would leave those endings without fault proof.
