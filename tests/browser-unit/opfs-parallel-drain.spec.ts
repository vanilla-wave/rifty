/**
 * Acceptance (issue #256, epic project-open-drain-latency invariant I3,
 * ADR-0358, item vfs/opfs-parallel-write-through-drain): on a real ≥20k-file
 * node_modules tree (the committed 26 811-file gravity-ui manifest — real
 * paths+sizes, procedural bytes) the durability drain completes ≥2.5x faster
 * than the faithful serial baseline measured in the SAME run — asserted on
 * the RAW unrounded ratio, scaled by the calibrated per-op-flush inflation
 * bound and guarded by a same-run empty-flush probe — with a clean flush
 * ledger and a fresh-surface WHOLE-TREE durability proof (exact ENTRY
 * equality, files + dirs, with the manifest walk + BYTE-EXACT reads of ALL
 * files, per fault-classes.md exact-bytes) on both variants.
 *
 * Exact count rows (#650) prove what no runner moves: calls of the observed
 * native OPFS methods (fixtures/opfs-call-observer.ts) per op equal with and
 * without a flush per op (flush() calls none of them), the product drain's
 * calls equal what the manifest implies (no per-op I/O grew), peak in flight
 * 16 product / 1 faithful (parallel drain; serial baseline). The pending-flush
 * overhead projections are printed, not gated (native OPFS stalls of
 * 100–440 ms move wall-clock, traps.md opfs-native-stall). Gate-blind: a
 * pending-path flush() delay that calls no observed method (CPU, timer,
 * unobserved API) — it inflates faithfulMs, so it RAISES speedupRaw and can
 * hide a product regression of any size; RIFTY_NIGHTLY (nightly.yml) asserts
 * the wall projection of each window kind's quietest round and rifty's own
 * share (wall − native).
 *
 * DESIGNED RED on main: enqueuePending chains every op behind pendingTail —
 * the drain is globally serial — so the deduped product drain lands at only
 * ~1.3x over the faithful baseline (< 2.5). Turns GREEN when ADR-0358's
 * bounded ~16-lane per-path parallel drain lands inside OpfsFsSync. See
 * fixtures/opfs-parallel-drain-worker.ts for the measured regimes.
 */
