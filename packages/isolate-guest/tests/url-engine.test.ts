/**
 * The guest `URL` engine's wasm memory exhausted (ADR-0590, `src/guest/node-url/ada.ts`): no room
 * for an input, or ada running out mid-call (it traps). Each calls the `exhausted` host function
 * once; an embedder whose hook returns sees a `RangeError`, and nothing is left half-installed: the
 * next parse starts a fresh engine. (A module that cannot be built in a host isolate: V8 disposes
 * the isolate for its limit first, `isolate-host/tests/url-memory.test.ts`.)
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * ada.ts in this process over the real module: the host functions are this test's, as an
 * embedder's; each `WebAssembly.Instance` the engine builds is recorded (built by V8 as ever) so
 * the test can take the engine's own memory through its own exports.
 */
describe('ada.ts: wasm memory exhausted', () => {
  const RealInstance = WebAssembly.Instance;
  const instances: WebAssembly.Instance[] = [];
  let exhaustedCalls = 0;
  let binding: typeof import('../src/guest/node-url/ada.ts').adaBinding;
  beforeAll(async () => {
    (globalThis as Record<string, unknown>).__riftyIsolateHost = {
      write: () => {},
      exhausted: () => {
        exhaustedCalls++;
      },
    };
    // A recording proxy: the real constructor builds each instance; `prototype` is the real one.
    WebAssembly.Instance = new Proxy(RealInstance, {
      construct(target, args, newTarget) {
        const instance = Reflect.construct(target, args, newTarget) as WebAssembly.Instance;
        instances.push(instance);
        return instance;
      },
    });
    binding = (await import('../src/guest/node-url/ada.ts')).adaBinding;
    WebAssembly.Instance = RealInstance;
  });
  afterAll(() => {
    WebAssembly.Instance = RealInstance;
  });

  interface Exports {
    memory: WebAssembly.Memory;
    rifty_alloc(size: number): number;
    rifty_free(ptr: number): void;
  }
  /** ada.wasm instances (each build also makes one zlib.wasm instance, to inflate it). */
  const engines = () => instances.filter((i) => 'rifty_alloc' in i.exports);
  const engine = (): Exports => engines().at(-1)?.exports as unknown as Exports;
  /** Every byte the engine's allocator can still hand out, taken; the pointers. */
  function takeAll(x: Exports): number[] {
    const max = 65536 - x.memory.buffer.byteLength / 65536;
    for (let pages = max; pages > 0; pages >>= 1)
      try {
        x.memory.grow(pages);
      } catch {}
    const taken: number[] = [];
    for (let size = 1 << 30; size >= 8; ) {
      const ptr = x.rifty_alloc(size) >>> 0;
      if (ptr === 0) size >>= 1;
      else taken.push(ptr);
    }
    return taken;
  }

  it('no room for the input: exhausted, then a fresh engine', () => {
    expect(binding.parse('http://a/', undefined, true)).toBe('http://a/');
    expect(engines().length).toBe(1);
    takeAll(engine());
    expect(() => binding.parse('http://b/', undefined, true)).toThrow(
      'isolate-guest URL engine: memory exhausted',
    );
    expect(exhaustedCalls).toBe(1);
    expect(binding.parse('http://c/d', undefined, true)).toBe('http://c/d');
    expect(engines().length).toBe(2);
  });

  it('ada runs out mid-parse (a trap): exhausted, then a fresh engine', () => {
    const x = engine();
    // Room for the input copy only (3 bytes a UTF-16 unit): its percent-encoded href does not fit.
    const input = `http://a/${'"'.repeat(20_000)}`;
    const reserved = x.rifty_alloc(input.length * 3) >>> 0;
    expect(reserved).not.toBe(0);
    takeAll(x);
    x.rifty_free(reserved);
    const before = exhaustedCalls;
    let error: unknown;
    try {
      binding.parse(input, undefined, true);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(RangeError);
    expect((error as RangeError).cause).toBeInstanceOf(WebAssembly.RuntimeError);
    expect(exhaustedCalls).toBe(before + 1);
    expect(binding.parse(input, undefined, true)?.length).toBe(9 + 3 * 20_000);
    expect(engines().length).toBe(3);
  });
});
