# The template layer, measured (ADR-0572)

**Machine:** WSL2, i5-13600KF, 20 threads, 27 GB; Node 24.16.0, isolated-vm 7.0.2. **Artifact:** the four libraries' frozen gzip.
**Builds:** before = main `851b2c8b8` (PR #504), after = this branch at `9753c9b79`; the guest bundle 7 575 592 → 7 597 536 B.
Every run under `/tmp/rifty-heavy.lock`; holds started at load1 ≤ 3 (the runs' own work raises it), except `floor-margin.txt` (5.54, a pass/fail count). `runs/retire-concurrent-table.txt`
opens with a first attempt of `bound.mjs` that did not end in its 120 s (its marks over 8 sandboxes; the script now uses one): not counted.

**Paired** (`pair.mjs`, `side.mjs`, `report.mjs`; one hold, 2026-12-01, `runs/pair-1.jsonl`): the method and the keep rule of
`../isolate-host-byte-frame/` (a pair is kept iff the rest of the machine averaged within 1.0 core over the two runs and ≤ 4.0 in both). Rest of the machine
0.1–0.4 cores (medians), load1 1.2–1.9, 48 of 48 pairs kept. xlsx and the workers are added: their RSS and pids are sampled by the driver
process, not the consumer. Difference = before − after, median [min…max].

| | before | after | difference |
|---|---|---|---|
| empty, ms | 1 340 | 96 | 1 243 [1 152…1 481] |
| pdf, ms | 1 694 | 419 | 1 262 [1 174…1 420] |
| xlsx, ms | 2 002 | 816 | 1 186 [1 145…1 324] |
| pdf 8 at once, per `exec`, ms (the round) | 4 947 (6 088) | 852 (996) | 4 128 [3 640…4 302] (5 089) |
| consumer CPU per `exec`, empty / pdf / xlsx / pdf×8, ms | 1 095 / 1 147 / 1 109 / 1 010 | 4.2 / 8.0 / 13 / 20 | 1 091 / 1 139 / 1 096 / 990 |
| consumer peak RSS over idle, MiB | 148 / 147 / 147 / 584 | 0 / 0 / 0 / 0 | |
| workers' peak RSS, sum (largest), MiB | 615 / 628 / 637 / 3 472 (1 809) | 336 / 366 / 405 / 1 368 (747) | |
| workers spawned over 14 / 14 / 14 / 48 execs | 14 / 14 / 14 / 12 | 0 / 0 / 0 / 8 | |

The «1» `report.mjs` prints for empty after is the warm-up's worker, first seen in the first counted run (129 ms, warm).

The before column is slower than #504's after (1 263 / 1 613 / 4 861, an earlier hold). A paired difference is what is claimed, not a total.

**Cold worker** (`cold.mjs`, `runs/retire-cold-repeat.txt`; workers killed idle before each run): empty 369 [359…410], pdf 701 [691…806], xlsx 1 114 [1 089…1 198] ms
(n 15 each); pdf 8 at once 930 [868…1 186] (n 48).

**Retirement** (`retire.mjs`; one sandbox, runs 60 ms apart; the line is own RSS 256 MiB, 340 with the 84 MiB template):
empty 120 runs — 1 worker (RSS to 243); pdf 120 — 1 (311–314 from run 80 on); xlsx 80 runs, three series — 2 workers in each, the second from run 9, 71
and 54 (largest RSS seen 335, 340, 341; in the first series the replaced worker's was not recorded, and its successor ran 72 runs). n = 3: a frequency
of this size, not a rate; xlsx still grows by ~3 MiB per ten runs near the line.

**8 at once.** The pool keeps one idle worker (`pool.ts` `settleWorker`), so a round of 8 (two workers of 4) spawns at least one, in both builds. After: 1, 1, 1, 1, 2, 2
spawns a round: at most 2 of the 8 are retirements. In the first four rounds the latencies fall in two groups of four, 515–662 ms (the kept worker; the projected
warm 540–720) and 874–1 092 (the new one); in the last two all eight are 878–1 047. The median 852 is that mixture (grouped by latency: the record has no worker per call).
ADR-0572 Corrections 2026-11-30 («around 50 pdf runs, every ~15 xlsx runs»: its log and longer series, load 3.5–4.5, before #486) is superseded for frequency.

**Projection** (`../isolate-host-exec-phases/` §Projections: arithmetic, not measured) against this:

| | projected | measured |
|---|---|---|
| pdf alone, warm (b) | 380–435 | 419 |
| pdf alone, cold (a) | 710–755 | 701: 9 ms under the low end |
| empty, warm (b) / cold (a) | 50–90 / 385–420 | 96 (96–102 over the runs here) / 369 (16 under the low end) |
| pdf, 8 at once, warm (b) | 540–720 | 852 (905 median over 80 in a run of its own): **missed**, because (b) does not hold at 8: the pool keeps one idle worker, half of every round is on a new one (above); the warm half alone is inside it (515–662) |
| pdf, 8 at once, cold (a) | 890–1 190 | 930 |
| idle sandbox in the consumer (after a run boundary … after a whole walk) | 3 KiB … 4 290 KiB (macOS probe) | 240 KiB (two 10 KiB own files, `pdf-lib` changed; 14 KiB new) … 4 786 KiB |

No per-phase probe was run on this branch: which term is off by how much is not measured (the warm empty run is 6–12 ms over its range, the cold ones 9 and 16 under).

**Other** (`runs/retire-concurrent-table.txt`, `measure-template.mjs --n 15`): `registerTemplate` 640 / 12 ms, `createSandbox` 0.02, host `writeFile` 10 KiB 0.15 [0.09…2.90]
(0.07, and 0.83 into `pdf-lib`, in `bound.mjs`), `list` 0.02; least `memoryLimitMb` 96 / 108 / 104 / 104 / 108 (empty / docx / pdf / pptx / xlsx; one bisection, 4 MiB steps; not a reliable floor);
at the default 0 of 500 runs lost (100 each). 8 at once, 10 rounds: pdf 905 [477…994], xlsx 1 476 [1 421…1 557], reruns 0 of 80 each, workers' RSS peak 1 443 / 1 558 MiB.

**The floors** (`floors.mjs`, `runs/floors.txt`, 100 runs each, one hold): before `runCode` 8 0, 9 100, 10 100; `exec` 10 0, 11 100, 12 100, 13 100. Now `runCode` 8 0, 9 **0**, 10 100;
`exec` 10 0, 11 **0**, 12 100, 13 100. On two CPUs (`runs/floors-two-cpus.txt`): `runCode` 10 100, `exec` 11 1, 12 100, 13 100. `runCode` 9 → 10
is the 22 KB of guest source: main's own margin at 9 was 8–16 KiB of text (`runs/floor-margin.txt`: +8 KiB of comment 20/20, +16 and +22 0/20). `exec` 11 → 12 is not text
(main + 22 KiB of comment: `exec` 11 20/20): cause not established.

**The bound** (`bound.mjs`, `runs/bound.txt`): a whole walk 789 directories, 8 748 entries, 54 ms, idle 4 786 KiB (240 after a run boundary); a file
written into each of 789 directories 14.8 s (2.4 ms each in the first hundred, 32.7 in the last: each host write counts the whole state); after it a host write 39 ms, an empty
`exec` 351–360 ms (102 untouched), +5 005 KiB. (An earlier pass, same script: 55 ms, 15.5 s, 41 ms, 355–435 ms.)
