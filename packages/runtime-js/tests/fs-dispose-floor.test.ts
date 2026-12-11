/**
 * ES2022 floor (Chromium 108, ADR-0469) for `fs` disposable members:
 * - On an engine with `Symbol.dispose` / `Symbol.asyncDispose`, `fs.mkdtempDisposableSync`,
 *   `fs.promises.mkdtempDisposable`, and `FileHandle` answer to the engine's own symbols.
 * - On an engine lacking them, no member is keyed by `"undefined"`; they answer to
 *   `primordials.SymbolDispose` / `primordials.SymbolAsyncDispose` (`Symbol.for('nodejs.dispose')` /
 *   `Symbol.for('nodejs.asyncDispose')`).
 * - If a polyfill sets `Symbol.dispose` / `Symbol.asyncDispose` before rifty loads, they answer to
 *   that pre-load symbol.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FileHandle } from '../src/builtins/fs-filehandle.ts';
import { MemoryFsSync, setSyncMirror } from '../src/builtins/fs-sync-mirror.ts';
import fs from '../src/builtins/fs.ts';
import { ensureRuntimeJsBuiltinsRegistered } from '../src/builtins/index.ts';

const here = dirname(fileURLToPath(import.meta.url));
let bundleDir = '';
let bundleUrl = '';

function runFloorChild(setupSymbol: string): Record<string, unknown> {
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

      const { MemoryFsSync, setSyncMirror, ensureRuntimeJsBuiltinsRegistered, fs: fsMod, FileHandle: FH } = await import(${JSON.stringify(bundleUrl)});

      const vfs = new MemoryFsSync();
      vfs.mkdirSync('/tmp', { recursive: true });
      vfs.writeFileSync('/tmp/f.txt', new TextEncoder().encode('hi'));
      setSyncMirror(vfs);
      ensureRuntimeJsBuiltinsRegistered();

      const expectedDispose = FloorSymbol.dispose ?? OrigSymbol.for('nodejs.dispose');
      const expectedAsyncDispose = FloorSymbol.asyncDispose ?? OrigSymbol.for('nodejs.asyncDispose');

      const dSync = fsMod.mkdtempDisposableSync('/tmp/s-');
      const syncPath = dSync.path;
      const syncHasUndef = Object.hasOwn(dSync, 'undefined');
      const syncStringKeys = Object.keys(dSync);
      const syncFnType = typeof dSync[expectedDispose];
      dSync[expectedDispose]?.();
      const syncRemoved = !fsMod.existsSync(syncPath);

      const dAsync = await fsMod.promises.mkdtempDisposable('/tmp/a-');
      const asyncPath = dAsync.path;
      const asyncHasUndef = Object.hasOwn(dAsync, 'undefined');
      const asyncStringKeys = Object.keys(dAsync);
      const asyncFnType = typeof dAsync[expectedAsyncDispose];
      await dAsync[expectedAsyncDispose]?.();
      const asyncRemoved = !fsMod.existsSync(asyncPath);

      const fh = await fsMod.promises.open('/tmp/f.txt', 'r');
      const fhHasUndef = Object.hasOwn(FH.prototype, 'undefined');
      const fhFnType = typeof fh[expectedAsyncDispose];
      await fh[expectedAsyncDispose]?.();
      const fhClosed = fh.fd === -1;

      process.stdout.write(JSON.stringify({
        syncHasUndef,
        syncStringKeys,
        syncFnType,
        syncRemoved,
        asyncHasUndef,
        asyncStringKeys,
        asyncFnType,
        asyncRemoved,
        fhHasUndef,
        fhFnType,
        fhClosed,
      }));
      `,
    ],
    { encoding: 'utf8' },
  );
  return JSON.parse(raw) as Record<string, unknown>;
}

describe('fs disposable members at the ES2022 floor', () => {
  beforeAll(async () => {
    bundleDir = mkdtempSync(join(tmpdir(), 'rifty-fs-dispose-floor-'));
    const outfile = join(bundleDir, 'bundle.mjs');
    await build({
      stdin: {
        contents: `
          export { MemoryFsSync, setSyncMirror } from ${JSON.stringify(join(here, '../src/builtins/fs-sync-mirror.ts'))};
          export { ensureRuntimeJsBuiltinsRegistered } from ${JSON.stringify(join(here, '../src/builtins/index.ts'))};
          export { default as fs } from ${JSON.stringify(join(here, '../src/builtins/fs.ts'))};
          export { FileHandle } from ${JSON.stringify(join(here, '../src/builtins/fs-filehandle.ts'))};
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

  it('answers to the engine native Symbol.dispose and Symbol.asyncDispose when present', async () => {
    const vfs = new MemoryFsSync();
    vfs.mkdirSync('/tmp', { recursive: true });
    vfs.writeFileSync('/tmp/f.txt', new TextEncoder().encode('hi'));
    setSyncMirror(vfs);
    ensureRuntimeJsBuiltinsRegistered();

    const dSync = fs.mkdtempDisposableSync('/tmp/s-') as unknown as Record<PropertyKey, unknown>;
    expect(Object.hasOwn(dSync, 'undefined')).toBe(false);
    expect(Object.keys(dSync)).toEqual(['path', 'remove']);
    expect(typeof dSync[Symbol.dispose]).toBe('function');
    (dSync[Symbol.dispose] as () => void)();
    expect(fs.existsSync(dSync.path as string)).toBe(false);

    const dAsync = (await fs.promises.mkdtempDisposable('/tmp/a-')) as unknown as Record<
      PropertyKey,
      unknown
    >;
    expect(Object.hasOwn(dAsync, 'undefined')).toBe(false);
    expect(Object.keys(dAsync)).toEqual(['path', 'remove']);
    expect(typeof dAsync[Symbol.asyncDispose]).toBe('function');
    await (dAsync[Symbol.asyncDispose] as () => Promise<void>)();
    expect(fs.existsSync(dAsync.path as string)).toBe(false);

    const fh = (await fs.promises.open('/tmp/f.txt', 'r')) as unknown as FileHandle &
      Record<PropertyKey, unknown>;
    expect(Object.hasOwn(FileHandle.prototype, 'undefined')).toBe(false);
    expect(typeof fh[Symbol.asyncDispose]).toBe('function');
    await (fh[Symbol.asyncDispose] as () => Promise<void>)();
    expect(fh.fd).toBe(-1);
  });

  it('uses nodejs.dispose / nodejs.asyncDispose with no "undefined" key when the engine lacks the symbols', () => {
    expect(runFloorChild('')).toEqual({
      syncHasUndef: false,
      syncStringKeys: ['path', 'remove'],
      syncFnType: 'function',
      syncRemoved: true,
      asyncHasUndef: false,
      asyncStringKeys: ['path', 'remove'],
      asyncFnType: 'function',
      asyncRemoved: true,
      fhHasUndef: false,
      fhFnType: 'function',
      fhClosed: true,
    });
  });

  it('honors a polyfill Symbol.dispose / Symbol.asyncDispose installed before rifty loads', () => {
    expect(
      runFloorChild(`
        Object.defineProperty(FloorSymbol, 'dispose', { value: OrigSymbol('polyfill.dispose'), configurable: false });
        Object.defineProperty(FloorSymbol, 'asyncDispose', { value: OrigSymbol('polyfill.asyncDispose'), configurable: false });
      `),
    ).toEqual({
      syncHasUndef: false,
      syncStringKeys: ['path', 'remove'],
      syncFnType: 'function',
      syncRemoved: true,
      asyncHasUndef: false,
      asyncStringKeys: ['path', 'remove'],
      asyncFnType: 'function',
      asyncRemoved: true,
      fhHasUndef: false,
      fhFnType: 'function',
      fhClosed: true,
    });
  });

  it('honors an inherited Symbol.asyncDispose installed on Symbol prototype before load', () => {
    expect(
      runFloorChild(`
        Object.defineProperty(FloorSymbol, 'dispose', { value: OrigSymbol('polyfill.dispose'), configurable: false });
        Object.defineProperty(FloorProto, 'asyncDispose', { value: OrigSymbol('inherited.asyncDispose'), configurable: true });
      `),
    ).toEqual({
      syncHasUndef: false,
      syncStringKeys: ['path', 'remove'],
      syncFnType: 'function',
      syncRemoved: true,
      asyncHasUndef: false,
      asyncStringKeys: ['path', 'remove'],
      asyncFnType: 'function',
      asyncRemoved: true,
      fhHasUndef: false,
      fhFnType: 'function',
      fhClosed: true,
    });
  });

  it('honors an own getter Symbol.asyncDispose installed before load with no "undefined" key', () => {
    expect(
      runFloorChild(`
        const getterSym = OrigSymbol('getter.asyncDispose');
        Object.defineProperty(FloorSymbol, 'dispose', { value: OrigSymbol('polyfill.dispose'), configurable: false });
        Object.defineProperty(FloorSymbol, 'asyncDispose', { get: () => getterSym, configurable: true });
      `),
    ).toEqual({
      syncHasUndef: false,
      syncStringKeys: ['path', 'remove'],
      syncFnType: 'function',
      syncRemoved: true,
      asyncHasUndef: false,
      asyncStringKeys: ['path', 'remove'],
      asyncFnType: 'function',
      asyncRemoved: true,
      fhHasUndef: false,
      fhFnType: 'function',
      fhClosed: true,
    });
  });

  const expectedOk = {
    syncHasUndef: false,
    syncStringKeys: ['path', 'remove'],
    syncFnType: 'function',
    syncRemoved: true,
    asyncHasUndef: false,
    asyncStringKeys: ['path', 'remove'],
    asyncFnType: 'function',
    asyncRemoved: true,
    fhHasUndef: false,
    fhFnType: 'function',
    fhClosed: true,
  };

  it('handles partial engine: Symbol.dispose present, Symbol.asyncDispose absent', () => {
    expect(
      runFloorChild(`
        Object.defineProperty(FloorSymbol, 'dispose', { value: OrigSymbol('partial.dispose'), configurable: false });
      `),
    ).toEqual(expectedOk);
  });

  it('handles partial engine: Symbol.dispose absent, Symbol.asyncDispose present', () => {
    expect(
      runFloorChild(`
        Object.defineProperty(FloorSymbol, 'asyncDispose', { value: OrigSymbol('partial.asyncDispose'), configurable: false });
      `),
    ).toEqual(expectedOk);
  });

  it('handles a frozen Symbol when both symbols are absent', () => {
    expect(runFloorChild('Object.freeze(FloorSymbol);')).toEqual(expectedOk);
  });
});
