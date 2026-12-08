/**
 * Acceptance (issue #256, epic project-open-drain-latency invariant I3,
 * ADR-0358, item vfs/opfs-parallel-write-through-drain).
 *
 * Gate (every lane): the durability drain is parallel and no native work
 * grew — exact counts no runner moves, on a slice of the committed 26 811-file
 * gravity-ui manifest (real paths+sizes, procedural bytes): calls of the
 * observed native OPFS methods (fixtures/opfs-call-observer.ts) equal what the
 * manifest implies, peak in flight 16 (a serial drain peaks at 1), an op
 * awaited under its own flush calls what it calls batched and an empty flush
 * calls nothing (flush() does no observed I/O); clean flush ledger and a
 * fresh-surface WHOLE-TREE durability proof (exact ENTRY equality, files +
 * dirs, BYTE-EXACT reads of ALL files, fault-classes.md exact-bytes).
 * Gate-blind: wall-clock — a flush() cost with no observed call (CPU, timer,
 * unobserved API), empty or pending, and the drain's speed; nightly rows only.
 *
 * Nightly only (RIFTY_NIGHTLY=1, nightly.yml; the user, 2026-12-08: the
 * wall-clock proof leaves the gate): on the full 26 811-file tree the drain is
 * about 3.2× (3.07–3.38 on 11 CI candidates, #650) the faithful serial
 * baseline measured in the SAME run — asserted ≥ 2.5 × 1.05 on the ratio NET
 * of the baseline's measured per-flush cost, so a per-flush() cost no count
 * sees (CPU, timer, unobserved API — it inflates faithfulMs) cannot
 * manufacture speedup (a per-op cost the parallel drain hides can: a property
 * of any ratio to a serial baseline); plus the flush-overhead projections
 * (native OPFS stalls of 100–440 ms move wall-clock, traps.md
 * opfs-native-stall). A red is filed by flake-sentry as `nightly:<test id>`;
 * the numbers print in the PD256-ACCEPTANCE line of nightly's
 * browser-unit-chromium log — a drop above the floor signals nothing yet
 * (docs/backlog/perf/opfs-drain-nightly-observed-figures.md).
 */
import { type Page, expect, test } from '@playwright/test';
import { gotoHarness } from './fixtures.ts';
import type { PhaseCalls } from './fixtures/opfs-call-observer.ts';
import {
  type TimedPendingProbeRound,
  pendingFlushCostMinMs,
  pendingFlushJsOverheadMs,
  pendingFlushOverheadMinMs,
  pendingFlushOverheadMs,
} from './fixtures/opfs-drain-overhead.ts';

const workspacePath = process.cwd().replaceAll('\\', '/');
const workerModuleUrl = `/@fs${workspacePath}/tests/browser-unit/fixtures/opfs-parallel-drain-worker.ts?worker&url`;
const manifestUrl = `/@fs${workspacePath}/tests/browser-unit/fixtures/real-tree-manifest.json`;

/**
 * Upper bound on the faithful baseline's per-op-flush inflation vs the
 * one-final-flush serial regime. Measured pre-implementation (2026-08-15,
 * darwin arm64, main serial drain) via the worker's 'calibrate' phase
 * (calibration test below, PD256_CALIBRATE=1): perOpFlushMs 41423 vs
 * oneFlushMs 41141 → rawRatio 1.0069 on the full 26 811-file manifest.
 * Bound 1.05 gives ~7x headroom over the measured inflation. The nightly
 * ratio row multiplies by it. This calibration bounded the OLD (pre-ADR-0358)
 * drain only; the SHIPPED flush()'s overhead is measured every nightly run
 * and taken off faithfulMs (speedupNet).
 */
const SERIAL_OVERHEAD_BOUND = 1.05;

/** ADR-0358 lane ceiling (MAX_ACTIVE_PERSIST_LANES): the product drain fills
 * every lane (the gate's 3 352-file slice and the full tree); a serial drain
 * peaks at 1. */
const DRAIN_LANES = 16;

/** Native calls one tiny write persists with (OpfsVfs.writeFile from the
 * probe dir: getDirectoryHandle(probe ns), getFileHandle, createWritable,
 * write, close) and one fresh-dir mkdir (create chain: probe ns, leaf). */
const WRITE_CALLS = {
  getDirectoryHandle: 1,
  getFileHandle: 1,
  createWritable: 1,
  write: 1,
  close: 1,
};
const MKDIR_CALLS = { getDirectoryHandle: 1 + 1 };

/** Ops per probe window (worker SINGLE_PENDING_PROBE_K); the gate runs one
 * round, the nightly PENDING_PROBE_ROUNDS = 5. */
