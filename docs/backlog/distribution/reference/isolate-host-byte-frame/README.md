# The byte request frame, before / after (PR #504)

What a sandbox run's state costs as base64 inside the request line, against the raw bytes after it. Paired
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

**Series 2 (2026-12-01, the claim):** before = main `1a538e145` (#485, #486, #509 in it), after = this PR
merged with it, the reader on its own reused buffer (below). `guest.js` byte-identical: only the host differs. The rest of the
machine 0.0–0.3 cores (one 8-at-once round 1.6), load1 1.1–4.2. Kept: 14 of 14, 14 of 14, 6 of 6.

| | before | after | difference per pair: median [min…max] | before > after |
|---|---|---|---|---|
| empty `exec`, ms | 1 774 | 1 262 | 475 [349…1 074] | 14 of 14 |
| pdf `exec` alone, ms | 1 984 | 1 602 | 383 [209…872] | 14 of 14 |
| pdf 8 at once, median of the 8 latencies, ms | 6 234 | 4 851 | 1 238 [681…1 665] | 6 of 6 |
| pdf 8 at once, the round, ms | 7 355 | 5 963 | 1 130 [585…1 679] | 6 of 6 |
| consumer CPU per `exec`, empty / pdf / pdf at 8, ms | 1 327 / 1 331 / 1 277 | 1 070 / 1 081 / 1 056 | 276 [203…521] / 270 [96…396] / 251 [107…341] | all |
| consumer peak RSS over idle, pdf at 8, MiB | 815 | 593 | 221 [198…333] | 6 of 6 |

Peak RSS of one `exec` alone (empty, pdf) does not differ. The medians and the per-pair differences do not have to agree: each is its own median.

**Series 1 (2026-11-30):** the same harness on main `4d8a8c1c0` against the PR before the reader reused its buffer, on a busy
machine (rest 0.1–3.8 cores, load1 6.9–46): empty 426 [−5…712] (12 of 13), pdf 407 [152…610] (13 of 13), pdf 8 at once
1 502 [1 113…2 024] (6 of 6); kept 13 of 14, 13 of 14, 6 of 6. Same direction, wider; the phase runs below are from it.

**What a worker holds while a state arrives** (`arrive.mjs`, `arrive-instrument.py`; own RSS − `pendingBytes` over its idle
level, 3 runs each at 50 / 150 / 300 / 600 MiB). The first form of this PR read stdin into a new buffer a chunk and left the spent
ones beside the state: 25–75 MiB, counted as no request's and as a neighbour's; the line reader of main and this PR's lines, 3–14.
It reads into one 64 KiB buffer now (`onread`) and copies a line's pieces: 1–7 MiB beside a state, 1–11 beside a line.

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
