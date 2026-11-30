# Where a sandbox `exec`'s time goes over the four-library template (Linux x64)

Input for the «resources» step (template layer ADR-0572 / `distribution/isolate-host-sandbox-template-layer`,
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
own CPU; from W1 on all descendants counted through a subreaper, `tools/sub.py` — W2 and round 1 ran
before it: orphaned workers' CPU counted there as foreign, so their «rest of machine» is an upper
bound and round 1's reading of it as other work's CPU is withdrawn); `uptime` before / after
and the verdict in each raw output. A difference (the sampler's cost, the probe's) is measured
paired: alternating in one hold.

Round 2's discards: one run (W8's second table pass, the rest of the machine 2.08 cores); one split
run `dropped-*` (6 394 ms, 1 × 8: a runner that missed forked consumers' CPU; a second was cut off unfinished). Refusals for load (no run; re-run
later and kept): W4.16 pdf / W4.17 xlsx alone in the hold that began 22:53 (load 17.8 / 6.2), W4.1 pdf alone at
23:36 (load 4.49) — `runs/r2/refused.log`, with `ps` at the last one. One run was interrupted at
23:01 (I stopped the chain because of the load, taking the window for over; it was not). Foreign load 23:02–23:17
(another thread's install / vitest / tsc, its own report): no run of ours started in that window.

**Round 1 is withdrawn for every concurrent row and every consumer phase.** Its script sampled the
workers' RSS by forking `ps -A` every ≥ 50 ms from the measuring process (already on main since
PR #488), and each fork took the consumer's thread in proportion to its RSS (PR #500 review, round
1): pdf at 8 at once 7 971 ms with that sampler against 5 860–6 114 without (split K = 1 below),
the consumer's CPU per `exec` 925 against 566–602 ms, its event loop 93 against 68–69 %. Round 2
reads `/proc/<pid>/status` instead (~15 µs a sample, no process spawned). The serial table rows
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
  (none were). Σ of the phases' **medians** differs from the median wall by up to 10 % (empty 4; ≤ 4.2 % elsewhere) (the
  medians of different calls). The probe's own cost, paired (W6, alternating in one hold, pdf): alone 2 050 / 2 029 ms with it,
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

- **1 → 2 consumers, ~1.6 s: the consumer's one thread.** The only step that changes one thing (the
  worker count is 2 in both — from the pool's 4 calls per worker; the split did not count workers).
- **2 → 4 consumers, ~1.1 s: not separated.** Each consumer has 2 calls instead of 4 AND each worker
  2 instead of 4 — the consumer's thread and the worker's stdin / main thread change together.
