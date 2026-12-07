/**
 * Importing a `.wasm` file (Node 24: a WebAssembly module, ESM integration, with an
 * ExperimentalWarning) is a named gap on every host; `require` of one and `import.meta.resolve`
 * of one stay as before (Node: a CommonJS compile of the bytes; a URL).
 */
import { createModuleLoader } from '@riftydev/runtime-js/loader';
import { MemoryFsSync } from '@riftydev/vfs/internal';
import { describe, expect, it } from 'vitest';

// The smallest module: magic + version.
const WASM = '\0asm\x01\0\0\0';
const GAP =
  /^Not implemented: module-loader\.wasm-import \(import of WebAssembly module \/w\/a\.wasm;/;

function loader(files: Record<string, string>): ReturnType<typeof createModuleLoader> {
  const vfs = new MemoryFsSync();
  vfs.loadFixture({ '/w/a.wasm': WASM, ...files });
  return createModuleLoader(vfs, { cwd: '/w' });
}

describe('import of a .wasm file is the module-loader.wasm-import gap', () => {
  it('static import: the graph fails before any module runs', async () => {
    const l = loader({
      '/w/main.mjs': "globalThis.ranMain = true; import w from './a.wasm';",
    });
    await expect(l.import('./main.mjs', '/w/entry.mjs')).rejects.toMatchObject({
      name: 'NotImplementedError',
      message: expect.stringMatching(GAP),
    });
    expect((globalThis as { ranMain?: boolean }).ranMain).toBeUndefined();
  });

  it('import() from an ES module and from CommonJS', async () => {
    const l = loader({
      '/w/dyn.mjs': "export const p = import('./a.wasm');",
      '/w/dyn.cjs': "exports.p = import('./a.wasm');",
    });
    const fromEsm = (await l.import('./dyn.mjs', '/w/entry.mjs')).p as Promise<unknown>;
    await expect(fromEsm).rejects.toMatchObject({ message: expect.stringMatching(GAP) });
    const fromCjs = (l.require('./dyn.cjs', '/w/entry.cjs') as { p: Promise<unknown> }).p;
    await expect(fromCjs).rejects.toMatchObject({ message: expect.stringMatching(GAP) });
  });

  it('require() and import.meta.resolve are untouched', async () => {
    const l = loader({ '/w/res.mjs': "export const url = import.meta.resolve('./a.wasm');" });
    expect(() => l.require('./a.wasm', '/w/entry.cjs')).toThrow(
      expect.objectContaining({ code: 'SYNTAX_ERROR' }),
    );
    expect((await l.import('./res.mjs', '/w/entry.mjs')).url).toBe('file:///w/a.wasm');
  });
});