const PROBE_K = 200;

function scaled(calls: Record<string, number>, n: number): Record<string, number> {
  return Object.fromEntries(Object.entries(calls).map(([name, count]) => [name, count * n]));
}

/** Worker 'parallel' phase: the gate's slice, product drain only. */
interface ParallelProofResult {
  readonly files: number;
  readonly totalBytes: number;
  readonly dirCount: number;
  readonly productMs: number;
  readonly emptyFlushMeanMs: number;
  readonly pendingProbeRounds: ReadonlyArray<TimedPendingProbeRound>;
  readonly opfsCalls: Readonly<Record<string, PhaseCalls>>;
  readonly expectedProductDirWalks: number;
  readonly productReportTotal: number;
  readonly productTreeVerified: boolean;
  readonly productTreeFiles: number;
  readonly productTreeDirs: number;
  readonly productTreeMismatch: string | null;
}

interface AcceptanceResult {
  readonly files: number;
  readonly totalBytes: number;
  readonly dirCount: number;
  readonly statsFiles: number;
  readonly statsTotalBytes: number;
  readonly faithfulMs: number;
  readonly productMs: number;
  /** Faithful flush-op count (mkdir+write ⇒ 2×files) — probe-gate multiplier. */
  readonly faithfulOpCount: number;
  /** Same-run probe: mean ms of 2000 empty awaited flush() calls on the
   * drained faithful instance — the SHIPPED per-flush overhead. */
  readonly emptyFlushMeanMs: number;
  /** Faithful mkdir-flush count (one mkdir flush per file ⇒ files) —
   * mkdir-probe-gate multiplier. */
  readonly faithfulMkdirCount: number;
  /** Same-run pending-shape probes on the drained faithful instance, 5 rounds
   * × 4 windows of 200 ops (single-pending write / batched write / single-
   * pending mkdir / batched mkdir), RAW unrounded means per round. */
  readonly pendingProbeRounds: ReadonlyArray<TimedPendingProbeRound>;
  /** Native OPFS calls per phase (fixtures/opfs-call-observer.ts). */
  readonly opfsCalls: Readonly<Record<string, PhaseCalls>>;
  readonly expectedProductDirWalks: number;
  readonly expectedFaithfulDirWalks: number;
  /** RAW unrounded faithful/product ratio (the nightly asserts speedupNet). */
  readonly speedupRaw: number;
  /** Log convenience only (2-decimal rounding) — never asserted. */
  readonly speedup: number;
  readonly faithfulReportTotal: number;
  readonly productReportTotal: number;
  readonly faithfulTreeVerified: boolean;
  readonly faithfulTreeFiles: number;
  readonly faithfulTreeDirs: number;
  readonly faithfulTreeMismatch: string | null;
  readonly productTreeVerified: boolean;
  readonly productTreeFiles: number;
  readonly productTreeDirs: number;
  readonly productTreeMismatch: string | null;
}

interface CalibrationResult {
  readonly files: number;
  readonly perOpFlushMs: number;
  readonly oneFlushMs: number;
  readonly rawRatio: number;
}

/** Launch the fixture worker, run one phase, await its `{ok,...}` envelope. */
async function runWorkerPhase<T>(
  page: Page,
  phase: 'parallel' | 'acceptance' | 'calibrate',
): Promise<T> {
  return page.evaluate(
    async ({ moduleUrl, manifest, workerPhase }): Promise<T> => {
      const workerModule = (await import(/* @vite-ignore */ moduleUrl)) as {
        readonly default: string;
      };
      const worker = new Worker(workerModule.default, { type: 'module' });
      try {
        return await new Promise<T>((resolve, reject) => {
          worker.addEventListener(
            'message',
            (
              event: MessageEvent<
                | { readonly ok: true; readonly result: T }
                | { readonly ok: false; readonly error: string }
              >,
            ) => {
              if (event.data.ok) resolve(event.data.result);
              else reject(new Error(event.data.error));
            },
            { once: true },
          );
          worker.addEventListener(
            'error',
            (event) => reject(new Error(event.message || 'parallel-drain worker failed')),
            { once: true },
          );
          worker.postMessage({ phase: workerPhase, manifestUrl: manifest });
        });
      } finally {
        worker.terminate();
      }
    },
    { moduleUrl: workerModuleUrl, manifest: manifestUrl, workerPhase: phase },
  );
}

/** Exact count rows, shared by the gate and the nightly: the observed native
 * OPFS calls per phase (worker `opfsCalls`). */
