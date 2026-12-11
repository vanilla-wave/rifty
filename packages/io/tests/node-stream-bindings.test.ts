/**
 * Stream core 8a bindings (`src/streams/node/bindings.ts`, ADR-0575 §2) against Node v24.16.0's own
 * (a child with `--expose-internals`, `--no-node-snapshot` so Node builds its primordials at start):
 * the primordials are io's one object (`primordials/node-primordials.ts`, Node's own file), with Node's
 * keys, each of the core's Node's value or shape; the zlib constants and the StreamBase indices are
 * Node's binding data; the tables bind exactly the ids the generated core reads. Behaviour:
 * bindings-vs-node.mts and the differential (tests/integration/node-streams-differential.test.ts).
 */
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { boundIds } from '../src/streams/node/bindings.ts';
import { BINDINGS, INTERNAL_BINDINGS } from '../src/streams/node/generated/node-streams.js';
import { ZLIB_CONSTANTS } from '../src/streams/node/zlib-constants.ts';

const here = dirname(fileURLToPath(import.meta.url));
const tsx = createRequire(import.meta.url).resolve('tsx');
interface Shape {
  readonly type: string;
  readonly name?: string;
  readonly length?: number;
}
const probe = JSON.parse(
  execFileSync(
    process.execPath,
    [
      '--expose-internals',
      '--no-node-snapshot',
      '--import',
      tsx,
      join(here, 'fixtures/node-stream-bindings-vs-node.mts'),
    ],
    { encoding: 'utf8' },
  ),
) as {
  rows: { name: string; identical: boolean; rifty: Shape; node: Shape }[];
  built: { frozen: boolean; proto: null | object; keys: boolean; shapes: string[] };
  onlyRifty: string[];
  zlibShape: { node: unknown; rifty: unknown };
  onlyNode: string[];
  zlib: [string, string][];
  streamWrap: Record<string, number>;
  streamBaseStateLength: number;
  uvEof: number;
};

