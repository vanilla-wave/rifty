/**
 * Off-thread, resource-limited TypeScript eval classifier for invalid-JS `node -e` inputs.
 *
 * Runs the built `eval-ts.js` chunk inside a fresh ephemeral `ivm.Isolate` (64 MiB limit) on
 * isolated-vm's background C++ thread pool, then immediately disposes it:
 * - Never blocks the shared worker's control thread (neighbouring timers/cancellation/RSS run).
 * - Never allocates the 3.5 MB TypeScript compiler inside a low-memory guest isolate (even 8 MiB
 *   guests get exact Node syntax/TS/caret parity).
 * - Holds zero permanent worker memory (source read on demand, isolate disposed in `finally`).
 */
import { readFileSync } from 'node:fs';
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

const EVAL_TS_MEMORY_MB = 64;
const FALLBACK: EvalTsVerdict = { isTs: false, pos: -1, marker: null };

function readEvalTsSource(): string | null {
  for (const rel of ['./eval-ts.js', '../../dist/eval-ts.js']) {
    try {
      return readFileSync(new URL(rel, import.meta.url), 'utf8');
    } catch {}
  }
  return null;
}

export async function classifyEvalTsOffThread(
  source: string,
  onIsolate: (isolate: ivm.Isolate | undefined) => void,
  onWorkerFatal: () => void,
): Promise<EvalTsVerdict> {
  const evalTsSource = readEvalTsSource();
  if (evalTsSource === null) return FALLBACK;
  const iso = new ivm.Isolate({
    memoryLimit: EVAL_TS_MEMORY_MB,
    onCatastrophicError: onWorkerFatal,
  });
  onIsolate(iso);
  try {
    const [context, script] = await Promise.all([
      iso.createContext(),
      iso.compileScript(evalTsSource, { filename: 'rifty-eval-ts.js' }),
    ]);
    await script.run(context);
    const result = (await context.evalClosure('return __riftyEvalTs.classify($0);', [source], {
      arguments: { copy: true },
      result: { copy: true },
    })) as EvalTsVerdict | null;
    return result ?? FALLBACK;
  } catch {
    return FALLBACK;
  } finally {
    onIsolate(undefined);
    if (!iso.isDisposed) iso.dispose();
  }
}
