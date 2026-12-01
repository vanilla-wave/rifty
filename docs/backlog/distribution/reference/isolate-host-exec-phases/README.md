# Where a sandbox `exec`'s time goes over the four-library template (Linux x64)

Input for the «resources» step (template layer ADR-0572, done: PR #517, numbers `../isolate-host-template-layer/`;
live isolate per turn `…-live-isolate-per-turn`, lazy template reads `…-template-lazy-read`). Extends
`../isolate-host-sandbox-lifecycle-probes/` (worker side, macOS / Linux arm64) with the whole path of
one `exec` through the public API, consumer included, on the consumer's platform. The cost table
itself: `packages/isolate-host/README.md` §Sandbox template.

**Machine:** Linux x64 under WSL2 (a VM: Intel i5-13600KF — 6 P-cores × 2 threads + 8 E-cores = 20
threads; the VM reports 10 × 2 — 27 GB), shared with other agent threads. Node 24.16.0, isolated-vm
7.0.2. **Commit:** every measured run is of product code = main `d57f31f18` (with #472,
`guest.js` 7.46 MB; identical through `8c6f51d2d`). main merged after the windows (#483, #487: the
runtime's stack hooks) changes `runtime-js` and is **not** what these numbers describe; measuring scripts at the head named in each raw output's series
(round 1: `afd52fc55` / `44ddfd2e1`; round 2: `d4b537d98` on). Not in: #485, #486. Date 2026-11-29.

**What the VM exposes** (no bare-metal or cloud reference was measured): forking a process costs
the parent's thread in proportion to its RSS (PR #500 review: `spawn()` 0.7 / 29 / 62 ms at 0.05 /
1.05 / 2.55 GiB RSS, load 6.3; `ps -A` 67–106 ms) — the worker spawned per `exec` (the retire) and
any row that forks while it runs; vCPUs float across the host's P- and E-cores (a compute loop
pinned to each vCPU in turn: 878–932 ms, even, but the host's placement is not visible from inside).

**Rules.** Every run under `flock /tmp/rifty-heavy.lock`, taken first; inside the hold the run
waits ≤ 240 s for load1 ≤ 3 and is refused otherwise (round 2; round 1's runner ran anyway after
its wait, run H). One verdict for every run (round 2): **kept iff load1 ≤ 3 at its start and the
rest of the machine averaged ≤ 2.0 cores during it** (Δ busy jiffies of `/proc/stat` − the run's
own CPU; from W1 on all descendants counted through a subreaper, `tools/sub.py` — without it
`multi.mjs`'s forked consumers were missed (own CPU 0.00); `measure-template.mjs` runs read the same
before and after it, pdf alone 1.43–1.44, pdf 8 3.82–3.94 / 3.69–3.87); `uptime` before / after
and the verdict in each raw output. A difference (the sampler's cost, the probe's) is measured
paired: alternating in one hold.

Round 2's discards: one run (W8's second table pass, the rest of the machine 2.08 cores); one split
run `dropped-*` (6 394 ms, 1 × 8: judged without the forked consumers' CPU; with the ~3.85 cores its two kept
twins used, the rest is ~1.6 and the rule would probably keep it; a second was cut off unfinished). Refusals for load (no run; re-run
later and kept): W4.16 pdf / W4.17 xlsx alone in the hold that began 22:53 (load 17.8 / 6.2), W4.1 pdf alone at
23:36 (load 4.49) — `runs/r2/refused.txt`, with `ps` at the last one. One run was interrupted at
23:01 (I stopped the chain because of the load, taking the window for over; it was not). Foreign load 23:02–23:17
(another thread's install / vitest / tsc, its own report): no run of ours started in that window.

**Round 1 is withdrawn for every concurrent row and every consumer phase.** Its script sampled the
workers' RSS by forking `ps -A` every ≥ 50 ms from the measuring process (already on main since
PR #488), and each fork took the consumer's thread in proportion to its RSS (PR #500 review, round
1): pdf at 8 at once 7 971 ms with that sampler against 5 860–6 114 without (split K = 1 below),
the consumer's CPU per `exec` 925 against 566–602 ms, its event loop 93 against 68–69 %. Round 2
reads `/proc/<pid>/status` instead (no process spawned). Round 1 also read its 8-at-once medians as
following the other work's CPU: three runs, the sampler in each — not supported, not refuted. The serial table rows
(no sampler there) stand, and alone the worker-side spans differ ≤ 12 % (§Phases); raw outputs of both rounds: `runs/r1/`,
`runs/r2/`.

