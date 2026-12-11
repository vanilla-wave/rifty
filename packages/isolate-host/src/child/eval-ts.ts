/**
 * Off-thread, resource-limited TypeScript eval classifier for invalid-JS `node -e` inputs.
 *
 * Runs the built `eval-ts.js` chunk inside a fresh ephemeral `ivm.Isolate` (64 MiB limit) on
 * isolated-vm's background C++ thread pool, serialized to at most ONE auxiliary isolate per worker
 * (so 4 concurrent low-memory calls cannot stack 4 × 64 MiB against the worker's RSS ceiling), and
 * immediately disposes it in `finally`:
 * - Async disk read (`fs/promises.readFile`) + background isolate execution keep the shared
 *   worker control thread responsive for neighbouring timers, cancellation, and the RSS sampler.
 * - Queued waiters settle immediately on cancellation (preserving FIFO order for live waiters)
 *   so a cancelled call never waits for a predecessor or trips the worker's stuck-call retirement.
 * - Holds zero permanent worker memory (source read on demand, isolate disposed immediately).
 * - Propagates missing/broken bundle failures explicitly (never downgrading TS to JS SyntaxError),
 *   and reports auxiliary-isolate heap exhaustion as `EvalTsMemoryError` (`termination: 'memory'`).
 */
import { readFile } from 'node:fs/promises';
import ivm from 'isolated-vm';

export interface EvalTsMarker {
  readonly line: number;
  readonly column: number;
  readonly width: number;
}

export interface EvalTsVerdict {
  readonly isTs: boolean;
  readonly pos: number;
  readonly marker: EvalTsMarker | null;
}

/** Thrown when the auxiliary classifier isolate hits its own heap limit on hostile/huge input. */
export class EvalTsMemoryError extends Error {
  constructor() {
    super('eval-ts classifier exceeded memory limit');
    this.name = 'EvalTsMemoryError';
  }
}

const EVAL_TS_MEMORY_MB = 64;
const CANCELLED_ERR = new Error('cancelled');

async function readEvalTsSource(customPath?: string | URL): Promise<string> {
  const candidates: readonly (string | URL)[] =
    customPath !== undefined
      ? [customPath]
      : [
          new URL('./eval-ts.js', import.meta.url),
          new URL('../../dist/eval-ts.js', import.meta.url),
        ];
  let lastError: unknown;
  for (const path of candidates) {
    try {
      return await readFile(path, 'utf8');
    } catch (error) {
      lastError = error;
    }
  }
  throw new Error('isolate-host: eval-ts.js chunk missing or unreadable', { cause: lastError });
}

interface SlotWaiter {
  readonly grant: () => void;
  readonly abort: () => void;
}

/** Worker-wide single-slot FIFO lock with immediate cancellation of queued waiters. */
let slotBusy = false;
const slotWaiters: SlotWaiter[] = [];

function releaseSlot(): void {
  const next = slotWaiters.shift();
  if (next !== undefined) next.grant();
  else slotBusy = false;
}

function acquireSlot(
  isCancelled: () => boolean,
  onCancel: (fn: (() => void) | undefined) => void,
): Promise<void> {
  if (isCancelled()) return Promise.reject(CANCELLED_ERR);
  if (!slotBusy) {
    slotBusy = true;
    return Promise.resolve();
  }
  return new Promise<void>((resolve, reject) => {
    let settled = false;
    const waiter: SlotWaiter = {
      grant() {
        if (settled) {
          releaseSlot();
          return;
        }
        settled = true;
        onCancel(undefined);
        resolve();
      },
      abort() {
        if (settled) return;
        settled = true;
        const idx = slotWaiters.indexOf(waiter);
        if (idx !== -1) slotWaiters.splice(idx, 1);
        onCancel(undefined);
        reject(CANCELLED_ERR);
      },
    };
    slotWaiters.push(waiter);
    onCancel(() => waiter.abort());
    if (isCancelled()) waiter.abort();
  });
}

export async function classifyEvalTsOffThread(
  source: string,
  hooks: {
    readonly isCancelled: () => boolean;
    readonly onIsolate: (isolate: ivm.Isolate | undefined) => void;
    readonly onWorkerFatal: () => void;
    readonly onCancel?: (fn: (() => void) | undefined) => void;
    readonly memoryLimitMb?: number;
    readonly evalTsPath?: string | URL;
  },
): Promise<EvalTsVerdict> {
  const setCancel = hooks.onCancel ?? (() => {});
  await acquireSlot(hooks.isCancelled, setCancel);
  try {
    if (hooks.isCancelled()) throw CANCELLED_ERR;
    const evalTsSource = await readEvalTsSource(hooks.evalTsPath);
    if (hooks.isCancelled()) throw CANCELLED_ERR;
    let disposedHere = false;
    const iso = new ivm.Isolate({
      memoryLimit: hooks.memoryLimitMb ?? EVAL_TS_MEMORY_MB,
      onCatastrophicError: hooks.onWorkerFatal,
    });
    hooks.onIsolate(iso);
    try {
      if (hooks.isCancelled()) throw CANCELLED_ERR;
      const [context, script] = await Promise.all([
        iso.createContext(),
        iso.compileScript(evalTsSource, { filename: 'rifty-eval-ts.js' }),
      ]);
      if (hooks.isCancelled()) throw CANCELLED_ERR;
      await script.run(context);
      if (hooks.isCancelled()) throw CANCELLED_ERR;
      const result = (await context.evalClosure('return __riftyEvalTs.classify($0);', [source], {
        arguments: { copy: true },
        result: { copy: true },
      })) as EvalTsVerdict | null;
      if (result === null || typeof result.isTs !== 'boolean') {
        throw new Error('isolate-host: eval-ts classifier returned an invalid verdict');
      }
      return result;
    } catch (error) {
      if (hooks.isCancelled()) throw CANCELLED_ERR;
      if (iso.isDisposed && !disposedHere) throw new EvalTsMemoryError();
      throw error;
    } finally {
      hooks.onIsolate(undefined);
      disposedHere = true;
      if (!iso.isDisposed) iso.dispose();
    }
  } finally {
    setCancel(undefined);
    releaseSlot();
  }
}
