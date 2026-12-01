/**
 * The cost of printing a long typed array, without a clock: V8 counts every block of rifty's code
 * (precise coverage, on before `inspect.ts` loads: a per-index walk in JS is a block or a callback run
 * `length` times), and samples what is allocated on the JS heap (collected objects too: a listing
 * allocates by length). Held: no JS walk by length and nothing on the JS heap by length, at the two
 * lengths below. Not seen: a native scan or copy off that heap (`indexOf`, `slice`, `toSorted`,
 * `Buffer#toString`), a walk guarded to other lengths.
 */
import { Session } from 'node:inspector';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const LENGTHS = [2 ** 16 + 1, 2 ** 20];
/** Bounds by the largest of 2400 prints (10 runs of this file, Node 24.16.0): 50 runs, 43 552 B; 4 and 3 times it. */
const MAX_RUNS = 200;
const MAX_ALLOCATED = 2 ** 17;

const session = new Session();
const post = <T>(method: string, params: object = {}): T => {
  let out: { error: Error | null; result: unknown } | undefined;
  (session.post as (m: string, p: object, cb: (e: Error | null, r: unknown) => void) => void).call(
    session,
    method,
    params,
    (error, result) => {
      out = { error, result };
    },
  );
  if (out === undefined) throw new Error(`${method}: not synchronous`);
  if (out.error !== null) throw out.error;
  return out.result as T;
};

interface Coverage {
  readonly result: {
    readonly url: string;
    readonly functions: { readonly ranges: { readonly count: number }[] }[];
  }[];
}
interface Profile {
  readonly profile: { readonly samples: { readonly size: number }[] };
}

let inspect: (value: unknown, options?: { customInspect?: boolean }) => string;
let makeBuffer: (length: number) => Uint8Array;

beforeAll(async () => {
  makeBuffer = (await import('@riftydev/io')).Buffer.alloc as typeof makeBuffer;
  session.connect();
  post('Profiler.enable');
  post('HeapProfiler.enable');
  post('Profiler.startPreciseCoverage', { callCount: true, detailed: true });
  inspect = (await import('./inspect.ts')).inspect as typeof inspect;
});
afterAll(() => {
  session.disconnect();
});

/** The most-run block of `inspect.ts`, and bytes allocated, over one `inspect(value)`. */
function cost(value: unknown, options?: { customInspect?: boolean }) {
  inspect(1);
  post('Profiler.takePreciseCoverage');
  inspect(value, options);
  const scripts = post<Coverage>('Profiler.takePreciseCoverage').result.filter((r) =>
    r.url.includes('/packages/'),
  );
  if (!scripts.some((r) => r.url.endsWith('/repl/inspect.ts'))) throw new Error('no inspect.ts');
  const runs = Math.max(
    ...scripts.flatMap((s) => s.functions.flatMap((f) => f.ranges.map((r) => r.count))),
  );
  post('HeapProfiler.startSampling', {
    samplingInterval: 1024,
    includeObjectsCollectedByMajorGC: true,
    includeObjectsCollectedByMinorGC: true,
  });
  inspect(value, options);
  const allocated = post<Profile>('HeapProfiler.stopSampling').profile.samples.reduce(
    (sum, sample) => sum + sample.size,
    0,
  );
  return { runs, allocated };
}

const KINDS = [
  Int8Array,
  Uint8Array,
  Uint8ClampedArray,
  Int16Array,
  Uint16Array,
  Int32Array,
  Uint32Array,
  Float32Array,
  Float64Array,
  BigInt64Array,
  BigUint64Array,
] as const;

describe.each(LENGTHS)('%i elements', (length) => {
  it.each([
    ...KINDS.map((Kind) => [Kind.name, () => new Kind(length)] as const),
    ['Buffer', () => makeBuffer(length)] as const,
  ])('%s: what its printed output costs', (_, make) => {
    const value = make();
    for (const held of [value, { value }, [value], new Map([['k', value]]), new Set([value])])
      for (const options of [undefined, { customInspect: false }]) {
        const { runs, allocated } = cost(held, options);
        expect(runs).toBeLessThan(MAX_RUNS);
        expect(allocated).toBeLessThan(MAX_ALLOCATED);
      }
  });
});

// The measure itself: at the limit the keys are listed and filtered one by one.
it('control: 2^16 elements, a Buffer’s keys', () => {
  const { runs, allocated } = cost(makeBuffer(2 ** 16));
  expect(runs).toBeGreaterThanOrEqual(2 ** 16);
  expect(allocated).toBeGreaterThan(MAX_ALLOCATED);
});
