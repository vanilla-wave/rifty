import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { installSymbolDisposePolyfill } from './symbol-dispose-polyfill.ts';

const here = dirname(fileURLToPath(import.meta.url));
let bundleDir = '';
let bundleUrl = '';

function runFloorChild(setupSymbol: string, action: string): Record<string, unknown> {
  const raw = execFileSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `
      const OrigSymbol = Symbol;
      const FloorProto = Object.create(Function.prototype);
      const FloorSymbol = function Symbol(d) { return OrigSymbol(d); };
      Object.setPrototypeOf(FloorSymbol, FloorProto);
      for (const k of Reflect.ownKeys(OrigSymbol)) {
        if (k === 'dispose' || k === 'asyncDispose' || k === 'length' || k === 'name' || k === 'prototype') continue;
        Object.defineProperty(FloorSymbol, k, Object.getOwnPropertyDescriptor(OrigSymbol, k));
      }
      Object.defineProperty(FloorSymbol, 'prototype', { value: OrigSymbol.prototype, writable: false, enumerable: false, configurable: false });
      ${setupSymbol}
      Object.defineProperty(globalThis, 'Symbol', { value: FloorSymbol, writable: true, enumerable: false, configurable: true });

      const mod = await import(${JSON.stringify(bundleUrl)});
      ${action}

      const desc = (k) => {
        const d = Object.getOwnPropertyDescriptor(FloorSymbol, k);
        if (!d) return null;
        return {
          hasGetter: typeof d.get === 'function',
          typeof: typeof d.value,
          str: typeof d.value === 'symbol' ? String(d.value) : null,
          keyFor: typeof d.value === 'symbol' ? (OrigSymbol.keyFor(d.value) ?? null) : null,
          writable: d.writable ?? null,
          enumerable: d.enumerable ?? null,
          configurable: d.configurable ?? null,
        };
      };

      process.stdout.write(JSON.stringify({
        typeofDispose: typeof FloorSymbol.dispose,
        typeofAsyncDispose: typeof FloorSymbol.asyncDispose,
        hasOwnDispose: Object.hasOwn(FloorSymbol, 'dispose'),
        hasOwnAsyncDispose: Object.hasOwn(FloorSymbol, 'asyncDispose'),
        disposeEqPrimordial: FloorSymbol.dispose === mod.primordials.SymbolDispose,
        asyncDisposeEqPrimordial: FloorSymbol.asyncDispose === mod.primordials.SymbolAsyncDispose,
        descDispose: desc('dispose'),
        descAsyncDispose: desc('asyncDispose'),
      }));
      `,
    ],
    { encoding: 'utf8' },
  );
  return JSON.parse(raw) as Record<string, unknown>;
}