## Method

```sh
pnpm install && pnpm --dir packages/isolate-host run build
# the four libraries' frozen gzip artifact (18.9 MiB): tests/template-artifact.ts libraryArtifact('gzip','frozen')
cd packages/isolate-host
node --expose-gc --import "file://$PWD/scripts/exec-phases/consumer.mjs?dir=$OUT" \
  scripts/measure-template.mjs template.tar.gz --concurrent N --rounds R --file pdf.cjs --phases
node --expose-gc scripts/measure-template.mjs template.tar.gz --concurrent N --rounds R --file pdf.cjs   # no probe
node --expose-gc scripts/measure-template.mjs template.tar.gz --n 15                                    # the table
```

The probe is test-only, product code untouched (`scripts/exec-phases/`):

- `consumer.mjs` (preload of the consumer): the codec's `snapshotFs` / `restoreFs` through a
  load-hook shim of `dist/codec.js`; `child_process.spawn` wrapped (`syncBuiltinESMExports`) to
  add `--import worker.mjs` to each worker's argv, timestamp each worker's stdin writes (a request's
  head and its `"}}\n` tail, the tail's write callback) and read its fd-3 frames with a second
  parser beside the pool's (and time the pool's own `data` handler).
- `worker.mjs` (preload of each worker): stdin chunks per request line, `JSON.parse` and the
  base64 `Buffer.from` of large inputs, fd-3 frame writes; `isolated-vm` is frozen (no property of
  it can be wrapped), so a resolve hook gives `dist/child.js` `ivm.mjs` — the real module with
  `Isolate` subclassed and contexts, scripts and references behind proxies that pass the real
  object to every native call and time `createContext`, `compileScript`, the bundle's `run`, and the
  `restore` / `runFile` / `snapshot` applies with the isolate's own `cpuTime` / `wallTime` over each.
- `breakdown.mjs`: per call, 17 consecutive spans between those events (`CLOCK_MONOTONIC`, the same
  clock in both processes), so they add up to the call's wall by construction: per call |Σ phases −
  wall| ≤ 0.000 ms in every run; a call with a missing or out-of-order event or a rerun is dropped
  (none were). Σ of the phases' **medians** differs from the median wall (empty 4 −15 %, pdf 4 −5 %, xlsx 4 −6 %, elsewhere ≤ 1.4 %: the medians of
  different calls). Medians here are true ones (`tools/table.mjs`); the raw outputs of round 2 print the upper
  of the two middle values for an even n, and the runs without the probe keep no per-call list, so
  their n 40 / 80 medians stay as printed (the scripts are fixed since). The probe's own cost, paired (W6, alternating in one hold, pdf): alone 2 050 / 2 029 ms with it,
  2 069 / 2 015 without; 8 at once (5 rounds) 5 913 / 6 118 with, 6 086 / 6 284 without — none
  measurable (−3 % in both pairs at 8). `rss=1` (W7 only): the
  worker's RSS at each exit frame, 200 ms later and after `gc()` (`--expose-gc` added), its
  `retire` frame held back so it can be sampled — not a timing mode.
