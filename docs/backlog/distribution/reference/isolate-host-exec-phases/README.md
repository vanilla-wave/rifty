# Where a sandbox `exec`'s time goes over the four-library template (Linux x64)

Input for the «resources» step (template layer ADR-0572 / `distribution/isolate-host-sandbox-template-layer`,
live isolate per turn `…-live-isolate-per-turn`, lazy template reads `…-template-lazy-read`). Extends
`../isolate-host-sandbox-lifecycle-probes/` (worker side, macOS / Linux arm64) with the whole path of
one `exec` through the public API, consumer included, on the consumer's platform. The cost table
itself: `packages/isolate-host/README.md` §Sandbox template.

**Machine:** Linux x64 under WSL2 (a VM: Intel i5-13600KF — 6 P-cores × 2 threads + 8 E-cores = 20
threads; the VM reports 10 × 2 — 27 GB), shared with other agent threads. Node 24.16.0, isolated-vm
7.0.2. **Commit:** product code = main `d57f31f18` (with #472, `guest.js` 7.46 MB; identical in
the merged head, `8c6f51d2d` on); measuring scripts at the head named in each raw output's series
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
own CPU, all its descendants counted through a subreaper, `tools/sub.py`); `uptime` before / after
and the verdict in each raw output. A difference (the sampler's cost, the probe's) is measured
paired: alternating in one hold.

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
  (none were). Σ of the phases' **medians** differs from the median wall by up to 7 % (the
  medians of different calls). The probe's own cost: paired (W6), pending. `rss=1` (W7 only): the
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

- **~1.6 s the consumer's one thread**: 1 → 2 consumers over the same 2 workers.
- **~1.1 s sharing a worker** — one stdin and one main thread carrying 4 calls' 117 MB request lines
  and 88 MB states (§Phases: per call ~370 ms of that thread): 2 → 4 workers, 4 → 2 calls each.
  (4 → 8 workers: −0.1 s.)
- **~1.2 s the machine itself**: at 8 × 1 nothing is shared but the machine, 11 cores of own CPU on
  20 vCPUs, and the same per-call work costs each consumer 0.99–1.08 s of CPU instead of 0.57–0.6 —
  memory traffic and shared cores (memcpy of 88 MiB × 20: 153 ms alone, 382 at 8 processes;
  compute +3 %; `runs/r1/calib2.out.txt`), not waiting.

So the consumer's single thread is the largest part (~40 %), not the cause alone.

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
586–670 MiB after it, the same before #488; the probe's `rss=1` smoke (load 3.45): 981 at the
retire, 712 MiB 200 ms later, 708 after `gc()`, growing ~90–100 MiB per `exec` if kept alive (W7:
pending). Its cost per `exec`: a `spawn()` on the consumer's thread (18–19 ms alone, 53–62 at 8)
and the bundle's cold compile (108–114 ms CPU; 2.7–3.7 from the code cache).

## Phases (round 2: W4 / W5 — in progress)

Phase names (`scripts/exec-phases/breakdown.mjs`): «queued + transferred to the worker (behind other
lines on its stdin)» and «queued + transferred to the consumer (behind other states on fd 3)» are
mostly waiting, not the pipe: phase 5 starts when the request's tail is handed to the stream, with
up to 350 MB of other calls' lines buffered ahead of it on the same stdin, and ends when the
worker's handler reads its newline; phase 14 the reverse.

Kept so far: empty file alone (W4, load 2.89, rest 0.53; median ms): consumer waits 19, encodes
170, writes 84; to the worker 104; worker parse 187, isolate 3, compile + boot 142 (cold), base64
81; restore 266, guest run 13, capture 260; frames 38; to the consumer 215; consumer decode 177;
wall 1 787 (Σ medians 1 763). The other files and N: pending W4 / W5; round 1's table is withdrawn
(its consumer spans and phases 1 / 5 / 14 carried the sampler; alone its worker-side spans differ
≤ 12 % from W4's).

## Projections for the three candidates — pending W4 / W5

Re-derived from round 2's phases when W4 / W5 are in, with the review's corrections: each number
states its worker lifetime — (a) today's retire after every `exec` (a template-holding worker is
above 256 MiB for good, so under ADR-0572 §1 the template's admission to a new worker, one binary
frame of ~88 MB, and the shared cold compile — 8 small requests on 2 fresh workers: one cold
compile per worker, 3 calls waiting on it, `child/main.ts:323` — come with every `exec` / round)
or (b) a changed watermark (a warm worker); the M3 Pro values the candidates' ADR / probes give
(restore 39–40 ms, capture 0.5–8 ms, run +16…+39 ms) both as quoted and scaled by this machine's
ratio to that Mac on the same worker-side span; the difference on the wire and the decode of
changed files taken as ≈ 0 (stated). Round 1's projections are withdrawn with its baseline.

## Not measured

macOS and Linux arm64 at this commit; the breakdown of a host write; docx / pptx by phase; first
`exec` of a sandbox (every number is a warm one, after one uncounted round); the candidates
themselves on this machine; 16 at once; a cgroup-limited consumer.

Raw outputs: `runs/r2/` (round 2: every run, kept, discarded or `dropped-*` — two split runs judged
with a runner that missed forked consumers' CPU — with its load lines and verdict; `refused.log`
with `ps` at each refusal), `runs/r1/` (round 1, withdrawn as above; `calib2.out.txt` there is the
kept calibration), `*.calls.json.gz` (each probed call's phases). `tools/`: `holds.sh` / `series.sh`
/ `run.sh` / `sub.py` (lock first, wait inside, the verdict; `SCRATCH`, `REPO`, `NODE24_BIN`),
`multi.mjs` (the split), `agg.mjs` (the breakdown table from `calls.json`), `calib.sh` and its
probes, `review-spawncost.mjs` (the review's fork-cost probe).
