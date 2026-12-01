# The byte request frame, before / after (PR #504)

What a sandbox run's state costs as base64 inside the request line, against the raw bytes before it. Paired
differences on a shared machine, not new absolute numbers: those are
`../isolate-host-exec-phases/` (PR #500) and the README §Sandbox template x64 column, taken at
`d57f31f18`; the absolute rows are re-taken with the template layer.

**Machine:** WSL2, i5-13600KF, 20 threads, 27 GB; Node 24.16.0, isolated-vm 7.0.2. **Artifact:** the four
libraries' frozen gzip.

**Method.** `pair.mjs` (one hold of `/tmp/rifty-heavy.lock`): two long-lived consumers, one per build, run by
run in alternating order (the pair's order flips each pair), 14 pairs of `exec` empty, 14 of pdf alone,
6 of pdf 8 at once. A side's CPU is its consumer process's own (`process.cpuUsage`, every thread), its peak RSS
the 5 ms maximum over the RSS after a `gc()`.

**Rule, in `pair.mjs` before any run:** a pair is kept iff the rest of the machine (Δ busy jiffies of
`/proc/stat` − the CPU of the whole tree) averaged within 1.0 core of each other over the two runs and
≤ 4.0 in both. Raw runs: `runs/pair-*.jsonl`; numbers by `report.mjs` (true medians).

**Series 3 (2026-12-01, the claim):** before = main `0c56bb4d6`, after = this PR merged with it, the state before its line
(below), `guest.js` byte-identical. The rest of the machine 0.0–0.3 cores (one pdf run 1.3), load1 1.1–2.8. Kept 14 of 14, 14 of 14, 6 of 6.

| | before | after | difference per pair: median [min…max] | before > after |
|---|---|---|---|---|
| empty `exec`, ms | 1 654 | 1 263 | 372 [289…636] | 14 of 14 |
| pdf `exec` alone, ms | 2 001 | 1 613 | 403 [201…501] | 14 of 14 |
| pdf 8 at once, median of the 8 latencies, ms | 6 589 | 4 861 | 1 592 [1 235…2 377] | 6 of 6 |
| pdf 8 at once, the round, ms | 7 745 | 6 013 | 1 664 [1 105…2 593] | 6 of 6 |
| consumer CPU per `exec`, empty / pdf / pdf at 8, ms | 1 377 / 1 388 / 1 326 | 1 080 / 1 100 / 1 038 | 296 [76…462] / 295 [134…440] / 281 [194…559] | all |
| consumer peak RSS over idle, pdf at 8, MiB | 792 | 588 | 195 [171…233] | 6 of 6 |

One `exec` alone: the consumer's peak RSS is not claimed either way. After the change 147–158 in both series; before, 147 in series 2 and bimodal in this
one (empty: 83–88 in 10 of 14 runs, 159–167 in 3; pdf: 75–171), so the per-pair difference runs from −72 to +24 MiB with the series.

**Series 2 (2026-12-01):** the same on main `1a538e145` with the state after its line: empty 475 [349…1 074], pdf 383 [209…872], pdf 8 at once
1 238 [681…1 665]; peak RSS at 8 221 [198…333]; kept 14 of 14, 14 of 14, 6 of 6. Raw: `runs/pair-2.jsonl`.

**Series 1 (2026-11-30):** the same harness on main `4d8a8c1c0` against the PR before the reader reused its buffer, on a busy
machine (rest 0.1–3.8 cores, load1 6.9–46): empty 426 [−5…712] (12 of 13), pdf 407 [152…610] (13 of 13), pdf 8 at once
1 502 [1 113…2 024] (6 of 6); kept 13 of 14, 13 of 14, 6 of 6. Same direction, wider; the phase runs below are from it.

**The order on the wire (outside review of PR #504, F1).** The state came after its line; the worker parsed the line and gave the call its bytes only with the last of them, so the parsed request and its garbage were nobody's, and paid by whoever ran there. Now the state, then the line: whole, parsed and entered in one step. Review's probe (a neighbour at limit 16, an `exec` of 60 / 120 MiB of `args` over a 30 MiB state): both calls rerun in 3 of 3 rounds at either size on the first head, none on main; `pool-admission.test.ts` holds it at 120 (RED on the first head: one round of three at 60). Grid on the fixed head against main 1a538e145 (`f1grid.mjs`, `runs/f1-reruns.txt`): a neighbour at limit 64 holding 0, 120, 250 or 320 MiB, args 30 (0 and 120 only) / 60 / 120 MiB, the `exec` at limit 1500 (the only limit the script has): 0 reruns, both builds. Not general: at 120 MiB of `args` and limit 200 the `exec` loses its worker more often than before (R1, `runs/r1.txt`, backlog `isolate-host-exec-args-near-memory-limit`).

**What a worker holds until the call enters** (`peak2.mjs`, `runs/peak-to-entry.txt`; a live call at 16 asleep, so the stated bound is 304 + Q): state 336 MiB 507–519, 100 MiB 278–280, args 60 MiB 283–295 over a 1 MiB state, 100 + 60 388–394; the line's multiple is measured apart (`line-cost.mjs`, `runs/line-cost.txt`: 4.0 × ASCII, 6.0 × with one character above U+00FF, 7.0–8.9 × for many short strings — the most reached, not a proven maximum).

**The largest state** (`upper.mjs`, `runs/state-size.txt`): 410, 512, 768, 1 024, 1 536 and 2 048 MiB run through the public API, exit 0, 0 reruns (6.6 s … 79 s). No refusal was found; above 2 GiB was not run (27 GB machine). The review's 410 MiB on main ended `ERR_ISOLATE_HOST_WORKER_LOST` after one rerun.

**What a worker holds while a state arrives** (`arrive.mjs`, `arrive-instrument.py`; own RSS − `pendingBytes` over its idle
level, 3 runs each at 50 / 150 / 300 / 600 MiB; raw: `runs/arrive-1-*.txt`, `runs/arrive-2-*.txt`). The first form of this PR read stdin into a new buffer a chunk and left the spent
ones beside the state: 25–75 MiB, counted as no request's and as a neighbour's; the line reader of main and this PR's lines, 3–14.
It reads into one 64 KiB buffer now (`onread`) and copies a line's pieces: 1–7 MiB beside a state (`runs/arrive-2-*.txt`: taken with the state after its line; re-taken on the final order, `runs/arrive-3-*.txt`), 1–11 beside a line.

**Phases** (series 1's hold; `ph.sh`, pdf alone, 5 rounds each, order before, after, after, before; rest of the machine
1.50–1.58 cores; `scripts/exec-phases`, adapted to the frame in this PR). Two runs a side, so shapes, not
medians to publish (ms):

| phase | before (p1, p4) | after (p2, p3) |
|---|---|---|
| consumer writes the request | 81, 94 | 1.1, 1.2 |
| worker joins + parses the line | 177, 201 | gone |
| worker decodes base64 / until the restore | 77, 88 | 0.7, 0.9 |
| queued + transferred to the worker | 120, 112 | 109, 111 |
| wall | 2 000, 2 221 | 1 828, 1 842 |

The three removed phases add up to 335 (p1) and 383 (p4) ms. The wall fell by ~275 ms on average, less than that: the
phases the frame does not touch differ between runs as much (restore 246, 267 before and 273, 267 after; the guest's run 339, 372 and
389, 368; capture 231, 279 and 256, 258). Not removed
by this PR: the consumer's encode (169–182) and decode (162–178), the isolate's phases, the cold compile. Per
call |Σ phases − wall| ≤ 0.000 ms.

`side.mjs` / `pair.mjs` / `report.mjs` / `ph.sh`: the harness.
