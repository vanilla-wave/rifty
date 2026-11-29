# Where a sandbox `exec`'s time goes over the four-library template (Linux x64)

Input for the «resources» step (template layer ADR-0572 / `distribution/isolate-host-sandbox-template-layer`,
live isolate per turn `…-live-isolate-per-turn`, lazy template reads `…-template-lazy-read`). Extends
`../isolate-host-sandbox-lifecycle-probes/` (worker side, macOS / Linux arm64) with the whole path of
one `exec` through the public API, consumer included, on the consumer's platform. The cost table
itself: `packages/isolate-host/README.md` §Sandbox template.

**Machine:** Linux x64 under WSL2 (a VM: Intel i5-13600KF — 6 P-cores × 2 threads + 8 E-cores = 20
threads, the VM reports 10 × 2 — 27 GB), shared with other agent threads. Node 24.16.0, isolated-vm
7.0.2. **Commit:** product code = main `d57f31f18` (with #472, `guest.js` 7.46 MB); measuring script
`afd52fc55` (runs A–C) / `44ddfd2e1` (D on; output-only change). Not in: #485, #486 (in review —
they touch the guest's start and exit). Date 2026-11-29.

**Load rule:** every run under `flock /tmp/rifty-heavy.lock`, after waiting (≤ 10 min) for load1 ≤ 3;
`uptime` before and after, and the CPU the rest of the machine used meanwhile (Δ busy jiffies of
`/proc/stat` − this run's own CPU, as cores on average) in each raw output. A run that started
above ~3 is discarded (listed below), not averaged in. Load *after* includes the run's own threads
(8 at once: ~3–4 cores).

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
  medians of different calls). The probe's own cost: pdf alone 2 244 ms with it vs 2 164 without
  (+4 %); 4 at once 5 143 vs 5 070 (A at load 8.85, discarded) — see the table below.

Each `--concurrent` run: N sandboxes, the file written to each, one uncounted warm-up round, then
R rounds of N `exec`s at once (`Promise.all`); every option at its default (`memoryLimitMb` 503).
Alone = `--concurrent 1`. Light generator: pdf (the 4 / 8-at-once file of the README and of #488's
finding); heavy: xlsx (the longest guest run).

## The breakdown (medians, ms; runs A, B at load ≤ 3 before)

| phase | empty alone | empty 4 | empty 8 | pdf alone | pdf 4 | pdf 8 | xlsx alone | xlsx 4 | xlsx 8 |
|---|---|---|---|---|---|---|---|---|---|
| 1 consumer: waits for its thread (other sandboxes encoding / writing) | 21 | 493 | 1 020 | 20 | 482 | 977 | 19 | 488 | 952 |
| 2 consumer: encodes the state (`snapshotFs`, 87.5 MB) | 159 | 157 | 157 | 164 | 160 | 150 | 170 | 163 | 157 |
| 3 consumer: writes the request (JSON, base64 117 MB, into the stream) | 82 | 75 | 75 | 83 | 73 | 72 | 80 | 81 | 77 |
| 4 a fresh worker starting (until it listens on stdin, after the tail) | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 5 pipe → worker, until it has read the whole line | 132 | 1 713 | 2 375 | 149 | 1 535 | 2 207 | 138 | 1 552 | 2 125 |
| 6 worker: joins + parses the line (`toString`, `JSON.parse` 75 ms of it) | 181 | 188 | 183 | 191 | 185 | 188 | 187 | 190 | 194 |
| 7 worker: isolate + context | 2.9 | 2.8 | 2.8 | 3.0 | 3.8 | 3.4 | 3.3 | 4.5 | 4.7 |
| 8 worker: bridge + compile + bundle boot | 136 | 24 | 26 | 137 | 30 | 30 | 139 | 33 | 37 |
| 9 worker: decodes the base64 state | 77 | 83 | 79 | 81 | 80 | 81 | 83 | 79 | 86 |
| 10 isolate: restore (copy in + the guest's `restoreFs`) | 248 | 273 | 275 | 257 | 306 | 311 | 261 | 326 | 372 |
| 11 isolate: the guest run | 14 | 14 | 14 | 346 | 416 | 442 | 798 | 935 | 1 044 |
| 12 isolate: capture (the guest's `snapshotFs` + copy out) | 237 | 253 | 247 | 258 | 276 | 302 | 245 | 282 | 314 |
| 13 worker: frames the state (a copy) | 38 | 39 | 37 | 38 | 39 | 41 | 37 | 41 | 44 |
| 14 pipe → consumer, until it has read the exit frame | 310 | 954 | 1 747 | 330 | 1 145 | 2 173 | 318 | 1 000 | 2 223 |
| 15 consumer: waits for its thread | 4.1 | 34 | 34 | 4.7 | 33 | 32 | 4.2 | 34 | 32 |
| 16 consumer: decodes the end state (`restoreFs`) | 161 | 175 | 169 | 166 | 173 | 172 | 172 | 176 | 175 |
| 17 consumer: applies it, `exec` settles | 0.2 | 0.1 | 0.1 | 0.2 | 0.1 | 0.1 | 0.2 | 0.1 | 0.1 |
| **wall, median** | **1 807** | **4 812** | **6 925** | **2 244** | **5 143** | **7 353** | **2 709** | **5 536** | **7 883** |
| calls / load before | 15 / 3.76 ✗ | 40 / 2.98 | 80 / 2.74 | 15 / 2.87 | 40 / 8.85 ✗ | 80 / 2.84 | 15 / 2.81 | 40 / 2.97 | 80 / 2.99 |

✗ = discarded by the load rule (shown for shape only; re-runs: «Re-runs» below).

CPU of the thread each span ran on (medians, ms; alone / 4 / 8): consumer encode 161–167 / 158–166 /
154–158, decode 163–173 / 174–177 / 170–177; worker `JSON.parse` 74–77 at every N, base64 33–39;
compile 109–111 alone (a cold worker) / 2.7–3.1 / 2.8–3.7 (its code cache); isolate CPU = isolate
wall within 1–3 % in every isolate span (restore pdf 219 / 252 / 250, xlsx 224 / 254 / 287; capture
pdf 220 / 238 / 253; the guest run pdf 341 / 395 / 396, xlsx 785 / 867 / 959). The pool's own
frame handling (FrameReader copies): 135–153 ms of the consumer's thread per call at every N. The
consumer's event loop busy: 57–66 % alone, 87–88 % at 4, 93–95 % at 8.

## What stretches under concurrency, and why

Every call ran on a worker spawned for it (alone: 15 / 15, one `retire` frame per call; at 4 / 8:
one spawn per worker per round): after each template run the worker sends `retire` (RSS above
256 MiB at a sample that may precede its isolate's dispose — which sample is not recorded; new
backlog `distribution/isolate-host-worker-retires-after-each-template-run`); its cold compile is
phase 8 alone (~110 ms CPU), the first call per worker per round at 4 / 8.

From alone to 8 at once (pdf): wall +5.1 s. Phases 1, 5 and 14 give +5.1 s of it (20 → 977, 149 →
2 207, 330 → 2 173); every other phase together +0.2 s.

- **Not CPU starvation:** in every isolate span CPU time = wall time (no descheduling), and the
  isolate spans grow little: restore +21 % / capture +17 % / guest run +28 % (pdf 8 vs alone;
  xlsx +42 % / +28 % / +31 %). 8 runs use ≤ 8 isolate threads + 2 worker threads + the consumer on
  20 vCPUs; a compute loop pinned to each vCPU in turn takes 878–932 ms (no slow vCPU visible from
  inside the VM, though the host CPU has E-cores), 8 such loops at once +3 %.
- **Memory bandwidth: a small part.** Calibration (`calib.mjs`, load 2.95): a pure compute loop K
  processes at once: +3 % at K = 8, +6 % at 16; 88 MiB `Buffer.copy` × 20: 153 ms alone, 236 at 4,
  382 at 8 — the copy-heavy
  spans (restore, capture: copy + walk of 87.5 MB) grow 17–42 %, far less than copies alone would
  allow; the guest-run growth (+28–31 %) fits contention for cores and cache. Together ≤ ~0.3 s of
  the 5 s.
- **Not the pipe itself:** 117 MiB through a fresh Node child's stdin in 105–109 ms, 88 MiB back on
  fd 3 in 46–55 ms, both threads idle (`calib-pipe.mjs`; ~1.1 GB/s, ~1.7 GB/s); the same with the
  sender's thread busy 150 ms of every 200: 397 / 200 ms — a pipe moves only while both ends'
  threads are free.
- **The serial channels: the consumer's one thread and each worker's one stdin.** Phase 1 is the
  consumer encoding and writing the sandboxes before it one by one (~230 ms each, phases 2 + 3): at
  8 the last call waits ~1.7 s before its own encode. Phases 5 and 14 move bytes only while both
  ends' threads are free: the consumer's thread is 93–95 % busy at 8 (per call ~540 ms of spans 2,
  3, 16 and the pool's frame handling, plus the pipe I/O itself), and a worker's main thread reads
  its 4 calls' lines one after another through one stdin (stdin buffered at the last tail: 350 MB),
  each taking ~370 ms of that thread (phases 6, 9, 13 and the copies in 10, 12). The consumer's
  main thread's CPU per `exec` (`process.threadCpuUsage` over the rounds, D on): 945 ms alone (F,
  empty), 949–1 041 at 4 (H, F; pdf), 908–975 at 8 (E2, F) — the timed spans are ~540 ms of it, the rest the
  pipe I/O (117 MB out, 88 MB in, in 64 KiB pipe writes and reads) and GC. 8 × ~0.95 s ≈ 7.6 s of one
  thread per round: the 8-at-once median (7.4–8.6 s) is this thread's queue.
- #488's 8-at-once median 7.6–7.8 s here (load 3–6, `--rounds 20`, PR #488) is this; macOS 2.9 s
  and arm64-in-VM 6.0 s (README, 2026-11-25/27) are not re-measured, and their phases are unknown —
  the arm64 VM had 4 CPUs (so the isolate spans would stretch more), macOS a faster single thread.
  Whether the retire-per-run happens there is not known either.

## Projections for the three candidates (arithmetic on the phases above — **projection, not measured**)

pdf, medians from the breakdown. «Removed» = the candidate's own item / ADR says the phase goes;
«substituted» = the candidate's own measured cost for that phase, quoted with its machine.

### Template layer (ADR-0572)

The state on the wire is the sandbox's own difference (rows, KB here), the template one ivm copy into
each run's isolate, sent to a worker once (§1, §3, §5).

- Removed (pdf alone / 8): 2 encode 164 / 150, 3 write 83 / 72, 5 pipe → worker 149 / 2 207, 6 parse
  191 / 188, 9 base64 81 / 81, 13 frame 38 / 41, 14 pipe → consumer 330 / 2 173, 16 decode 166 / 172,
  1 the consumer's wait for other sandboxes' encodes — / 977. Σ 1 202 / 6 061 ms.
- Substituted: 10 restore 257 → 39–40 ms (template copy + index, ADR-0572 §3, M3 Pro, T95 72.5 MB);
  12 capture 258 → 0.5–8 ms (same); 11 the run +16…+39 ms (probe F, four libraries, M3 Pro; four at
  once +8…+32).
- Kept: 7 isolate 3, 8 boot 137 alone (the retire: a cold compile; 30 at 8), 11 the run 346 / 442.
- **pdf `exec` alone ≈ 20 + 3 + 137 + 40 + 346 + (16…39) + (0.5…8) ≈ 560–590 ms (measured today
  2 244); at 8 ≈ 3 + 30 + 40 × 1.2 + 442 + (8…32) + (0.5…8) ≈ 530–565 ms (today 7 353)** — the
  consumer's thread would carry ~0 per call, so phases 1/5/14 do not form; the isolate spans' own
  stretch at 8 (×1.2–1.3) is applied. Empty file alone ≈ 20 + 3 + 137 + 40 + 14 + 15 ≈ 230 ms (today
  1 807). Without the retire (backlog item; a warm worker): phase 8 ≈ 20 ms → −117 ms alone.
- Idle sandbox in the consumer: 86.3 MiB → the entries touched since its last run plus its marked
  directories: 3 KiB after a run boundary, ≤ 4 290 KiB for a whole walk (layer item, probe W, macOS).
  `writeFile` 10 KiB: 165–170 ms (an encode of the whole state) → O(the difference) (absorbs
  `…-sandbox-write-cost-per-state`).
- Its own measured numbers: the lifecycle probes' 2 × 2 cell «fresh isolate + template layer» (v1,
  worker side, `memoryLimit` 256): macOS 33 / 218 / 192 / 312 / 477 ms empty / pdf / docx / pptx /
  xlsx; Linux arm64 VM (v1 cost table) 41 / 273 / 219 / 382 / 573 — the worker side only, no
  consumer, no retire.

### Live isolate per turn (`…-live-isolate-per-turn`)

The files live in the isolate for the turn; an `exec` is a new context in it; correctness needs a
restore point (its item, the probes' §haunt). Two forms measured by the probes:

- **v2f** (files in the live isolate: today's template form). Removed per `exec`: 2, 3, 5, 6, 9 (no
  request state), 7, 8 (no new isolate, no boot), 10 restore. Kept: the restore point = the whole FS
  copied out (its 81–83 ms alone, macOS ≈ phase 12's walk + copy; here phase 12 258) and, held by the
  consumer, 13 + 14 + 16 (frame, pipe, validate 87.8 MB: today 38 + 330 + 166). **pdf alone ≈ 2 244
  − (164 + 83 + 149 + 191 + 81 + 3 + 137 + 257) ≈ 1 180 ms; minus its faster repeated run (0–26 %
  of phase 11, the probes) ≈ 1 090–1 180.** At 8 half the consumer's per-call work stays (decode
  + frame handling ≈ 310 ms): ≥ 8 × 310 ≈ 2.5 s of its thread per round. Idle: the worker holds the
  isolate (RSS +247–268 MiB per sandbox, macOS) and the consumer the point (87.8 MB).
- **v2bs** (over the layer, lazy reads; its point 0.2–0.3 ms, 3 KB). Removed: everything but the
  run and a small call. **pdf alone ≈ phase 11 × (0.74…1) ≈ 260–350 ms; at 8 ≈ 330–440.** Idle:
  22–34 MiB per sandbox after one generator, 55–74 after four, in the worker (macOS); `memoryLimitMb`
  then bounds the sandbox's whole turn, not one run (its item's contract change).
- Its own measured numbers (2 × 2, worker side): macOS v2f 8.8 / 157 / 138 / 276 / 354 ms without a
  point, 94 / 250 / — / — / 450 with it (empty / pdf / xlsx); v2bs 8.7 / 168 / 146 / 276 / 371.

### Lazy template reads (`…-template-lazy-read`, on top of the layer)

Removes the template's copy into each isolate (the layer's restore, ~40 ms) for three sync host
functions per stat / read / readdir. Probe L (T95, M3 Pro): pdf-lib 406 vs 454 ms (`views`), semver
80 vs 190; its item's estimate without a guest cache: pdf-lib's `require` ≈ 6 200 stats + 915 reads
× ~14 µs ≈ +100 ms. **pdf alone ≈ the layer's 560–590 − 40 + (0…100) ≈ 520–650 ms** — latency
about the layer's. What it changes is memory: an isolate's floor 103 → 19–23 MiB (probe L), so the
default `memoryLimitMb` (today 503 over this template) and the workers' RSS ceiling (256 + 3 × Σ
`memoryLimitMb`) could fall — not projected here.