- `measure-template.mjs --concurrent`: workers' RSS from `/proc/<pid>/status` every 50 ms
  (`--no-sampler`: none); `tools/multi.mjs` (the review's): K consumer processes × B sandboxes.

Each `--concurrent` run: N sandboxes, the file written to each, one uncounted warm-up round, then
R rounds of N `exec`s at once (`Promise.all`); every option at its default (`memoryLimitMb` 503).
Alone = `--concurrent 1`. Light generator: pdf (the 4 / 8-at-once file of the README and of #488's
finding); heavy: xlsx (the longest guest run).

## The split: is it the consumer's one thread? (round 2, W1)

The PR #500 review's falsifier (`tools/multi.mjs`): the same 8 pdf runs at once, driven from K
consumer processes of 8 / K sandboxes each, 5 rounds, n 40 per run, order 1-2-4-8-8-4-2-1 in one
hold; every run kept (load1 1.06–2.98 at start, the rest of the machine 0.23–0.42 cores).

| consumers × sandboxes | workers | `exec` median [min–p95–max], two runs | consumer CPU per `exec` | event loop busy |
|---|---|---|---|---|
| 1 × 8 | 2 | 6 114 [4 775–7 436–8 011]; 5 860 [4 401–6 950–7 453] | 602; 566 ms | 69; 68 % |
| 2 × 4 | 2 | 4 431 [3 627–5 180–5 556]; 4 319 [3 464–5 288–5 660] | 638–655 | 53 |
| 4 × 2 | 4 | 3 390 [2 988–4 108–4 180]; 3 241 [2 844–3 576–3 644] | 664–721 | 39–41 |
| 8 × 1 | 8 | 3 159 [2 887–3 376–3 450]; 3 239 [2 901–3 650–3 708] | 990–1 084 | 32–34 |
| 1 × 8, round 1's `ps` sampler (382 forks) | 2 | 7 971 [4 859–10 061–10 730] | 925 | 93 |

pdf alone (W2, paired below): 1 948–1 989 ms. The ~4.0 s that 8 at once add (6.0 vs 2.0):

- **1 → 2 consumers, ~1.6 s (1.4–1.8 over the four kept 1 × 8 / 2 × 4 differences; 2.0–2.1 with the
  dropped 1 × 8): splitting the process.** The worker count is 2 in both (from the pool's 4 calls per
  worker; the split did not count workers), but the step halves the thread's work and also the heap, GC
  and spawn cost per process.
- **2 → 4 consumers, ~1.1 s: not separated.** Each consumer has 2 calls instead of 4 AND each worker
  2 instead of 4 — the consumer's thread and the worker's stdin / main thread change together.
- **4 → 8 consumers, ~0.1 s**, the same two changes again.
- **8 × 1 is still ~1.2 s over alone**, with no consumer and no worker shared: the machine (11 cores
  of own CPU on 20 vCPUs; a consumer's CPU per `exec` 0.99–1.08 s against 0.65–0.74 alone); the cause is not shown.

So splitting the process takes ~1.6 s off the ~4.0 s; «the consumer's thread alone» is
refuted (8 × 1), and how much of the 2 → 4 step is the worker is not measured (it needs consumers
fixed and the calls per worker varied).

## The sampler's own cost, paired (round 2, W2)

Alternating in one hold, pdf, median ms [min–p95–max]:

| | without RSS sampling (`--no-sampler`) | with the `/proc` sampler |
|---|---|---|
| alone, 15 rounds | 1 989 [1 929–2 479–2 479]; 1 948 [1 908–2 015–2 015] | 1 962 [1 948–2 048–2 048]; 1 958 [1 923–2 017–2 017] |
| 8 at once, 5 rounds | 5 635 [4 530–6 558–6 665]; 5 528 [4 449–6 502–6 689] | 6 167 [4 881–7 201–7 456]; 5 689 [4 492–6 566–6 698] |

Alone: none measurable. At 8: +3 % and +9 % in the two pairs — not separated from noise by two
pairs, ≤ ~0.5 s. The README's concurrent rows carry it (they report the RSS peaks).

## Absolute public-API rows (round 2, W3)

In the README §Sandbox template, Linux x64 column: pdf alone 1 948–2 148 over the seven kept unprobed
runs (W2 1 948–1 989, W6 2 015 and 2 069, W3 2 148 the highest; the three probed 1 990–2 050), 4 at once 3 789, 8 at once
5 972 ms in W3, 5 528–6 284 over the seven kept unprobed runs; xlsx 4 / 8: 4 490 / 6 827 ms; 0 reruns, 0 lost; every run kept (load1 1.96–2.97, rest
0.19–0.36 cores). Round 1 had 4.7–5.1 / 7.4–8.6 / 8.6–8.7 s for pdf 4 / pdf 8 / xlsx 8.

## The worker retires after every template `exec`

Every call ran on a worker spawned for it (alone: 15 / 15, one `retire` frame per call; at 4 / 8:
one spawn per worker per round). Cause (backlog `distribution/isolate-host-worker-retires-after-each-template-run`):
the 256 MiB idle watermark (ADR-0563, since the pool's `641a3b4ed`) against a worker that handled
an 87.5 MB state — PR #500 review: RSS 768–853 MiB at the `report()` check (before the dispose),
586–670 MiB after it, the same before #488; the probe's `rss=1` mode (W7, kept: load1 2.48–2.80,
rest 0.29–0.79; the `retire` frame held back so the worker can be sampled): pdf 979 MiB at the
retire, 710 MiB 200 ms after the exit frame (isolate disposed), 705 after a full `gc()`; xlsx 879 /
690 / 685 — and it grows by 87–137 MiB per further `exec` if kept alive (pdf 705 → 1 274 after six,
xlsx 685 → 1 227); where that memory sits (allocator retention or live) is not measured. Its cost per `exec`: a `spawn()` on the consumer's thread (18–22 ms alone, 24–36 at 4, 47–49 at 8)
and the bundle's cold compile (109–114 ms CPU; 2.7–4 from the code cache).

## Phases (round 2; true medians, ms — `tools/table.mjs`)

pdf alone pools the calls of its three kept probed runs (W4.21 1 990, W6.9 2 050, W6.11 2 029 ms), pdf 8
of its three (W5.7 6 241, W6.13 5 862, W6.15 6 083); the other columns are one run each.

| phase | empty alone | 4 | 8 | pdf alone | 4 | 8 | xlsx alone | 4 | 8 |
|---|---|---|---|---|---|---|---|---|---|
| 1 consumer: waits for its thread (other sandboxes encoding / writing; the spawn) | 19 | 398 | 1 026 | 23 | 398 | 905 | 23 | 381 | 981 |
| 2 consumer: encodes the state (`snapshotFs`, 87.5 MB) | 170 | 145 | 163 | 163 | 169 | 164 | 165 | 145 | 170 |
| 3 consumer: writes the request (JSON, base64 117 MB, into the stream) | 84 | 85 | 84 | 85 | 87 | 84 | 85 | 83 | 89 |
| 5 queued + transferred to the worker (behind other lines on its stdin) | 104 | 978 | 1 798 | 99 | 1 016 | 1 792 | 100 | 958 | 1 863 |
| 6 worker: joins + parses the line (`toString`, `JSON.parse` 75 of it) | 187 | 192 | 188 | 186 | 186 | 192 | 192 | 186 | 203 |
| 7 worker: isolate + context | 3.3 | 5.7 | 3.7 | 3.0 | 3.1 | 3.4 | 2.9 | 3.5 | 3.5 |
| 8 worker: bridge + compile + bundle boot | 142 | 41 | 61 | 136 | 85 | 58 | 137 | 95 | 52 |
| 9 worker: decodes the base64 state | 81 | 83 | 84 | 79 | 83 | 87 | 84 | 82 | 92 |
| 10 isolate: restore (copy in + the guest's `restoreFs`) | 266 | 379 | 341 | 255 | 297 | 418 | 257 | 295 | 410 |
| 11 isolate: the guest run | 13 | 15 | 16 | 340 | 414 | 505 | 731 | 876 | 1 215 |
| 12 isolate: capture (the guest's `snapshotFs` + copy out) | 260 | 369 | 282 | 253 | 273 | 351 | 247 | 267 | 369 |
| 13 worker: frames the state (a copy) | 40 | 41 | 41 | 38 | 47 | 51 | 38 | 48 | 53 |
| 14 queued + transferred to the consumer (behind other states on fd 3) | 215 | 541 | 1 366 | 199 | 540 | 1 267 | 206 | 467 | 1 317 |
| 15 consumer: waits for its thread | 0.8 | 13 | 13 | 0.7 | 39 | 13 | 0.7 | 12 | 13 |
| 16 consumer: decodes the end state (`restoreFs`) | 177 | 164 | 178 | 170 | 168 | 172 | 167 | 169 | 175 |
| 17 consumer: applies it, `exec` settles | 0.2 | 0.2 | 0.1 | 0.2 | 0.1 | 0.1 | 0.1 | 0.2 | 0.1 |
| **wall** | **1 787** | **4 072** | **5 707** | **2 044** | **4 017** | **6 114** | **2 442** | **4 330** | **7 027** |
| Σ of medians / calls | 1 763 / 15 | 3 449 / 40 | 5 645 / 80 | 2 032 / 45 | 3 806 / 40 | 6 063 / 160 | 2 438 / 15 | 4 067 / 40 | 7 008 / 80 |

(Phase 4, «a fresh worker starting», was 0 in every call: it overlaps phases 2 and 3. From a worker's
process start to its stdin listener: medians 107–114 ms, `runs/r2/*.start.jsonl`, the probe's preload
included.)

Every run kept; load1 at start 1.81–3.00, the rest of the machine 0.5–1.8 cores. Consumer's event loop
busy, with the probe: alone 29–40 %, 4 at once 46–56 %, 8 at once 68–77 %. CPU of the span's own thread:
consumer encode 143–168, decode 160–175; worker `JSON.parse` 73–83, base64 34–42; compile 109–114 alone
(a cold worker), 2.7–4 at 4 / 8 (its code cache; phase 8 there mixes calls that wait on the first one's
cold compile, `child/main.ts:323`, with calls that arrive after it: bimodal).

Isolate CPU (isolated-vm's `cpuTime`), medians per run, alone → 8: pdf restore 211–220 → 276–316, run
333–343 → 453–483, capture 206–223 → 274–311: +27…+46 % over the three kept 8-at-once runs; xlsx (one run)
218 → 318, 719 → 1 145, 211 → 311; empty 229 → 255, 8 → 9, 210 → 228. Against the phase it sits in (the
phase also holds the copy across the isolate's boundary and the wait for the main thread): pdf restore
CPU is 0.85 of phase 10 alone and 0.72–0.78 at 8, capture 0.85–0.86 of phase 12 at both. Restore's and
capture's own two isolated-vm clocks (CPU, wall) agree; that says nothing about the phase. The guest
run's CPU / isolate wall (median gap): 1.00 alone, 0.88 (48 ms) at pdf-4, 0.96 / 0.94 / 0.81 (19 / 30 /
122 ms) at pdf-8, 0.98 (24 ms) at xlsx-8 — so at 8 up to ~0.2 of a run is not its thread's CPU; why is
not measured.

### What stretches from alone to 8 at once (pdf: 2.04 → 6.11 s, +4.07 s)

Phases 1, 5 and 14 — waiting for the consumer's thread, and queue + transfer through one worker stdin
and its fd 3 — take +3.64 s (23 → 905, 99 → 1 792, 199 → 1 267); restore, run and capture +0.43 s; the
rest ~0. Why those three stretch: the split above (splitting the process ~1.6 s, 2 → 4 not separated
~1.1 s, the machine ~1.2 s).

Indication only — `runs/r1/calib2.out.txt` fails the rule (rest of the machine 2.23 cores): 117 MiB
parent → child 105–109 ms, 88 MiB child → parent 46–55 ms, both threads idle; with the parent's thread
75 % busy 397 / 200 ms; 88 MiB × 20 copies 153 ms alone, 382 at 8 processes; a compute loop +3 %.
`#488`'s 7.6–7.8 s here was with the `ps` sampler; macOS 2.9 s and arm64-VM 6.0 s (README) too; not
re-measured.

## Projections for the three candidates (arithmetic — **projection, not measured**)

Baseline: the phase table's pdf alone 2 044 and pdf 8 6 114 ms. Every Mac (M3 Pro) value is taken once
as quoted (×1) and once ×2.8 — this box / that Mac on a warm empty-file `exec` (1 646–1 729 vs 596 ms), a
whole-`exec` ratio, not a per-span one. The difference on the wire, its decode and the result's way back
are taken as ≈ 0. Worker-side receiving / indexing of the template is not measured by anyone and is not
in any number: **every low end below is optimistic, none is a floor**.

Two worker lifetimes, both **conditions, neither measured**: **(a)** the worker retires after each run
as today; **(b)** it stays warm. Today's retire comes from what the 117 MB JSON / base64 path leaves
(586–710 MiB after the dispose); the layer removes that path, and ADR-0572 already counts held templates
in the idle watermark — which of (a) / (b) holds under the layer is not known. Between them lie **~320
ms of a pdf `exec` alone**: spawn 18–22 + start ~108 + admission ~80 + cold compile ~110–116.

Terms, each with its source:

| term | alone | 8 at once | source |
|---|---|---|---|
| consumer before the worker (spawn 18–22 in it) | 23 | 48–96 (two spawns of 47–49 on one thread) | phase 1; `spawn()` in the probe's outputs. (b): 1–3 |
| worker start → listening | 108 | 110 | `*.start.jsonl`, the probe's preload included; today hidden under encode + write, which the layer removes. (b): 0 |
| template admission, parent → child, 88 MiB | 79–82 | 79–82 (two workers in parallel, a free thread) – 160 (one after the other) | 105–109 ms for 117 MiB (the calibration above, an indication), idle threads, no framing. (b): 0 |
| isolate + context | 3 | 3 | phase 7 |
| compile + boot | 136 cold | 136 cold (requests now arrive together: every call waits for the first one's) | phase 8 alone; (b): 20–26 = the CPU of compile + boot on a cached worker (2.7–4 + 17–22), not a measured warm worker |
| guest run | 340 | 487–598 (per run; under today's contention) | phase 11 |
| the layer's own work in the isolate, net | 19–22 → 53–62 | 29–32 → 81–90 (four at once) | probe F, the four-library template, pdf: copy + index + run + capture over the run alone — **it contains restore and capture**; earlier versions of this page added ADR-0572's T95 restore 39–40 and capture 0.5–8 on top (counted twice, and for another template) |

### Template layer (ADR-0572)

Removed, pdf alone / 8 at once: 2 encode 163 / 164, 3 write 85 / 84, 5 queue to worker 99 / 1 792, 6 parse 186
/ 192, 9 base64 79 / 87, 10 restore 255 / 418, 12 capture 253 / 351, 13 frame 38 / 51, 14 queue to consumer
199 / 1 267, 16 decode 170 / 172, at 8 also 1's wait (905).

| pdf | (a) the worker retires | (b) the worker stays warm |
|---|---|---|
| alone (today 2 044) | 23 + 108 + 79–82 + 3 + 136 + 340 + 19–62 ≈ **710–755** | 1–3 + 3 + 20–26 + 340 + 19–62 ≈ **380–435** |
| 8 at once (today 6 114) | 48–96 + 110 + 79–160 + 3 + 136 + 487–598 + 29–90 ≈ **890–1 190** | 3 + 20–26 + 487–598 + 29–90 ≈ **540–720** |

Empty file alone: (a) 19 + 114 + 79–82 + 3 + 142 + 13 + 15–45 ≈ 385–420, (b) 1–3 + 3 + 20–26 + 13 + 15–45 ≈ 50–90
ms (today 1 787). The sharing parts of the split go with the state; whether the machine's own ~1.2 s
shrinks is not measured. Idle sandbox in the consumer: 86 MiB → 3 KiB (after a run boundary) … 4 290 KiB
(a whole walk; layer item, probe W, macOS). `writeFile` 10 KiB: 162–188 ms → O(the difference). Its own
measured numbers (2 × 2, v1, worker side, `memoryLimit` 256): macOS 33 / 218 / 192 / 312 / 477 ms empty /
pdf / docx / pptx / xlsx; Linux arm64 VM 41 / 273 / 219 / 382 / 573.

### Live isolate per turn (`…-live-isolate-per-turn`)

- **v2f** (files in the isolate; the restore point = the whole FS copied out, held by the consumer). Kept:
  run 340, the point ≈ 12 + 13 + 14 + 16: 253 + 38 + 199 + 170. **pdf alone ≈ 1 000; minus the probes' 0–26 %
  faster repeated run ≈ 910–1 000 ms**; at 8 not projected. Idle: the isolate in the worker (RSS +247–268 MiB per
  sandbox, macOS) and the point in the consumer (87.8 MB).
- **v2bs** (over the layer, lazy; the point 0.2–0.3 ms, 3 KB): the run × (0.74…1, the probes' ratio on the
  Mac): pdf alone ≈ **250–340 ms**, at 8 ≈ **360–600**; its sandbox's creation and first `exec` are not in it.
  Idle 22–74 MiB per sandbox in the worker (macOS); `memoryLimitMb` bounds the whole turn. Own numbers (2 × 2,
  worker side, macOS): v2f 8.8 / 157 / 138 / 276 / 354 ms (with a point 94 / 250 / — / — / 450); v2bs 8.7 / 168 / 146
  / 276 / 371.

### Lazy template reads (`…-template-lazy-read`, on the layer)

Against the layer's own numbers: minus its fixed per-run part (the empty file's 15–16 ms of probe F), plus
0…+100 ms of host reads (its item's estimate for pdf-lib: ~7 100 calls × ~14 µs; a Mac value). One scale for
both ends: ×1 (a) 693–797, (b) 367–479; ×2.8 (a) 698–990, (b) 372–672. pdf alone ≈ **(a) 690–990, (b)
370–670** — the layer's latency or worse. Its gain is memory: the isolate floor 103 → 19–23 MiB (probe L).

**«Which candidate first» does not change, because v2bs and lazy reads are built ON the layer** — not because
they are slower: v2bs is below layer (b) alone and at 8. v2f is the one candidate that needs no layer; alone
it is above both layer rows, at 8 it has no number. The worker's lifetime has to be settled with the layer.

## Not measured

macOS and Linux arm64 at this commit; the breakdown of a host write; docx / pptx by phase; first
`exec` of a sandbox (every number is a warm one, after one uncounted round); the candidates
themselves on this machine; 16 at once; a cgroup-limited consumer.

Raw outputs: `runs/r2/` (round 2: every run, kept, discarded or `dropped-*` — one split run judged
with a runner that missed forked consumers' CPU — with its load lines and verdict; `refused.txt`
with `ps` at the last refusal; `*.start.jsonl`: worker start / listening events), `runs/r1/` (round 1, withdrawn as above; `calib2.out.txt` there is the
calibration, outside the rule), `*.calls.json.gz` (each probed call's phases). `tools/`: `holds.sh` / `series.sh`
/ `run.sh` / `sub.py` (lock first, wait inside, the verdict; `SCRATCH`, `REPO`, `NODE24_BIN`),
`multi.mjs` (the split), `table.mjs` (this page's phase table and projection inputs), `agg.mjs` (the same per run dir), `calib.sh` and its
probes, `review-spawncost.mjs` (the review's fork-cost probe).