describe('installSymbolDisposePolyfill', () => {
  beforeAll(async () => {
    bundleDir = mkdtempSync(join(tmpdir(), 'rifty-sym-dispose-polyfill-'));
    const outfile = join(bundleDir, 'bundle.mjs');
    await build({
      stdin: {
        contents: `
          export { primordials } from '@riftydev/io';
          export { installSymbolDisposePolyfill } from ${JSON.stringify(join(here, './symbol-dispose-polyfill.ts'))};
        `,
        resolveDir: here,
        loader: 'ts',
      },
      bundle: true,
      format: 'esm',
      platform: 'node',
      target: 'es2022',
      outfile,
    });
    bundleUrl = pathToFileURL(outfile).href;
  });

  afterAll(() => {
    if (bundleDir) rmSync(bundleDir, { recursive: true, force: true });
  });

  it('is a no-op in a native Node 24 realm (keeps native symbols and descriptors)', () => {
    const beforeDispose = Object.getOwnPropertyDescriptor(Symbol, 'dispose');
    const beforeAsync = Object.getOwnPropertyDescriptor(Symbol, 'asyncDispose');
    installSymbolDisposePolyfill();
    expect(Object.getOwnPropertyDescriptor(Symbol, 'dispose')).toEqual(beforeDispose);
    expect(Object.getOwnPropertyDescriptor(Symbol, 'asyncDispose')).toEqual(beforeAsync);
  });

  it('does not touch global Symbol on import alone (embedder page-realm safety)', () => {
    expect(runFloorChild('', '')).toEqual({
      typeofDispose: 'undefined',
      typeofAsyncDispose: 'undefined',
      hasOwnDispose: false,
      hasOwnAsyncDispose: false,
      disposeEqPrimordial: false,
      asyncDisposeEqPrimordial: false,
      descDispose: null,
      descAsyncDispose: null,
    });
  });

  it('defines both symbols with Node 20.19 descriptors and primordial identity, idempotently', () => {
    const result = runFloorChild(
      '',
      'mod.installSymbolDisposePolyfill(); mod.installSymbolDisposePolyfill();',
    );
    expect(result).toEqual({
      typeofDispose: 'symbol',
      typeofAsyncDispose: 'symbol',
      hasOwnDispose: true,
      hasOwnAsyncDispose: true,
      disposeEqPrimordial: true,
      asyncDisposeEqPrimordial: true,
      descDispose: {
        hasGetter: false,
        typeof: 'symbol',
        str: 'Symbol(nodejs.dispose)',
        keyFor: 'nodejs.dispose',
        writable: false,
        enumerable: false,
        configurable: false,
      },
      descAsyncDispose: {
        hasGetter: false,
        typeof: 'symbol',
        str: 'Symbol(nodejs.asyncDispose)',
        keyFor: 'nodejs.asyncDispose',
        writable: false,
        enumerable: false,
        configurable: false,
      },
    });
  });

  it('fills only the missing member on partial engines (Chromium 125–126 shape)', () => {
    const disposeOnly = runFloorChild(
      "Object.defineProperty(FloorSymbol, 'dispose', { value: OrigSymbol('native.dispose'), configurable: false });",
      'mod.installSymbolDisposePolyfill();',
    );
    expect(disposeOnly).toMatchObject({
      disposeEqPrimordial: true,
      asyncDisposeEqPrimordial: true,
      descDispose: { str: 'Symbol(native.dispose)', keyFor: null },
      descAsyncDispose: {
        str: 'Symbol(nodejs.asyncDispose)',
        keyFor: 'nodejs.asyncDispose',
        writable: false,
        enumerable: false,
        configurable: false,
      },
    });

    const asyncOnly = runFloorChild(
      "Object.defineProperty(FloorSymbol, 'asyncDispose', { value: OrigSymbol('native.asyncDispose'), configurable: false });",
      'mod.installSymbolDisposePolyfill();',
    );
    expect(asyncOnly).toMatchObject({
      disposeEqPrimordial: true,
      asyncDisposeEqPrimordial: true,
      descDispose: {
        str: 'Symbol(nodejs.dispose)',
        keyFor: 'nodejs.dispose',
        writable: false,
        enumerable: false,
        configurable: false,
      },
      descAsyncDispose: { str: 'Symbol(native.asyncDispose)', keyFor: null },
    });
  });

  it('preserves pre-loaded inherited and getter Symbol.asyncDispose without shadowing or replacing', () => {
    const inherited = runFloorChild(
      `
        Object.defineProperty(FloorSymbol, 'dispose', { value: OrigSymbol('own.dispose'), configurable: false });
        Object.defineProperty(FloorProto, 'asyncDispose', { value: OrigSymbol('inherited.asyncDispose'), configurable: true });
      `,
      'mod.installSymbolDisposePolyfill();',
    );
    expect(inherited).toMatchObject({
      hasOwnDispose: true,
      hasOwnAsyncDispose: false,
      disposeEqPrimordial: true,
      asyncDisposeEqPrimordial: true,
      descAsyncDispose: null,
    });

    const getter = runFloorChild(
      `
        const g = OrigSymbol('getter.asyncDispose');
        Object.defineProperty(FloorSymbol, 'dispose', { value: OrigSymbol('own.dispose'), configurable: false });
        Object.defineProperty(FloorSymbol, 'asyncDispose', { get: () => g, configurable: true });
      `,
      'mod.installSymbolDisposePolyfill();',
    );
    expect(getter).toMatchObject({
      disposeEqPrimordial: true,
      asyncDisposeEqPrimordial: true,
      descAsyncDispose: { hasGetter: true, configurable: true },
    });
  });
});
