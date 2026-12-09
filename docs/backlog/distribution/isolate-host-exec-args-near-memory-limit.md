---
area: distribution
status: draft
title: An `exec` with 120 MiB of `args` at `memoryLimitMb` 200 ends `memory` in most runs since the byte request frame (exit 0 before)
created: 2026-12-01
why: The state left the run's JSON line (PR #504); the same call at 120 MiB of `args` over a 30 MiB state now loses its worker (it and its neighbour rerun), and its solo rerun ends `memory`.
sources: [ADR-0563, PR-504-external-review, docs/backlog/distribution/reference/isolate-host-byte-frame/README.md]
code: [packages/isolate-host/src/protocol.ts, packages/isolate-host/src/child/main.ts, packages/isolate-host/src/pool.ts]
---

## Context

Outside review of PR #504, round 2 (R1). `node reference/isolate-host-byte-frame/r1probe.mjs <isolate-host package> <rounds> <args MiB> <limit>`
(linux-x64, Node v24.16.0): a `runCode` neighbour at `memoryLimitMb` 16 (sleeping), 300 ms later
`sandbox.exec('a.js', { args: ['y'.repeat(120 << 20)], memoryLimitMb: 200 })` over a 30 MiB state. A round counts when
`poolReruns()` rose by ≥ 1; the neighbour's and the exec's ends are recorded. Ceilings: the shared worker 256 + 3 × (16 + 200) =
904 MiB, the exec's solo rerun 256 + 3 × 200 = 856 MiB. What the call needs was not measured.

Raw here (`reference/isolate-host-byte-frame/runs/r1.txt`, one hold, load 8.5; before = `0c56bb4d6`, head = `43e86618c`, its
code is main's since `851b2c8b8`):

| args / limit | before | head |
|---|---|---|
| 120 / 200 | 0 of 16 rounds, 16 exit 0 | 15 of 16 rounds, 14 `memory`, 2 exit 0 |
| 90 / 150 | 1 of 8 rounds, 8 `ERR_ISOLATE_HOST_SANDBOX_CAPTURE` | 1 of 8 rounds, 1 `memory`, 7 `SANDBOX_CAPTURE` (no difference; the call does not fit on either) |

The neighbour failed in none. `f1grid.mjs` (`runs/f1-reruns.txt`; before = `1a538e145`, neighbour at limit 64, the `exec` at 1500): no rerun
on either build; args 30 only beside 0 and 120 MiB held. Not run by anyone: a limit between 200 and 1500 beside a neighbour holding nothing.

The review's own figures (its commits unknown, no raw here, not reproduced): 120 / 200 1 of 8 → 5 of 8; a second reviewer
1 of 10 → 9 of 10, peak RSS 815 → 926–943 MiB; 90 / 150 2 of 8 on head; 120 / 256 beside a neighbour holding 310 MiB (its limit not
stated; `r1probe.mjs` cannot build it) 1 of 10 → 8 of 10; 60 / 80 «equal».

Real Node on Linux refuses one argv above 128 KiB (`MAX_ARG_STRLEN`): no Node program passes this. Reachable only through the API.

Cause: not known. The review's hypothesis, untested: before, the base64 decode of the state triggered a GC of the line's
garbage; now the state is no string and it waits. One candidate was run (a line's pieces dropped before their decode; its code not
kept): 3 of 8 and 8 of 8 rounds lost, head beside it 7 of 8 and 8 of 8: it does not remove the loss. Nothing else was tried.

Observed: a call that exited 0 ends `memory`, and calls beside it run twice (no host function: a rerun repeats no outside effect).
Whether that is acceptable: the user's to answer (PR #504's manager declared it; the manager asks, 2026-12-01). Compat row «A worker lost with no culprit known» is the public text.

**User's answer (verbatim, with what it answered to):** «вроде ок», 2026-12-09, to the manager's (verbatim, its list on one line) «❓ Три старых ответа всё ещё не записаны; по каждому рекомендую принять как есть, «ок» закрывает все три: обход тронутых файлов шаблона стоит 37–43 мс и 3,7 МиБ на песочницу; `maxFsBytes` считает шаблон так же, как до слоя; `exec` с аргументами около 120 МиБ у самого лимита памяти чаще теряет воркер.» The manager's reading: all three accepted as declared ceilings at the measured numbers; nothing built for them now.

Related: `distribution/isolate-host-sandbox-state-past-worker-string-limit` (`args` still inside one line).

Owner: distribution (isolate host). Trigger: a consumer passing `args` of tens of MiB.

## Challenge

challenge: 2026-12-01 — final written-result check by a fresh reader: 10 problems, all folded above (a threshold and a «need» nobody measured dropped, both ceilings, raw against reported, commits named, the acceptance question stated).
