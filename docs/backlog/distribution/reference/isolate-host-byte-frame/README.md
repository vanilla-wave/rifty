# The byte request frame, before / after (PR #504)

What a sandbox run's state costs as base64 inside the request line, against the raw bytes after it. Paired
differences on a shared machine, not new absolute numbers: those are
`../isolate-host-exec-phases/` (PR #500) and the README §Sandbox template x64 column, taken at
`d57f31f18`; the absolute rows are re-taken with the template layer.

**Machine:** WSL2, i5-13600KF, 20 threads, 27 GB, shared with other agent threads; Node 24.16.0, isolated-vm
7.0.2; 2026-11-30. **Builds:** before = main `4d8a8c1c0`; after = #504 merged with it. Their `guest.js` and
`codec.js` are byte-identical: only the wire differs. **Artifact:** the four libraries' frozen gzip.

**Method.** `pair.mjs` (one hold of `/tmp/rifty-heavy.lock`): two long-lived consumers, one per build, run by
run in alternating order (the pair's order flips each pair), 14 pairs of `exec` empty, 14 of pdf alone,
6 of pdf 8 at once. A side's CPU is its consumer process's own (`process.cpuUsage`), its peak RSS
the 5 ms maximum over the RSS after a `gc()`.

**Rule, in `pair.mjs` before any run:** a pair is kept iff the rest of the machine (Δ busy jiffies of
`/proc/stat` − the CPU of the whole tree) averaged within 1.0 core of each other over the two runs and
≤ 4.0 in both. Kept: empty 13 of 14, pdf 13 of 14, 8 at once 6 of 6. `rest` per run 0.1–3.8 cores,
load1 at the start 6.9–46 (the load average lags; the hold began at 63). Raw: `runs/pair.jsonl`; numbers by
`report.mjs` (true medians).

| | before | after | difference per pair: median [min…max] | before > after |
|---|---|---|---|---|
| empty `exec`, ms | 1 735 | 1 309 | 426 [−5…712] | 12 of 13 |
| pdf `exec` alone, ms | 2 065 | 1 642 | 407 [152…610] | 13 of 13 |
| pdf 8 at once, median of the 8 latencies, ms | 6 706 | 4 872 | 1 502 [1 113…2 024] | 6 of 6 |
| pdf 8 at once, the round, ms | 7 786 | 6 041 | 1 579 [902…1 970] | 6 of 6 |
| consumer CPU per `exec`, empty / pdf / pdf at 8, ms | 1 532 / 1 492 / 1 396 | 1 131 / 1 194 / 1 078 | 330 [131…572] / 305 [176…488] / 350 [136…403] | all |
| consumer peak RSS over idle, empty / pdf / pdf at 8, MiB | 155 / 161 / 825 | 148 / 147 / 603 | 3 [−20…32] / 12 [−20…36] / 222 [185…273] | 9 of 13 / 12 of 13 / 6 of 6 |

The medians and the per-pair differences do not have to agree: each is its own median. The consumer CPU here is
its whole process (all threads, with a 5 ms sampler), not #500's main-thread 0.6–0.7 s; only the differences are the claim.
Not a claim: memory alone (empty, pdf: within the spread).

**Phases** (`ph.sh`, pdf alone, 5 rounds each, order before, after, after, before; rest of the machine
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
