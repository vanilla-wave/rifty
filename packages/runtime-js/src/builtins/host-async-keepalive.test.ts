/**
 * ADR-0529's WebAssembly hold as accounting: one ref per call that starts a host compile job,
 * taken at the call, released when it settles; the drain ends only after the last release. The
 * boundary is V8's compile timing: the target's `compile`/`instantiate` return promises this test
 * settles. The wrapper, the ref count and `awaitDrain` are the real ones.
 */
import { setProcessEndingProbe } from '@riftydev/io';
import { afterEach, describe, expect, it } from 'vitest';
import { activeRefs, awaitDrain, resetKeepalive } from '../internal/event-loop-keepalive.ts';
import { installWebAssemblyHold } from './host-async-hold.ts';
import { installHostAsyncKeepalive } from './host-async-keepalive.ts';

afterEach(() => resetKeepalive());

type Settle = { resolve(value: unknown): void; reject(reason: unknown): void };
/** A WebAssembly namespace whose calls stay pending until the test settles them. */
function wasmTarget() {
  const pending: Settle[] = [];
  const call = (): Promise<unknown> =>
    new Promise((resolve, reject) => pending.push({ resolve, reject }));
  const WebAssembly = {
    compile: function compile(_source: unknown) {
      return call();
    },
    instantiate: function instantiate(_source: unknown, _imports?: unknown) {
      return call();
    },
  };
  installHostAsyncKeepalive({ WebAssembly } as never);
  return {
    wasm: WebAssembly as Record<'compile' | 'instantiate', (...a: unknown[]) => Promise<unknown>>,
    pending,
  };
}
const turn = () => new Promise((r) => setImmediate(r));
const bytes = () => Uint8Array.of(0, 0x61, 0x73, 0x6d, 1, 0, 0, 0);

describe('WebAssembly hold accounting (ADR-0529)', () => {
  it('one ref per pending call, from the call to its settle', async () => {
    const { wasm, pending } = wasmTarget();
    const a = wasm.compile(bytes());
    expect(activeRefs()).toBe(1);
    const b = wasm.instantiate(bytes().buffer, {});
    expect(activeRefs()).toBe(2);
    pending[1]?.reject(new TypeError('imports'));
    await expect(b).rejects.toThrow('imports');
    expect(activeRefs()).toBe(1);
    pending[0]?.resolve('module');
    await expect(a).resolves.toBe('module');
    expect(activeRefs()).toBe(0);
  });

  it('the drain ends only after the last release, on its idle rounds', async () => {
    const { wasm, pending } = wasmTarget();
    void wasm.compile(bytes());
    const rounds: (() => void)[] = [];
    let drained = false;
    void awaitDrain({ scheduleMacrotask: (cb) => rounds.push(cb) }).then(() => {
      drained = true;
    });
    const round = async (): Promise<void> => {
      rounds.shift()?.();
      await turn();
    };
    for (let i = 0; i < 20; i++) await round();
    expect(drained).toBe(false);
    pending[0]?.resolve('module');
    await turn();
    await round();
    expect(drained).toBe(false); // first idle sample
    await round();
    expect(drained).toBe(true);
  });

  it('V8 settles these inside the call: no ref', () => {
    const { wasm, pending } = wasmTarget();
    const source = new globalThis.WebAssembly.Module(bytes());
    for (const args of [
      [source],
      [source, {}],
      [5],
      [],
      [new DataView(new ArrayBuffer(8))],
      [new SharedArrayBuffer(8)],
      [new Uint8Array(0)],
      [bytes(), 5],
      [bytes(), null],
    ]) {
      void wasm.instantiate(...args).catch(() => {});
      void wasm.compile(...args).catch(() => {});
    }
    // Held: `compile(bytes(), 5)` and `compile(bytes(), null)` — V8 compiles them as a job (Node: async).
    expect(activeRefs()).toBe(2);
    expect(pending).toHaveLength(18);
  });
});

describe('a call begun once the process is ending', () => {
  afterEach(() => setProcessEndingProbe(() => false));

  it('settles on a shared realm: rifty’s own digest and compile run there after a command’s exit()', async () => {
    setProcessEndingProbe(() => true);
    const subtle = {
      prototype: { constructor: null, digest: async (): Promise<string> => 'sha' },
    };
    installHostAsyncKeepalive({ SubtleCrypto: subtle } as never);
    await expect(subtle.prototype.digest()).resolves.toBe('sha');
    const { wasm, pending } = wasmTarget();
    const module = wasm.compile(bytes());
    pending[0]?.resolve('module');
    await expect(module).resolves.toBe('module');
    expect(activeRefs()).toBe(0);
  });

  // The call itself runs, as Node's (its option getters are read); only V8's platform task is late.
  it('is made; a platform task’s completion never comes, and holds nothing, where every call is the guest’s', async () => {
    const { wasm, pending } = wasmTarget();
    let ending = false;
    installWebAssemblyHold({ WebAssembly: wasm } as never, () => ending);
    const before = wasm.compile(bytes());
    pending[0]?.resolve('module 1');
    await expect(before).resolves.toBe('module 1');
    ending = true;
    const seen: unknown[] = [];
    for (const call of [wasm.compile(bytes()), wasm.instantiate(bytes())])
      call.then((value) => seen.push(value));
    expect(pending).toHaveLength(3);
    await turn();
    for (const late of pending.slice(1)) late.resolve('late');
    await turn();
    expect({ seen, refs: activeRefs() }).toEqual({ seen: [], refs: 0 });
  });

  it('is answered where V8 settles it inside the call (a throwing option getter)', async () => {
    const refused = async (_source: unknown): Promise<string> => {
      throw new Error('getter');
    };
    const WebAssembly = { compile: refused, instantiate: refused };
    installWebAssemblyHold({ WebAssembly } as never, () => true);
    await expect(WebAssembly.compile(bytes())).rejects.toThrow('getter');
    await expect(WebAssembly.instantiate(bytes())).rejects.toThrow('getter');
    expect(activeRefs()).toBe(0);
  });
});