## Re-runs and agreement

Each row's runs (median ms; load1 before; the rest of the machine's CPU, cores):

| row | runs | verdict |
|---|---|---|
| empty alone, probe | A 1 807 (3.76 ✗), F 1 817 (2.89; 2.45) | agree; F kept |
| pdf alone | A probe 2 244 (2.87; 1.96), C no probe 2 164 (2.80; 1.22), table D / E 2 086 / 2 045 (n 15, serial `exec`s of one sandbox) | agree within the probe's ~4 % |
| pdf 4 at once | A probe 5 143 (8.85 ✗), F probe 5 359 (2.89; 3.61), C no probe 5 070 (2.25; 0.90), H no probe 4 681 (2.71; 2.41) | agree within spread (each run's min–max ~3.3–9.0 s) |
| pdf 8 at once | B probe 7 353 (2.84; 1.12), C 7 970 (2.93; 3.98), E2 8 602 (2.95; 3.43) | medians up to 1.25 s apart, inside each run's spread (4.7–11.9 s), in the order of the other work's CPU: the consumer's single thread is this row's bottleneck, so a core taken from it shows directly. Published as the range with that column, not one number |
| xlsx 8 at once | B probe 7 883 (2.99; 1.34), C 8 697 (2.64; 2.55), F 8 638 (2.86; 1.96) | C and F agree; B quieter |
| empty 8 at once | B probe 6 925 (2.74; 0.57), E2 8 115 (2.95; 4.37) | as pdf 8 |
| table | D (2.97; 1.40), E (2.76; 3.74, after 11.8), H (5.59 ✗; 2.85) | D and E: every row within the other's spread but xlsx — E 2 692 with a 9.3 s outlier, run last as the machine's load climbed to 11.8: discarded. H started above the rule (its 10-min wait ran out), discarded; it reads 0–6 % under D (pptx 7 %: 1 669 / 1 981 / 1 980 / 1 902 / 2 348). The xlsx row stands on D alone |

The probe's own cost: pdf alone +4 % (2 244 vs 2 164); at 4 / 8 not separable from the other work's
CPU (the probe runs were the quieter ones). Before #472 (`fcb7bbb31`, raw `runs/pre472-*`; not used):
alone empty / pdf / xlsx 1 869 / 2 151 / 2 559, 4 at once 4 598 / 5 164 / 5 051, the same phase
shape. Discarded and kept runs are all in `runs/`, with their load lines.

## Not measured

macOS and Linux arm64 at this commit; the breakdown of a host write; docx / pptx by phase; first
`exec` of a sandbox (every number is a warm one, after one uncounted round); the candidates
themselves on this machine; 16 at once; a cgroup-limited consumer.

Raw outputs: `runs/*.out.txt` (every run, kept or discarded, with its load lines; `calib.out.txt`
at load 5.71 is discarded, `calib2.out.txt` kept), `runs/*.calls.json.gz` (each probed call's
phases). `tools/`: `series.sh` / `run.sh` (the lock-wait-load wrapper; `SCRATCH`, `REPO`,
`NODE24_BIN`), `agg.mjs` (the breakdown table from `calls.json` files), `calib.sh` and its probes.