- **4 → 8 consumers, ~0.1 s**, the same two changes again.
- **8 × 1 is still ~1.2 s over alone**, with no consumer and no worker shared: the machine (11 cores
  of own CPU on 20 vCPUs; a consumer's CPU per `exec` 0.99–1.08 s against 0.65–0.74 alone). Memory
  traffic is consistent with the calibration (88 MiB copies 153 → 382 ms at 8 processes, a compute
  loop +3 %; `runs/r1/calib2.out.txt`), not shown by it.

So sharing one consumer thread costs at least ~1.6 s of the ~4.0 s; «the consumer's thread alone» is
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

In the README §Sandbox template, Linux x64 column: pdf alone 2 148, 4 at once 3 789, 8 at once
5 972 ms; xlsx 4 / 8: 4 490 / 6 827 ms; 0 reruns, 0 lost; every run kept (load1 1.96–2.97, rest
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
and the bundle's cold compile (108–114 ms CPU; 2.7–3.7 from the code cache).

## Phases (round 2, W4 / W5; medians, ms; pdf alone from W6's first probed run)

| phase | empty alone | 4 | 8 | pdf alone | 4 | 8 | xlsx alone | 4 | 8 |
|---|---|---|---|---|---|---|---|---|---|
| 1 consumer: waits for its thread (other sandboxes encoding / writing) | 19 | 497 | 1 028 | 23 | 501 | 1 027 | 23 | 472 | 1 085 |
| 2 consumer: encodes the state (`snapshotFs`, 87.5 MB) | 170 | 145 | 163 | 163 | 169 | 168 | 165 | 145 | 170 |
| 3 consumer: writes the request (JSON, base64 117 MB, into the stream) | 84 | 85 | 84 | 85 | 88 | 85 | 85 | 83 | 89 |
| 5 queued + transferred to the worker (behind other lines on its stdin) | 104 | 1 072 | 1 819 | 99 | 1 093 | 1 899 | 100 | 1 067 | 1 935 |
| 6 worker: joins + parses the line (`toString`, `JSON.parse` 75 of it) | 187 | 193 | 188 | 189 | 186 | 198 | 192 | 186 | 204 |
| 7 worker: isolate + context | 3.3 | 8.0 | 3.7 | 3.1 | 3.1 | 3.6 | 2.9 | 3.8 | 3.5 |
| 8 worker: bridge + compile + bundle boot | 142 | 42 | 70 | 136 | 133 | 129 | 137 | 131 | 55 |
| 9 worker: decodes the base64 state | 81 | 83 | 84 | 80 | 84 | 89 | 84 | 82 | 92 |
| 10 isolate: restore (copy in + the guest's `restoreFs`) | 266 | 382 | 342 | 258 | 298 | 439 | 257 | 297 | 412 |
| 11 isolate: the guest run | 13 | 15 | 16 | 348 | 414 | 527 | 731 | 882 | 1 216 |
| 12 isolate: capture (the guest's `snapshotFs` + copy out) | 260 | 409 | 285 | 260 | 275 | 380 | 247 | 267 | 370 |
| 13 worker: frames the state (a copy) | 40 | 41 | 41 | 37 | 48 | 54 | 38 | 48 | 53 |
| 14 queued + transferred to the consumer (behind other states on fd 3) | 215 | 541 | 1 370 | 202 | 541 | 1 318 | 206 | 474 | 1 320 |
| 15 consumer: waits for its thread | 0.8 | 13 | 13 | 0.8 | 39 | 13 | 0.7 | 12 | 13 |
| 16 consumer: decodes the end state (`restoreFs`) | 177 | 164 | 178 | 171 | 168 | 175 | 167 | 170 | 175 |
| 17 consumer: applies it, `exec` settles | 0.2 | 0.2 | 0.1 | 0.2 | 0.1 | 0.1 | 0.1 | 0.2 | 0.1 |
| **wall** | **1 787** | **4 093** | **5 711** | **2 050** | **4 019** | **6 246** | **2 442** | **4 357** | **7 028** |
| Σ of medians / calls | 1 763 / 15 | 3 692 / 40 | 5 684 / 80 | 2 057 / 15 | 4 040 / 40 | 6 506 / 80 | 2 438 / 15 | 4 318 / 40 | 7 193 / 80 |

(Phase 4, «a fresh worker starting», was 0 in every call: it overlaps phase 2.)

Every run kept; load1 at start 1.91–3.00, the rest of the machine 0.5–1.8 cores (empty 8 at 1.84).
Event loop busy of the consumer, with the probe: alone 33 %, 4 at once 46–56 %, 8 at once 68–77 %.
CPU of the span's own thread, medians ms (alone / 4 / 8): consumer encode 143–168 / decode 160–175
at every N; worker `JSON.parse` 73–83, base64 34–42; compile 109–114 alone (a cold worker),
2.7–4 at 4 / 8 (its code cache; phase 8 at 4 / 8 is mostly calls waiting on the first one's cold
compile, `child/main.ts:323`). Isolate CPU: restore 218–229 / 232–255 / 255–320 (pdf 220 / 239 /
318, xlsx 218 / 243 / 320); capture 210–223 / 214–237 / 229–314; the guest run pdf 343 / 366 / 483,
xlsx 719 / 824 / 1 150 — at 8 the isolate spans' CPU is 40–44 % (pdf), 46–60 % (xlsx), 6–11 % (empty) more than alone. Restore and
capture: CPU = wall in every call (0 of 80 more than 3 % off). The guest run: median CPU / wall 0.88
at pdf-4 (29 of 40 calls more than 3 % under; wall − CPU median 49 ms), 0.96 at pdf-8 (43 of 80;
20 ms), 0.98 at xlsx-8 (35 of 80; 25 ms) — its isolate waits and its own thread's time (GC, timer
deliveries) sit inside it; alone 0.997.

### What stretches from alone to 8 at once (pdf: 2.05 → 6.25 s, +4.2 s)

Phases 1, 5 and 14 — waiting for the consumer's thread, and queue + transfer through one worker
stdin and its fd 3 — take +3.9 s (23 → 1 027, 99 → 1 899, 202 → 1 318). The isolate's restore, run
and capture take +0.5 s (their CPU +40–44 %: the same work costs more). The rest: +0.1 s.

- **Why those three stretch: the split above.** They grow because the threads at both ends are
  shared — the consumer's one thread (≥ 1.6 s of the excess), that thread and a worker's one stdin and
  main thread together (1.1 s, not separated) — and everything costs more at once (1.2 s).
- **The isolate spans' extra CPU** (+40–60 % at 8, pdf and xlsx): not descheduling, consistent with memory traffic
  (restore / capture CPU = wall). Calibration: 88 MiB × 20 copies 153 ms alone, 382 at 8 processes;
  a compute loop +3 %.
- **The pipe itself is not the limit** (calibration, round 1 `calib2`, idle threads): 117 MiB in
  105–109 ms, 88 MiB back 46–55 ms; the sender's thread 75 % busy: 397 / 200 ms. Phases 5 and 14
  mix the pipe's share with the queue's.
- `#488`'s 7.6–7.8 s here was with the `ps` sampler; without it 8 at once is 5.5–6.2 s (W2 / W3 /
  W6). macOS 2.9 s and arm64-VM 6.0 s (README) were also taken with a `ps` sampler; not re-measured.

## Projections for the three candidates (arithmetic on the phases above — **projection, not measured**)

Baseline: today's pdf alone 2 050, pdf 8 at once 6 246 ms (the phase table; API rows without the
probe: 1 962–2 069 and 5 972–6 284). «Removed» = the candidate's item / ADR says the phase goes;
«substituted» = the candidate's own measured cost for it, as quoted (M3 Pro) and scaled ×2.8 (this
box / that Mac on a warm empty-file `exec`, 1 646–1 729 vs 596 ms: a whole-`exec` ratio, not a
per-span one). The difference on the wire and the decode of changed files are taken as ≈ 0. Two
worker lifetimes: **(a)** today's retire stays, so every `exec` (alone) / every worker per round (at
8) pays a new worker, its cold compile, and the template's admission (one ~88 MB frame: raw pipe
46–55 ms here, both threads idle — a lower bound: no framing, no worker-side index, no busy thread); **(b)** the watermark changes and the worker stays warm. A worker
holding the template stays above 256 MiB for good (backlog
`distribution/isolate-host-worker-retires-after-each-template-run`), so ADR-0572 §1 has to change the
watermark in any case — (b) is what that change would give, (a) the layer without it. Both at-8 rows keep the run's 527 ms
measured under today's contention.