function expectExactCounts(
  result: {
    readonly files: number;
    readonly opfsCalls: Readonly<Record<string, PhaseCalls>>;
    readonly expectedProductDirWalks: number;
  },
  probeRounds: number,
): void {
  const calls = (phase: string): Record<string, number> => result.opfsCalls[phase]?.calls ?? {};
  const peak = (phase: string): number => result.opfsCalls[phase]?.peakInFlight ?? 0;
  // flush() calls no observed native method of its own: an empty flush calls
  // nothing, and an op awaited under its own flush calls exactly what the
  // same op batched under one flush calls — writes and mkdirs (a flush()-does-
  // I/O mutant on an observed method reds here, on any runner).
  const probeOps = probeRounds * PROBE_K;
  expect(calls('empty-flush')).toEqual({});
  expect(calls('probe-a')).toEqual(scaled(WRITE_CALLS, probeOps));
  expect(calls('probe-b')).toEqual(scaled(WRITE_CALLS, probeOps));
  expect(calls('probe-c')).toEqual(scaled(MKDIR_CALLS, probeOps));
  expect(calls('probe-d')).toEqual(scaled(MKDIR_CALLS, probeOps));
  // Probe windows are serial (one probe dir: sibling order), so their native
  // time is busy time and wall − native is rifty's own share.
  for (const window of ['probe-a', 'probe-b', 'probe-c', 'probe-d']) expect(peak(window)).toBe(1);
  // No per-op I/O grew: the drain calls exactly what the manifest implies.
  expect(calls('product')).toEqual(perFile(result.files, result.expectedProductDirWalks));
  // The drain is parallel — every lane busy at once; a serial-drain mutant
  // peaks at 1.
  expect(peak('product')).toBe(DRAIN_LANES);
}

/** Native calls a drain of `files` writes makes: each write walks its parent
 * chain (`dirWalks` in all, with the mkdirs' chains) and opens one writable. */
function perFile(files: number, dirWalks: number): Record<string, number> {
  return {
    getDirectoryHandle: dirWalks,
    getFileHandle: files,
    createWritable: files,
    write: files,
    close: files,
  };
}

test('durability drain is parallel and flush() adds no native work — exact OPFS call counts on a real node_modules slice (#256 I3)', async ({
  page,
}) => {
  await gotoHarness(page);

  const result = await runWorkerPhase<ParallelProofResult>(page, 'parallel');
  console.log(`PD256-PARALLEL: ${JSON.stringify(result)}`);

  // The slice is the manifest's every 8th file (counted from the manifest
  // apart from the worker); its tree is exactly that walk.
  expect(result.files).toBe(3_352);
  expect(result.dirCount).toBe(1_400);
  expect(result.totalBytes).toBe(38_100_973);
  expect(result.productReportTotal).toBe(0);
  expect(result.productTreeVerified, result.productTreeMismatch ?? 'tree clean').toBe(true);
  expect(result.productTreeFiles).toBe(result.files);
  expect(result.productTreeDirs).toBe(result.dirCount);
  expectExactCounts(result, 1);
});