import { type Page, expect, test } from '@playwright/test';
import { gotoHarness } from './fixtures.ts';
import type { PhaseCalls } from './fixtures/opfs-call-observer.ts';
import {
  type TimedPendingProbeRound,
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
 * Bound 1.05 gives ~7x headroom over the measured inflation. The I3 gate
 * multiplies by it so an inflated per-op-flush denominator cannot
 * manufacture speedup. This calibration bounded the OLD (pre-ADR-0358)
 * drain only; the SHIPPED flush() is bounded every run by the same-run
 * emptyFlushMeanMs probe gate below.
 */
const SERIAL_OVERHEAD_BOUND = 1.05;

/** ADR-0358 lane ceiling (MAX_ACTIVE_PERSIST_LANES): the product drain on 26k
 * files fills every lane; a serial drain peaks at 1. */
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

/** Probe windows per round × ops per window (worker PENDING_PROBE_ROUNDS,
 * SINGLE_PENDING_PROBE_K). */
const PROBE_OPS = 5 * 200;

function scaled(calls: Record<string, number>, n: number): Record<string, number> {
  return Object.fromEntries(Object.entries(calls).map(([name, count]) => [name, count * n]));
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
  /** RAW unrounded faithful/product ratio — the asserted I3 gate. */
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
async function runWorkerPhase<T>(page: Page, phase: 'acceptance' | 'calibrate'): Promise<T> {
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

test('durability drain on a real 26k-file node_modules tree beats the same-run serial baseline ≥2.5x (#256 I3)', async ({
  page,
}) => {
  test.setTimeout(600_000);
  await gotoHarness(page);

  const result = await runWorkerPhase<AcceptanceResult>(page, 'acceptance');

  // PR-record line FIRST, before any gate — wall-clock numbers must land in
  // the log even while a gate is RED. The pending-flush projections, % of
  // faithfulMs: wall median (about 1 % quiet, 20–43 % in a round an OPFS stall
  // hits), wall of each window kind's quietest round (0.35–1.46 % on #650's 11
  // candidates) and rifty's own share (0.4–1.1 % in 50/50 local rounds, #650).
  const pct = (ms: number): number => (100 * ms) / result.faithfulMs;
  const pendingOverheadPct = pct(pendingFlushOverheadMs(result));
  const pendingOverheadMinPct = pct(pendingFlushOverheadMinMs(result));
  const pendingJsOverheadPct = pct(pendingFlushJsOverheadMs(result));
  console.log(
    `PD256-ACCEPTANCE: ${JSON.stringify({ ...result, pendingOverheadPct, pendingOverheadMinPct, pendingJsOverheadPct })}`,
  );
  const calls = (phase: string): Record<string, number> => result.opfsCalls[phase]?.calls ?? {};
  const peak = (phase: string): number => result.opfsCalls[phase]?.peakInFlight ?? 0;

  // I3 tree-size gate: a real ≥20k-file tree, exactly the manifest's walk.
  expect(result.files).toBeGreaterThanOrEqual(20_000);
  expect(result.files).toBe(result.statsFiles);
  expect(result.totalBytes).toBe(result.statsTotalBytes);
  // Clean flush ledger on BOTH variants.
  expect(result.faithfulReportTotal).toBe(0);
  expect(result.productReportTotal).toBe(0);
  // Fresh-surface WHOLE-TREE durability on BOTH variants: exact ENTRY
  // (files + dirs) equality with the manifest walk + byte-exact reads of
  // ALL files. Dir oracle closes the lossy-aggregate hole: correct files
  // plus a stray EMPTY directory (or a missing dir) now fails. 2 314 =
  // every cumulative ancestor of every manifest dirname, ns-relative.
  expect(result.faithfulTreeVerified, result.faithfulTreeMismatch ?? 'tree clean').toBe(true);
  expect(result.faithfulTreeFiles).toBe(result.files);
  expect(result.faithfulTreeDirs).toBe(2_314);
  expect(result.productTreeVerified, result.productTreeMismatch ?? 'tree clean').toBe(true);
  expect(result.productTreeFiles).toBe(result.files);
  expect(result.productTreeDirs).toBe(2_314);
  expect(result.dirCount).toBe(2_314);
  // Exact rows first: counts no runner moves judge before any clock reading.
  // flush() calls no observed native method of its own: an empty flush calls
  // nothing, and an op awaited under its own flush calls exactly what the
  // same op batched under one flush calls — writes and mkdirs (a flush()-does-
  // I/O mutant on an observed method reds here, on any runner).
  expect(calls('empty-flush')).toEqual({});
  expect(calls('probe-a')).toEqual(scaled(WRITE_CALLS, PROBE_OPS));
  expect(calls('probe-b')).toEqual(scaled(WRITE_CALLS, PROBE_OPS));
  expect(calls('probe-c')).toEqual(scaled(MKDIR_CALLS, PROBE_OPS));
  expect(calls('probe-d')).toEqual(scaled(MKDIR_CALLS, PROBE_OPS));
  // Probe windows are serial (one probe dir: sibling order), so their native
  // time is busy time and wall − native is rifty's own share.
  for (const window of ['probe-a', 'probe-b', 'probe-c', 'probe-d']) expect(peak(window)).toBe(1);
  // No per-op I/O grew: both drains call exactly what the manifest implies.
  const perFile = (dirWalks: number): Record<string, number> => ({
    getDirectoryHandle: dirWalks,
    getFileHandle: result.files,
    createWritable: result.files,
    write: result.files,
    close: result.files,
  });
  expect(calls('product')).toEqual(perFile(result.expectedProductDirWalks));
  expect(calls('faithful')).toEqual(perFile(result.expectedFaithfulDirWalks));
  // The drain is parallel — every lane busy at once (a serial-drain mutant
  // peaks at 1) — and the baseline is serial: a flush() resolving before its
  // op settled would overlap the faithful loop's ops and shrink the baseline.
  expect(peak('product')).toBe(DRAIN_LANES);
  expect(peak('faithful')).toBe(1);
  // Frozen-assumption closure: SERIAL_OVERHEAD_BOUND's calibration measured
  // the OLD (pre-implementation) drain and cannot constrain the SHIPPED one.
  // This same-run probe bounds the shipped flush()'s EMPTY shape: its
  // empty-call mean, multiplied across every flush the faithful loop awaited
  // (2×files), must stay ≤10% of the measured baseline — a flush()-got-
  // expensive mutant cannot inflate faithfulMs into manufactured speedup.
  expect(result.faithfulOpCount).toBe(2 * result.files);
  expect(result.emptyFlushMeanMs * result.faithfulOpCount).toBeLessThanOrEqual(
    0.1 * result.faithfulMs,
  );
  expect(result.faithfulMkdirCount).toBe(result.files);
  expect(result.pendingProbeRounds).toHaveLength(5);
  for (const round of result.pendingProbeRounds) {
    expect(round.singlePendingFlushMeanMs).toBeGreaterThan(0);
    expect(round.batchedPerOpMeanMs).toBeGreaterThan(0);
    expect(round.singlePendingMkdirFlushMeanMs).toBeGreaterThan(0);
    expect(round.batchedMkdirPerOpMeanMs).toBeGreaterThan(0);
  }
  // THE I3 gate — RED on main (serial drain ⇒ ~1.3x), GREEN post-ADR-0358.
  // RAW unrounded ratio (`speedup` is log-only rounding), scaled by the
  // calibrated ceiling of the baseline's per-op-flush inflation.
  expect(result.speedupRaw).toBeGreaterThanOrEqual(2.5 * SERIAL_OVERHEAD_BOUND);
  // Nightly only (nightly.yml sets RIFTY_NIGHTLY=1): the pending-path flush()
  // cost no count above sees, projected over the faithful loop's flushes,
  // within the 10 % budget. Quietest-window wall: every form (CPU, timer,
  // unobserved API); a large stall shift needs all five windows of one kind
  // stalled. rifty's own share: stall-immune, blind to JS overlapping an
  // in-flight native call. Watched, never a merge gate: clock readings.
  if (process.env.RIFTY_NIGHTLY === '1') {
    // physical: observed 1.46, margin 6.8× (#650: 11 CI candidates, quietest-window wall %)
    expect(pendingOverheadMinPct).toBeLessThanOrEqual(10);
    // physical: observed 1.1, margin 9× (#650 probe: 50/50 local rounds, JS-only %)
    expect(pendingJsOverheadPct).toBeLessThanOrEqual(10);
  }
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
