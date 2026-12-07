import { monitorEventLoopDelay } from 'node:perf_hooks';
import { Worker, type WorkerOptions } from 'node:worker_threads';

const LIFECYCLE_TIMEOUT_MS = 30_000;
const CLEANUP_RESERVE_MS = 5_000;
/** Events a Worker's report keeps after `spawned`: the latest ones (a chatty Worker must not grow it). */
const SEEN_KEPT = 32;

export const REAL_WORKER_TEST_TIMEOUT_MS = LIFECYCLE_TIMEOUT_MS + CLEANUP_RESERVE_MS;

interface ExitOutcome {
  readonly code: number;
  readonly error?: Error;
}

interface WorkerRecord {
  /** `worker#<spawn order> thread <id>`: names it in a deadline report and in its own failure. */
  readonly label: string;
  readonly worker: Worker;
  readonly exited: Promise<ExitOutcome>;
  /** What this Worker reported, `<event>@<ms since lifecycle start>` (#624: a deadline names its phase). */
  readonly seen: string[];
  /** Events dropped from `seen` (oldest after `spawned`) to keep it at SEEN_KEPT. */
  dropped: number;
  online: boolean;
  exitSeen: boolean;
  teardown: boolean;
}

export interface RealWorkerScope {
  spawn(filename: string | URL, options: WorkerOptions): Worker;
  /** A test-owned reading (a shared cell) printed in a deadline error. */
  watch(name: string, read: () => unknown): void;
}

function messageLabel(message: unknown): string {
  const type = (message as { type?: unknown } | null)?.type;
  return typeof type === 'string' ? `message:${type}` : 'message';
}

function workerPhase(record: WorkerRecord): string {
  if (record.exitSeen) return 'exited';
  if (!record.online) return "NOT ONLINE (thread start or bootstrap never reported 'online')";
  return 'online, NOT EXITED';
}

/** `name=value` per Int32 cell of `buffer`, read atomically — a `watch` reading. */
export function readInt32Cells(buffer: SharedArrayBuffer, names: readonly string[]): string {
  const cells = new Int32Array(buffer, 0, names.length);
  return names.map((name, index) => `${name}=${String(Atomics.load(cells, index))}`).join(' ');
}

function asError(reason: unknown): Error {
  return reason instanceof Error ? reason : new Error(String(reason));
}

function note(record: WorkerRecord, event: string): void {
  record.seen.push(event);
  if (record.seen.length <= SEEN_KEPT + 1) return;
  record.seen.splice(1, 1);
  record.dropped += 1;
}

function events(record: WorkerRecord): string {
  const [spawned, ...rest] = record.seen;
  const gap = record.dropped > 0 ? [`(${String(record.dropped)} earlier dropped)`] : [];
  return [spawned, ...gap, ...rest].join(' ');
}

/** A Worker's own failure, named: which Worker, and its error (kept as `cause`) or exit code. */
function workerFailure(record: WorkerRecord, failure: Error | number): Error {
  if (typeof failure === 'number')
    return new Error(`${record.label} exited with code ${String(failure)}`);
  return new Error(`${record.label} failed: ${failure.message}`, { cause: failure });
}

