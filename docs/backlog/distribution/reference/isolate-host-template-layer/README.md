# The template layer, measured (ADR-0572)

**Machine:** WSL2, i5-13600KF, 20 threads, 27 GB; Node 24.16.0, isolated-vm 7.0.2. **Artifact:** the four libraries' frozen gzip.
**Builds:** before = main `851b2c8b8` (PR #504); after = PR #517 at `d99679ad6` (after its review, round 1), `guest.js` 7 575 592 → 7 597 390 B.
Every run under `/tmp/rifty-heavy.lock`; holds started at load1 ≤ 3 (the runs' own work raises it; 1.92 the hold of `pair-2` and `d99679ad6/`, 1.56 of `retire-cold`, `table`, `retire-count`, 1.99 of `pair-3`, `bound`, `floors`), except `floor-margin.txt` (5.54, a pass/fail count).
At `2215a34c1` (round 2 of the review, 7 598 363 B; `runs/pair-3.jsonl`, 47 of 48 kept, load1 1.3–3.1): empty 1 328 → 96, pdf 1 716 → 425, xlsx 2 083 → 827, pdf×8 4 759 → 729 ms, same direction and size.
`runs/dab5881b3/` and `runs/pair-1.jsonl`: the same on the PR before its review; `pair-1`: empty 1 340 → 96, pdf 1 694 → 419, xlsx 2 002 → 816, pdf×8 4 947 → 852 ms.
`runs/dab5881b3/retire-concurrent-table.txt` opens with a `bound.mjs` attempt that did not end in its 120 s (its marks over 8 sandboxes; the script now uses one): not counted.

**Paired** (`pair.mjs`, `side.mjs`, `report.mjs`; one hold, 2026-12-01, `runs/pair-2.jsonl`): the method and the keep rule of
`../isolate-host-byte-frame/` (a pair is kept iff the rest of the machine averaged within 1.0 core over the two runs and ≤ 4.0 in both). Rest of the machine
0.1–0.4 cores (medians), load1 1.2–4.0, 46 of 48 pairs kept. xlsx and the workers are added: their RSS and pids are sampled by the driver
process, not the consumer. Difference = before − after, median [min…max].

| | before | after | difference |
|---|---|---|---|
| empty, ms (13 of 14 kept) | 1 264 | 93 | 1 167 [1 125…1 216] |
| pdf, ms (14 of 14) | 1 586 | 421 | 1 165 [794…1 392] |
| xlsx, ms (14 of 14) | 1 999 | 826 | 1 173 [1 130…1 356] |
| pdf 8 at once, per `exec`, ms (the round) (5 of 6) | 4 742 (5 867) | 729 (908) | 4 003 [3 471…4 333] (4 924) |
| consumer CPU per `exec`, empty / pdf / xlsx / pdf×8, ms | 1 015 / 1 088 / 1 115 / 975 | 4.2 / 8.7 / 14 / 9.7 | 1 011 / 1 078 / 1 102 / 966 |
| consumer peak RSS over idle, MiB | 147 / 148 / 147 / 602 | 0 / 0 / 0 / 0 | |
| workers' peak RSS, sum (largest), MiB | 611 / 696 / 635 / 3 496 (1 881) | 337 / 346 / 396 / 1 404 (741) | |
| workers spawned over 13 / 14 / 14 / 40 execs | 13 / 14 / 14 / 10 | 0 / 1 / 0 / 7 | |

(`report.mjs` prints 1 for empty after: the warm-up's worker, first seen in the first counted run. Medians of runs' peaks for RSS.)

**New worker** (`cold.mjs`, `runs/retire-cold.txt`; workers killed idle before each run): empty 376 [368…395], pdf 712 [697…750], xlsx 1 108 [1 091…1 127] ms
(n 15 each); pdf 8 at once 919 [868…978] (n 48).

**Retirement, alone** (`retire.mjs`, same file; one sandbox, runs 60 ms apart; the line is own RSS 256 MiB, 340 with the 84 MiB template held):
empty 120 runs — 1 worker (RSS to 234); pdf 120 — 2 (the second from run 103; RSS to 306); xlsx 80 — 2 (the second from run 17). On the build before the review:
1, 1, and three xlsx series of 80 with the second from run 9, 71 and 54; the review: 4 workers over 130 xlsx runs, RSS to 328. Counts of one series each, no rate; whether xlsx has a plateau below the line is open.
ADR-0572 Corrections 2026-11-30 («around 50 pdf runs, every ~15 xlsx runs»: its log and longer series, load 3.5–4.5, before #486) is superseded for frequency.

**Retirement, 8 at once** (`retire-count.mjs`, `runs/retire-count.txt`; the page before the review said the pool's one idle worker explained it: wrong). A worker retires over the
256 MiB line after 21 of 32 rounds of four pdf at once (2 processes × 8 rounds × 2 workers): 10 of 10 and 11 of 12 workers ended by a retire frame, 1 without one, own RSS 258–284 MiB (VmRSS read by the
consumer as the frame arrived − 84: not the value the worker judged); the review: 24 of 32, 257–281, and a patch keeping two idle workers changes nothing (873 / 907 ms against 892 / 945). In `pair-2` each round that spawned one
worker has four latencies of 513–569 ms (a kept worker; the projected warm 540–720) and four of 865–908 (a new one); each that spawned two, all eight 930–984. The median 729
is that mixture (grouped by latency: the record has no worker per call). Open: `distribution/isolate-host-worker-retires-after-each-template-run`.

**Projection** (`../isolate-host-exec-phases/` §Projections: arithmetic, not measured) against this:

| | projected | measured |
|---|---|---|
| pdf alone, warm (b) / new worker (a) | 380–435 / 710–755 | 421 / 712 |
| empty, warm (b) / new worker (a) | 50–90 / 385–420 | 93 (93–101 over the runs here): missed by 3–11 / 376: 9 under |
| pdf, 8 at once, warm (b) | 540–720 | 729 (852 in `pair-1`, 880–905 in runs of their own): **missed**, (b) does not hold at 8 (above); the calls on a kept worker alone are inside it or under (513–569) |
| pdf, 8 at once, new workers (a) | 890–1 190 | 919 |
| idle sandbox in the consumer (after a run boundary … after a whole walk) | 3 KiB … 4 290 KiB (macOS probe) | 248 KiB (two 10 KiB own files, `pdf-lib` changed; 14 KiB new) … 3 731 KiB |

No per-phase probe was run on this branch: which term is off by how much is not measured.

**Other** (`runs/table.txt`, `measure-template.mjs --n 15`): `registerTemplate` 649 / 12 ms, `createSandbox` 0.02, host `writeFile` 10 KiB 0.07 [0.04…2.24]
(0.38 into `pdf-lib`, `bound.mjs`), `list` 0.02; docx / pptx warm 366 / 364; least `memoryLimitMb` 96 / 108 / 104 / 104 / 108 (empty / docx / pdf / pptx / xlsx; one bisection, 4 MiB steps; not a reliable floor);
at the default 0 of 500 runs lost (100 each, `runs/repeat.txt`).

**The floors** (`floors.mjs`, 100 runs each): before (`runs/dab5881b3/floors.txt`, one hold with that build) `runCode` 8 0, 9 100, 10 100; `exec` 10 0, 11 100, 12 100, 13 100. Now (`runs/floors.txt`, `2215a34c1`)
`runCode` 8 0, 9 **0**, 10 100; `exec` 10 0, 11 **0**, 12 100, 13 100; on two CPUs `runCode` 9 0, 10 100, `exec` 11 0, 12 100, 13 100. 22 KB of guest source: `main`'s own
margin at 9 was 8–16 KiB of text (`runs/floor-margin.txt`: +8 KiB of comment 20/20, +16 and +22 0/20). `exec` 11 → 12 is not text (main + 22 KiB of comment:
`exec` 11 20/20): cause not established (the names' step of `perf/isolate-guest-bundle-minify-whitespace` not separated).

**The bound** (`bound.mjs`, `runs/bound.txt`, at `2215a34c1`): a whole walk 789 directories, 8 748 entries, 43 ms, idle 3 733 KiB (249 after a run boundary); a file
written into each of 789 directories 2.3 s (0.4 ms each in the first hundred, 5.0 in the last: each host write counts the whole state); after it a host write 7.6–7.8 ms, an empty
`exec` 236–247 ms (100 untouched), +3 356 KiB. The review on `eac912cd9`: walk 37 and 43 ms, 3.7 MiB, 3.72 and 3.75 s, a host write ~10 ms, `exec` after it 252–266 ms; here on `d99679ad6`
(`runs/d99679ad6/bound.txt`) 37 ms, 4.3 s, 12–13 ms, 288–320 ms; on `dab5881b3`, before the first review, 54 ms, 4 786 KiB, 14.8 s, 39 ms, 351–360 ms.

**A capture over the cap** of a tree of 12 000 levels (one process, `dist/codec.js`, not kept): `writeLayeredState` 1–3 ms against `snapshotFs` of the same tree without a template 93–104 (it stops at the cap as it walks).

**Known differences from `main` before the layer.** A template of 12 000 levels: an `exec` (400 MiB) ended exit 0 with `stateRefused` CAPTURE on `main`, exit null with RESTORE here (the review
of PR #517, one run a build, no raw here); equal at 1 000 and 4 000 levels.