### Template layer (ADR-0572)

Removed, pdf alone / 8: 2 encode 163 / 168, 3 write 85 / 85, 5 queue to worker 99 / 1 899, 6 parse
189 / 198, 9 base64 80 / 89, 13 frame 37 / 54, 14 queue to consumer 202 / 1 318, 16 decode 171 / 175,
1 wait for other encodes — / 1 027 (alone its 23 is mostly the worker's spawn and stays in (a)) —
Σ 1 026 / 5 013 ms. Substituted: 10 restore 258 / 439 → 39–40
ms (template copy + index, ADR-0572 §3) ×1…2.8 = 39–112; 12 capture 260 / 380 → 0.5–8 ms ×1…2.8;
11 the run +16…+39 ms (probe F) ×1…2.8 = +16…+109. Kept: 7 isolate 3–4, 11 the run 348 / 527.

| pdf | (a) retire as today | (b) warm worker |
|---|---|---|
| alone | 23 + 3 + cold boot 136 + admission ~55 + restore 39–112 + run 348 + 16–109 + capture 0.5–22 ≈ **620–810** | 3 + warm boot ~20 + restore 39–112 + run 348 + 16–109 + capture 0.5–22 ≈ **430–615** |
| 8 at once | 4 + boot 129 (the shared cold compile) + admission ~55 per worker (4 calls wait for one) + restore ×1.7 (its wall at 8) 66–190 + run 527 + 16–109 + capture ×1.5 1–33 ≈ **800–1 050** | 4 + ~25 + 66–190 + 527 + 16–109 + 1–33 ≈ **640–890** |

Today 2 050 / 6 246: the sharing parts of the excess (split: 1.6 s + the unseparated 1.1 s) go
with the state; whether the machine's own part (1.2 s) shrinks is not measured. Empty file alone
(a) ≈ 19 + 3 + 142 + 55 + 39–112 + 14 + 16–109 + 0.5–22 ≈ 290–480 ms (today 1 787). Idle sandbox in
the consumer: 86 MiB → 3 KiB (after a run boundary) … 4 290 KiB (a whole walk; layer item, probe W,
macOS). `writeFile` 10 KiB: 162–188 ms → O(the difference) (absorbs `…-sandbox-write-cost-per-state`).
Its own measured numbers: the lifecycle probes' 2 × 2 (v1, worker side, `memoryLimit` 256), macOS
33 / 218 / 192 / 312 / 477 ms empty / pdf / docx / pptx / xlsx; Linux arm64 VM 41 / 273 / 219 / 382 /
573 — the worker side only.

### Live isolate per turn (`…-live-isolate-per-turn`)

A new context per `exec` over the same files; correctness needs a restore point (its item, the probes'
§haunt).

- **v2f** (files in the isolate, the product's form; the point = the whole FS copied out, held by the
  consumer). Removed: 1 (wait for encodes), 2, 3, 5 (the request's state), 6, 7, 8, 9, 10. Kept: run
  348, the point's copy ≈ phase 12 (260 / 380) + 13 + 14 + 16 (frame, transfer, validate: 37 + 202 +
  171 alone). **pdf alone ≈ 2 057 − 1 036 (1, 2, 3, 5–10) ≈ 1 020; minus its faster repeated run
  (0–26 % of phase 11) ≈ 930–1 020 ms**; at 8 the consumer's share of phases 13, 14, 16 stays (88 MB back per call), the
  request's (2, 3, 5) goes; what that leaves at 8 is not projected. Idle: the isolate in the
  worker (RSS +247–268 MiB per sandbox, macOS) and the point in the consumer (87.8 MB).
- **v2bs** (over the layer, lazy; the point 0.2–0.3 ms, 3 KB): per `exec` ≈ phase 11 × (0.74…1) plus a
  small call: pdf alone ≈ **260–350 ms**, at 8 ≈ **390–530**. Idle 22–74 MiB per sandbox in the worker
  (macOS); `memoryLimitMb` bounds the whole turn. Its own measured numbers (2 × 2, worker side,
  macOS): v2f 8.8 / 157 / 138 / 276 / 354 ms (with a point 94 / 250 / — / — / 450 empty / pdf / — / — /
  xlsx); v2bs 8.7 / 168 / 146 / 276 / 371.

### Lazy template reads (`…-template-lazy-read`, on the layer)

The layer's restore (39–112 ms, scaled as above) goes; three host functions per stat / read / readdir
come: its item's estimate without a guest cache, pdf-lib's `require` ≈ 6 200 stats + 915 reads × ~14 µs
≈ +100 ms (probe L, T95: 406 vs 454 ms, measured on the Mac). pdf alone ≈ (a) 510–870, (b) 320–680
ms — the layer's latency. Its gain is memory: the isolate floor 103 → 19–23 MiB (probe L), so the
default `memoryLimitMb` (503) and the workers' RSS ceiling could fall.

**«Which candidate first» does not change**: the layer removes the state from the wire and the shared
threads, which is most of what 8 at once adds; a live isolate with a restore point removes the
request side but keeps the state's way back; lazy reads change memory, not latency. The worker's
retire (backlog) has to be decided with whichever is picked: it is ~130 ms of every `exec` alone
(the spawn 18–22 ms + the cold compile ~110) and the layer raises the worker's resident set further.

## Not measured

macOS and Linux arm64 at this commit; the breakdown of a host write; docx / pptx by phase; first
`exec` of a sandbox (every number is a warm one, after one uncounted round); the candidates
themselves on this machine; 16 at once; a cgroup-limited consumer.

Raw outputs: `runs/r2/` (round 2: every run, kept, discarded or `dropped-*` — one split run judged
with a runner that missed forked consumers' CPU — with its load lines and verdict; `refused.log`
with `ps` at each refusal), `runs/r1/` (round 1, withdrawn as above; `calib2.out.txt` there is the
kept calibration), `*.calls.json.gz` (each probed call's phases). `tools/`: `holds.sh` / `series.sh`
/ `run.sh` / `sub.py` (lock first, wait inside, the verdict; `SCRATCH`, `REPO`, `NODE24_BIN`),
`multi.mjs` (the split), `agg.mjs` (the breakdown table from `calls.json`), `calib.sh` and its
probes, `review-spawncost.mjs` (the review's fork-cost probe).