function beforeDeadline<T>(
  operation: Promise<T>,
  deadline: number,
  message: string,
  report: () => string,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const remainingMs = Math.max(0, deadline - performance.now());
    const timer = setTimeout(() => reject(new Error(`${message}\n${report()}`)), remainingMs);
    void operation.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

export async function runRealWorkerLifecycle<T>(
  execute: (scope: RealWorkerScope) => Promise<T>,
): Promise<T> {
  const startedAt = performance.now();
  const lifecycleDeadline = startedAt + LIFECYCLE_TIMEOUT_MS;
  const operationDeadline = lifecycleDeadline - CLEANUP_RESERVE_MS;
  const records: WorkerRecord[] = [];
  const watches: { readonly name: string; readonly read: () => unknown }[] = [];
  const loopDelay = monitorEventLoopDelay({ resolution: 10 });
  loopDelay.enable();
  const at = (): string => `@${String(Math.round(performance.now() - startedAt))}ms`;
  const report = (): string => {
    const lines = records.map(
      (record) => `  ${record.label}: ${workerPhase(record)} — ${events(record)}`,
    );
    if (records.length === 0) lines.push('  no Worker spawned');
    for (const { name, read } of watches) {
      let value: string;
      try {
        value = String(read());
      } catch (error) {
        value = `<read threw: ${asError(error).message}>`;
      }
      lines.push(`  ${name} = ${value}`);
    }
    lines.push(
      `  parent event-loop delay: max ${(loopDelay.max / 1e6).toFixed(1)}ms p99 ${(loopDelay.percentile(99) / 1e6).toFixed(1)}ms`,
    );
    return lines.join('\n');
  };
  let admissionClosed = false;
  let rejectFatal: ((error: Error) => void) | undefined;
  const fatal = new Promise<never>((_, reject) => {
    rejectFatal = reject;
  });
  void fatal.catch(() => undefined);

  const scope: RealWorkerScope = {
    spawn(filename, options) {
      if (admissionClosed) throw new Error('real Worker lifecycle is closed to new spawns');
      const worker = new Worker(filename, options);
      let resolveExit: ((outcome: ExitOutcome) => void) | undefined;
      let firstError: Error | undefined;
      const exited = new Promise<ExitOutcome>((resolve) => {
        resolveExit = resolve;
      });
      const record: WorkerRecord = {
        // threadId captured at spawn: it reads -1 once the Worker exits
        label: `worker#${String(records.length + 1)} thread ${String(worker.threadId)}`,
        worker,
        exited,
        seen: [`spawned${at()}`],
        dropped: 0,
        online: false,
        exitSeen: false,
        teardown: false,
      };
      records.push(record);
      worker.once('online', () => {
        record.online = true;
        note(record, `online${at()}`);
      });
      worker.on('message', (message: unknown) => {
        note(record, `${messageLabel(message)}${at()}`);
      });
      // a Worker's throw of a non-Error arrives as that value (`throw 'x'` → 'x')
      worker.once('error', (reason: unknown) => {
        const error = asError(reason);
        note(record, `error(${error.message})${at()}`);
        firstError = error;
        if (!record.teardown) rejectFatal?.(workerFailure(record, error));
      });
      worker.once('exit', (code) => {
        record.exitSeen = true;
        note(record, `exit(${String(code)})${at()}`);
        resolveExit?.({ code, error: firstError });
        if (!record.teardown && (firstError !== undefined || code !== 0)) {
          rejectFatal?.(workerFailure(record, firstError ?? code));
        }
      });
      return worker;
    },
    watch(name, read) {
      watches.push({ name, read });
    },
  };

  const operation = (async () => {
    const value = await execute(scope);
    const outcomes = await Promise.all(records.map(({ exited }) => exited));
    for (const [index, { code, error }] of outcomes.entries())
      if (code !== 0 || error !== undefined)
        throw workerFailure(records[index] as WorkerRecord, error ?? code);
    return value;
  })();
  void operation.catch(() => undefined);

  let value: T | undefined;
  let primaryError: Error | undefined;
  try {
    value = await beforeDeadline(
      Promise.race([operation, fatal]),
      operationDeadline,
      `real Worker operation exceeded its ${String(LIFECYCLE_TIMEOUT_MS)}ms lifecycle`,
      report,
    );
  } catch (error) {
    primaryError = asError(error);
  }

  admissionClosed = true;
  for (const record of records) {
    record.teardown = true;
    record.worker.unref();
  }
  const terminations = records.map(({ worker }) =>
    Promise.resolve().then(() => worker.terminate()),
  );
  let cleanupError: Error | undefined;
  try {
    const [terminationOutcomes] = await beforeDeadline(
      Promise.all([
        Promise.allSettled(terminations),
        Promise.all(records.map(({ exited }) => exited)),
      ]),
      lifecycleDeadline,
      `real Worker cleanup exceeded its ${String(LIFECYCLE_TIMEOUT_MS)}ms lifecycle`,
      report,
    );
    const failures = terminationOutcomes.flatMap((result) =>
      result.status === 'rejected' ? [asError(result.reason)] : [],
    );
    if (failures.length > 0)
      cleanupError = new AggregateError(failures, 'real Worker cleanup failed');
  } catch (error) {
    cleanupError = asError(error);
  }

  loopDelay.disable();

  if (primaryError !== undefined && cleanupError !== undefined) {
    throw new AggregateError(
      [primaryError, cleanupError],
      'real Worker lifecycle and cleanup failed',
    );
  }
  if (primaryError !== undefined) throw primaryError;
  if (cleanupError !== undefined) throw cleanupError;
  return value as T;
}
