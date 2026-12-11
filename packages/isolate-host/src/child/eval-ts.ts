/**
 * Off-thread, resource-limited TypeScript eval classifier for invalid-JS `node -e` inputs.
 *
 * Runs the built `eval-ts.js` chunk inside a fresh ephemeral `ivm.Isolate` (64 MiB limit) on
 * isolated-vm's background C++ thread pool, serialized to at most ONE auxiliary isolate per worker
 * (so 4 concurrent low-memory calls cannot stack 4 × 64 MiB against the worker's RSS ceiling), and
 * immediately disposes it in `finally`:
 * - Async disk read (`fs/promises.readFile`) + background isolate execution keep the shared
 *   worker control thread responsive for neighbouring timers, cancellation, and the RSS sampler.
 * - Never allocates the 3.6 MB TypeScript compiler inside a low-memory guest isolate (even 8 MiB
 *   guests get exact Node syntax/TS/caret parity).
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

async function readEvalTsSource(): Promise<string> {
  let lastError: unknown;
  for (const rel of ['./eval-ts.js', '../../dist/eval-ts.js']) {
    try {
      return await readFile(new URL(rel, import.meta.url), 'utf8');
    } catch (error) {
      lastError = error;
    }
  }
  throw new Error('isolate-host: eval-ts.js chunk missing or unreadable', { cause: lastError });
}

/** Worker-wide single-slot FIFO lock so at most one 64 MiB classifier isolate exists at a time. */
let activeSlot: Promise<void> = Promise.resolve();

async function withSingleClassifierSlot<T>(
  isCancelled: () => boolean,
  run: () => Promise<T>,
): Promise<T> {
  const prev = activeSlot;
  let release!: () => void;
  activeSlot = new Promise<void>((resolve) => {
    release = resolve;
  });
  await prev;
  try {
    if (isCancelled()) throw CANCELLED_ERR;
    return await run();
  } finally {
    release();
  }
}

export async function classifyEvalTsOffThread(
  source: string,
  hooks: {
    readonly isCancelled: () => boolean;
    readonly onIsolate: (isolate: ivm.Isolate | undefined) => void;
    readonly onWorkerFatal: () => void;
  },
): Promise<EvalTsVerdict> {
  return withSingleClassifierSlot(hooks.isCancelled, async () => {
    const evalTsSource = await readEvalTsSource();
    if (hooks.isCancelled()) throw CANCELLED_ERR;
    let disposedHere = false;
    const iso = new ivm.Isolate({
      memoryLimit: EVAL_TS_MEMORY_MB,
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
  });
}