test('durability drain on a real 26k-file node_modules tree is about 3.2x the same-run serial baseline, floor 2.5x (#256 I3, nightly)', async ({
  page,
}) => {
  test.skip(
    process.env.RIFTY_NIGHTLY !== '1',
    'wall-clock proof: nightly only (the user, 2026-12-08); the gate row above proves the drain parallel by counts',
  );
  test.setTimeout(600_000);
  await gotoHarness(page);

  const result = await runWorkerPhase<AcceptanceResult>(page, 'acceptance');

  // Record line FIRST, before any assertion — the numbers land in the log even
  // while a row is RED. The pending-flush projections, % of faithfulMs: wall
  // median (about 1 % quiet, 20–43 % in a round an OPFS stall hits), wall of
  // each window kind's quietest round (0.35–1.46 % on #650's 11 candidates),
  // rifty's own share (0.4–1.1 % in 50/50 local rounds, #650). speedupNet
  // takes the quietest windows' per-flush cost (× K/(K−1): a batched window
  // still pays one flush) off faithfulMs.
  const pendingOverheadMinMs = pendingFlushOverheadMinMs(result);
  const pct = (ms: number): number => (100 * ms) / result.faithfulMs;
  const pendingOverheadPct = pct(pendingFlushOverheadMs(result));
  const pendingOverheadMinPct = pct(pendingOverheadMinMs);
  const pendingJsOverheadPct = pct(pendingFlushJsOverheadMs(result));
  const speedupNet =
    (result.faithfulMs - pendingFlushCostMinMs(result, PROBE_K)) / result.productMs;
  console.log(
    `PD256-ACCEPTANCE: ${JSON.stringify({ ...result, speedupNet, pendingOverheadPct, pendingOverheadMinPct, pendingJsOverheadPct })}`,
  );

  // I3 tree size: a real ≥20k-file tree, exactly the manifest's walk.
  expect(result.files).toBeGreaterThanOrEqual(20_000);
  expect(result.files).toBe(result.statsFiles);
  expect(result.totalBytes).toBe(result.statsTotalBytes);
  // Clean flush ledger on BOTH variants.
  expect(result.faithfulReportTotal).toBe(0);
  expect(result.productReportTotal).toBe(0);
  // Fresh-surface WHOLE-TREE durability on BOTH variants. 2 314 = every
  // cumulative ancestor of every manifest dirname, ns-relative.
  expect(result.faithfulTreeVerified, result.faithfulTreeMismatch ?? 'tree clean').toBe(true);
  expect(result.faithfulTreeFiles).toBe(result.files);
  expect(result.faithfulTreeDirs).toBe(2_314);
  expect(result.productTreeVerified, result.productTreeMismatch ?? 'tree clean').toBe(true);
  expect(result.productTreeFiles).toBe(result.files);
  expect(result.productTreeDirs).toBe(2_314);
  expect(result.dirCount).toBe(2_314);
  // Exact rows first, then the clock readings.
  expectExactCounts(result, 5);
  // The baseline is serial and drains what the manifest implies: a flush()
  // resolving before its op settled would overlap the loop's ops and shrink
  // the baseline.
  expect(result.opfsCalls.faithful?.calls).toEqual(
    perFile(result.files, result.expectedFaithfulDirWalks),
  );
  expect(result.opfsCalls.faithful?.peakInFlight).toBe(1);
  expect(result.faithfulOpCount).toBe(2 * result.files);
  expect(result.faithfulMkdirCount).toBe(result.files);
  expect(result.pendingProbeRounds).toHaveLength(5);
  for (const round of result.pendingProbeRounds) {
    expect(round.singlePendingFlushMeanMs).toBeGreaterThan(0);
    expect(round.batchedPerOpMeanMs).toBeGreaterThan(0);
    expect(round.singlePendingMkdirFlushMeanMs).toBeGreaterThan(0);
    expect(round.batchedMkdirPerOpMeanMs).toBeGreaterThan(0);
  }
  // The baseline's flush overhead, projected over its 2×files flushes, stays
  // within 10 % of it: empty shape, each window kind's quietest wall (every
  // form: CPU, timer, unobserved API), rifty's own share (stall-immune, blind
  // to JS overlapping an in-flight native call).
  // physical: observed 0.03, margin 300× (#650: 11 CI candidates, empty-flush %)
  expect(pct(result.emptyFlushMeanMs * result.faithfulOpCount)).toBeLessThanOrEqual(10);
  // physical: observed 1.46, margin 6.8× (#650: 11 CI candidates, quietest-window wall %)
  expect(pendingOverheadMinPct).toBeLessThanOrEqual(10);
  // physical: observed 1.1, margin 9× (#650 probe: 50/50 local rounds, JS-only %)
  expect(pendingJsOverheadPct).toBeLessThanOrEqual(10);
  // THE I3 floor (the user's 2.5, epic invariant I3) on the ratio net of the
  // baseline's measured per-flush cost, times the calibrated per-op-flush
  // inflation bound kept from #659 — both take flush cost off, so the floor is
  // stricter than I3, never looser; observed ≈ 3.2 raw (#650).
  expect(speedupNet).toBeGreaterThanOrEqual(2.5 * SERIAL_OVERHEAD_BOUND);
});

test('PD256 calibration (manual, pre-implementation evidence)', async ({ page }) => {
  // Manual evidence tool, NOT a CI gate: measures the faithful baseline's
  // per-op-flush inflation vs the one-final-flush serial regime to seed
  // SERIAL_OVERHEAD_BOUND above. Only meaningful PRE-implementation (on main
  // both regimes drain the serial FIFO; post-ADR-0358 the one-flush variant
  // stops being serial), so it is env-gated and skipped in CI.
  test.skip(!process.env.PD256_CALIBRATE, 'manual calibration harness — see contract Decisions');
  test.setTimeout(600_000);
  await gotoHarness(page);

  const result = await runWorkerPhase<CalibrationResult>(page, 'calibrate');

  console.log(`PD256-CALIBRATION: ${JSON.stringify(result)}`);

  expect(result.files).toBeGreaterThanOrEqual(20_000);
  expect(result.rawRatio).toBeGreaterThan(0);
});