describe('stream core bindings = Node v24.16.0 bindings', () => {
  it("each primordial: Node's own value, or Node's construction (name, length)", () => {
    const off = probe.rows
      .filter((r) => !r.identical && JSON.stringify(r.rifty) !== JSON.stringify(r.node))
      .map((r) => `${r.name}: rifty ${JSON.stringify(r.rifty)}, Node ${JSON.stringify(r.node)}`);
    expect(off).toEqual([]);
    expect(probe.rows.length).toBe(85);
    // Values Node keeps as the intrinsic itself are the same object here (one realm).
    expect(probe.rows.filter((r) => r.identical).length).toBe(49);
  });

  it("the primordials are the object Node's file builds, with Node's keys", () => {
    expect(probe.built).toEqual({ frozen: true, proto: null, keys: true, shapes: [] });
    expect(probe.onlyNode).toEqual([]);
    // Do not «fix» this comparison: Node's snapshot-built primordials lack 9 keys (`PromiseTry`,
    // `ErrorIsError`, `RegExpEscape`, `MathF16round`, `AtomicsPause`, the Float16 `DataView` pair,
    // `ErrorStackTraceLimit`, `ErrorPrepareStackTrace`), so the child runs `--no-node-snapshot`; and
    // Node runs the file before its bootstrap sets `Error.prepareStackTrace`, while a rebuild sees it
    // (Node's own; no browser has one): one extra key. The core does not read it.
    expect(probe.onlyRifty).toEqual(['ErrorPrepareStackTrace']);
  });

  it("internalBinding('constants').zlib: Node's table, key order included", () => {
    expect(Object.entries(ZLIB_CONSTANTS).map(([k, v]) => [k, String(v)])).toEqual(probe.zlib);
  });

  // Node's test-zlib-const: `zlib.constants.Z_OK = 1` throws in strict mode, `delete` fails.
  it("internalBinding('constants').zlib: Node's object shape (null prototype, read-only keys)", () => {
    expect(probe.zlibShape.rifty).toEqual(probe.zlibShape.node);
  });

  it("internalBinding('stream_wrap') indices and 'uv'.UV_EOF: Node's", () => {
    expect(probe.streamWrap).toEqual({
      kReadBytesOrError: 0,
      kArrayBufferOffset: 1,
      kBytesWritten: 2,
      kLastWriteWasAsync: 3,
    });
    expect(probe.streamBaseStateLength).toBe(4);
    expect(probe.uvEof).toBe(-4095);
  });

  it('the tables bind exactly the ids the generated core reads', () => {
    expect(boundIds()).toEqual({
      modules: [...BINDINGS].sort(),
      internalBindings: [...INTERNAL_BINDINGS].sort(),
    });
  });

  it('creates and runs the generated core when Symbol.dispose, Symbol.asyncDispose and Promise.withResolvers are absent', () => {
    const out = JSON.parse(
      execFileSync(
        process.execPath,
        [
          '--import',
          tsx,
          '--input-type=module',
          '-e',
          `
          delete Promise.withResolvers;
          const OrigSymbol = Symbol;
          const FloorSymbol = function Symbol(d) { return OrigSymbol(d); };
          for (const k of Reflect.ownKeys(OrigSymbol)) {
            if (k === 'dispose' || k === 'asyncDispose' || k === 'length' || k === 'name' || k === 'prototype') continue;
            Object.defineProperty(FloorSymbol, k, Object.getOwnPropertyDescriptor(OrigSymbol, k));
          }
          Object.defineProperty(FloorSymbol, 'prototype', { value: OrigSymbol.prototype, writable: false, enumerable: false, configurable: false });
          Object.defineProperty(globalThis, 'Symbol', { value: FloorSymbol, writable: true, enumerable: false, configurable: true });

          const { primordials } = await import(${JSON.stringify(join(here, '../src/primordials/node-primordials.ts'))});
          const { coreBindings, createNodeStreamCore } = await import(${JSON.stringify(join(here, '../src/streams/node/index.ts'))});
          const { ensureRuntimeJsBuiltinsRegistered } = await import(${JSON.stringify(join(here, '../../runtime-js/src/builtins/index.ts'))});
          ensureRuntimeJsBuiltinsRegistered();

          const seedCheck = {
            symbolDispose: primordials.SymbolDispose === OrigSymbol.for('nodejs.dispose'),
            symbolAsyncDispose: primordials.SymbolAsyncDispose === OrigSymbol.for('nodejs.asyncDispose'),
            promiseWithResolversType: typeof primordials.PromiseWithResolvers,
          };
          // Seeded PromiseWithResolvers captures load-time Promise and ignores later global replacement.
          const SavedPromise = globalThis.Promise;
          globalThis.Promise = function FakePromise() { throw new Error('replaced Promise called'); };
          let resolvedViaSeed = null;
          let rejectedViaSeed = null;
          if (typeof primordials.PromiseWithResolvers === 'function') {
            const p1 = primordials.PromiseWithResolvers();
            p1.resolve('ok-seed');
            resolvedViaSeed = await p1.promise;
            const p2 = primordials.PromiseWithResolvers();
            p2.reject(new Error('rej-seed'));
            rejectedViaSeed = await p2.promise.catch((e) => e.message);
          }
          globalThis.Promise = SavedPromise;

          const b = coreBindings();
          const fakeProcess = { emitWarning() {}, nextTick: (fn, ...a) => queueMicrotask(() => fn(...a)), platform: 'linux', stdout: {}, stderr: {} };
          const core = createNodeStreamCore(b.internalBinding, b.bind, fakeProcess);
          const stream = core('stream');
          const r = new stream.Readable({ read() {} });
          const w = new stream.Writable({ write(_c, _e, cb) { cb(); } });
          const rAsyncDisposeType = typeof r[OrigSymbol.for('nodejs.asyncDispose')];
          const wAsyncDisposeType = typeof w[OrigSymbol.for('nodejs.asyncDispose')];
          await r[OrigSymbol.for('nodejs.asyncDispose')]();
          await w[OrigSymbol.for('nodejs.asyncDispose')]();
          // Exercise real PromiseWithResolvers call sites inside the generated core:
          // Duplex.from(async function*) (fromAsyncGen) and Writable.toWeb (toWeb).
          const fromGen = stream.Duplex.from(async function* () { yield 'A'; yield 'B'; });
          const genChunks = [];
          for await (const chunk of fromGen) genChunks.push(String(chunk));
          const sink = [];
          const writable = new stream.Writable({ write(chunk, _e, cb) { sink.push(Buffer.from(chunk).toString('utf8')); cb(); } });
          const webWriter = stream.Writable.toWeb(writable).getWriter();
          await webWriter.write(new Uint8Array([67, 68]));
          await webWriter.close();
          process.stdout.write(JSON.stringify({
            seedCheck,
            resolvedViaSeed,
            rejectedViaSeed,
            rAsyncDisposeType,
            wAsyncDisposeType,
            rDestroyed: r.destroyed,
            wDestroyed: w.destroyed,
            fromGen: genChunks.join(''),
            toWeb: sink.join(''),
          }));
          `,
        ],
        { encoding: 'utf8' },
      ),
    );
    expect(out).toEqual({
      seedCheck: {
        symbolDispose: true,
        symbolAsyncDispose: true,
        promiseWithResolversType: 'function',
      },
      resolvedViaSeed: 'ok-seed',
      rejectedViaSeed: 'rej-seed',
      rAsyncDisposeType: 'function',
      wAsyncDisposeType: 'function',
      rDestroyed: true,
      wDestroyed: true,
      fromGen: 'AB',
      toWeb: 'CD',
    });
  });

  const runPrimordialsChild = (setup: string) =>
    JSON.parse(
      execFileSync(
        process.execPath,
        [
          '--import',
          tsx,
          '--input-type=module',
          '-e',
          `
          const OrigSymbol = Symbol;
          const OrigPromise = Promise;
          ${setup}
          try {
            const { primordials } = await import(${JSON.stringify(join(here, '../src/primordials/node-primordials.ts'))});
            const desc = (k) => {
              const d = Object.getOwnPropertyDescriptor(primordials, k);
              return d ? { enumerable: d.enumerable, writable: d.writable, configurable: d.configurable } : null;
            };
            const wr = primordials.PromiseWithResolvers();
            wr.resolve('ok');
            const val = await wr.promise;
            process.stdout.write(JSON.stringify({
              ok: true,
              dispose: String(primordials.SymbolDispose),
              asyncDispose: String(primordials.SymbolAsyncDispose),
              wrType: typeof primordials.PromiseWithResolvers,
              wrVal: val,
              descs: {
                dispose: desc('SymbolDispose'),
                asyncDispose: desc('SymbolAsyncDispose'),
                withResolvers: desc('PromiseWithResolvers'),
              },
            }));
          } catch (e) {
            process.stdout.write(JSON.stringify({ ok: false, name: e.name, message: e.message }));
          }
          `,
        ],
        { encoding: 'utf8' },
      ),
    ) as Record<string, unknown>;

  it('partial engine: keeps native Promise.withResolvers while seeding absent dispose symbols', () => {
    const partial = runPrimordialsChild(`
      const FloorSymbol = function Symbol(d) { return OrigSymbol(d); };
      for (const k of Reflect.ownKeys(OrigSymbol)) {
        if (k === 'dispose' || k === 'asyncDispose' || k === 'length' || k === 'name' || k === 'prototype') continue;
        Object.defineProperty(FloorSymbol, k, Object.getOwnPropertyDescriptor(OrigSymbol, k));
      }
      Object.defineProperty(FloorSymbol, 'prototype', { value: OrigSymbol.prototype, writable: false, enumerable: false, configurable: false });
      Object.defineProperty(globalThis, 'Symbol', { value: FloorSymbol, writable: true, enumerable: false, configurable: true });
    `);
    expect(partial).toEqual({
      ok: true,
      dispose: 'Symbol(nodejs.dispose)',
      asyncDispose: 'Symbol(nodejs.asyncDispose)',
      wrType: 'function',
      wrVal: 'ok',
      descs: {
        dispose: { enumerable: false, writable: false, configurable: false },
        asyncDispose: { enumerable: false, writable: false, configurable: false },
        withResolvers: { enumerable: false, writable: false, configurable: false },
      },
    });
  });

  it('binds and uses an own-getter Promise.withResolvers at load', () => {
    const getterWr = runPrimordialsChild(`
      const orig = OrigPromise.withResolvers;
      Object.defineProperty(OrigPromise, 'withResolvers', {
        get() {
          return function customWR() {
            if (this !== OrigPromise) throw new Error('wrong this');
            return orig.call(this);
          };
        },
        configurable: true,
      });
    `);
    expect(getterWr.ok).toBe(true);
    expect(getterWr.wrType).toBe('function');
    expect(getterWr.wrVal).toBe('ok');
  });

  it('fails loudly at load when Symbol.dispose has the wrong type', () => {
    const badSymbol = runPrimordialsChild(`
      const FloorSymbol = function Symbol(d) { return OrigSymbol(d); };
      for (const k of Reflect.ownKeys(OrigSymbol)) {
        if (k === 'dispose' || k === 'length' || k === 'name' || k === 'prototype') continue;
        Object.defineProperty(FloorSymbol, k, Object.getOwnPropertyDescriptor(OrigSymbol, k));
      }
      Object.defineProperty(FloorSymbol, 'prototype', { value: OrigSymbol.prototype, writable: false, enumerable: false, configurable: false });
      Object.defineProperty(FloorSymbol, 'dispose', { get: () => 42, configurable: true });
      Object.defineProperty(globalThis, 'Symbol', { value: FloorSymbol, writable: true, enumerable: false, configurable: true });
    `);
    expect(badSymbol.ok).toBe(false);
    expect(badSymbol.name).toBe('TypeError');
    expect(String(badSymbol.message)).toContain('SymbolDispose');
  });

  it('fails loudly at load when Promise.withResolvers has the wrong type', () => {
    const badPromise = runPrimordialsChild(`
      Object.defineProperty(OrigPromise, 'withResolvers', { value: 42, writable: true, configurable: true });
    `);
    expect(badPromise.ok).toBe(false);
    expect(badPromise.name).toBe('TypeError');
    expect(String(badPromise.message)).toContain('PromiseWithResolvers');
  });
});
