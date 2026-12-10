/**
 * Mechanism tests for `runNodeEntry` (ADR-0137 fix) — the shared "run a VFS
 * Node entry through the module loader" primitive that both the shell
 * `.bin` executor and `child_process` spawn route through.
 *
 * REAL Memory VFS + REAL `createModuleLoader` — no mock of the unit under test.
 * This pins the MECHANISM (shebang-stripped, relative-import-resolving entry
 * execution) without a Worker realm; the Worker transport is COI/e2e-only.
 */

import { MemoryFsSync, resetSyncMirror, setSyncMirror } from '@riftydev/vfs/internal';
import { afterEach, describe, expect, it } from 'vitest';
import { beginNodeEvalUnhandled, resetKeepalive } from '../internal/event-loop-keepalive.ts';
import { createRequire } from './module.ts';
import { parseBinLauncherTarget, runNodeEntry } from './node-entry.ts';

const g = globalThis as Record<string, unknown>;
const originalProcessDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'process');

afterEach(() => {
  resetSyncMirror();
  resetKeepalive();
  if (originalProcessDescriptor === undefined) Reflect.deleteProperty(globalThis, 'process');
  else Object.defineProperty(globalThis, 'process', originalProcessDescriptor);
});

describe('parseBinLauncherTarget', () => {
  it('extracts the dynamic-import target from a linker launcher shim', () => {
    const shim = "#!/usr/bin/env node\nimport('../widget/cli.js');\n";
    expect(parseBinLauncherTarget(shim)).toBe('../widget/cli.js');
  });

  it('returns null when the source is not a recognizable launcher', () => {
    expect(parseBinLauncherTarget('console.log(1);\n')).toBeNull();
  });
});

describe('runNodeEntry', () => {
  it('runs a .bin launcher by importing its CJS target through the loader (shebang + relative)', async () => {
    const vfs = new MemoryFsSync();
    setSyncMirror(vfs);
    vfs.loadFixture({
      '/proj/node_modules/.bin/cli': "#!/usr/bin/env node\nimport('../widget/cli.js');\n",
      '/proj/node_modules/widget/package.json': JSON.stringify({ name: 'widget' }),
      '/proj/node_modules/widget/cli.js':
        'globalThis.__cli = (globalThis.__cli ?? 0) + 1; module.exports = {};\n',
    });
    g.__cli = 0;

    await runNodeEntry({ vfs, entryPath: '/proj/node_modules/.bin/cli', cwd: '/proj', bin: true });
    await new Promise((r) => setTimeout(r, 0)); // settle the shim's dynamic import

    expect(g.__cli).toBe(1);
  });

  // Node 24, `.bin/x -> ../x/cli.js` run as `node_modules/.bin/x a b`:
  // {"file":"/node_modules/x/cli.js","lib":"lib","argv1":"/node_modules/.bin/x","args":["a","b"]}
  it('runs a .bin link as npm writes it: the bin, main through its real path (ADR-0596)', async () => {
    const vfs = new MemoryFsSync();
    setSyncMirror(vfs);
    vfs.loadFixture({
      '/proj/node_modules/x/cli.js':
        '#!/usr/bin/env node\nglobalThis.__linkBin = { file: __filename, lib: require("./lib/v.js") };\n',
      '/proj/node_modules/x/lib/v.js': 'module.exports = "lib";\n',
    });
    vfs.mkdirSync('/proj/node_modules/.bin', { recursive: true });
    vfs.symlinkSync('../x/cli.js', '/proj/node_modules/.bin/x');

    await runNodeEntry({ vfs, entryPath: '/proj/node_modules/.bin/x', cwd: '/proj', bin: true });

    expect(g.__linkBin).toEqual({ file: '/proj/node_modules/x/cli.js', lib: 'lib' });
  });

  it('reads a launcher shim through a linked directory (store answers ELINK)', async () => {
    const vfs = new MemoryFsSync();
    setSyncMirror(vfs);
    vfs.loadFixture({
      '/real/node_modules/.bin/cli': "#!/usr/bin/env node\nimport('../widget/cli.js');\n",
      '/real/node_modules/widget/cli.js': 'globalThis.__viaDirLink = 1;\n',
    });
    vfs.mkdirSync('/proj', { recursive: true });
    vfs.symlinkSync('../real/node_modules', '/proj/node_modules');
    g.__viaDirLink = 0;

    await runNodeEntry({ vfs, entryPath: '/proj/node_modules/.bin/cli', cwd: '/proj', bin: true });
    await new Promise((r) => setTimeout(r, 0));

    expect(g.__viaDirLink).toBe(1);
  });

  it('refuses by name a .bin link to a non-node program (Linux would exec /bin/sh)', async () => {
    const vfs = new MemoryFsSync();
    vfs.loadFixture({ '/proj/node_modules/x/s.sh': '#!/bin/sh\necho sh-ran\n' });
    vfs.mkdirSync('/proj/node_modules/.bin', { recursive: true });
    vfs.symlinkSync('../x/s.sh', '/proj/node_modules/.bin/s');

    await expect(
      runNodeEntry({ vfs, entryPath: '/proj/node_modules/.bin/s', cwd: '/proj', bin: true }),
    ).rejects.toThrow(/runtime-js\.bin-launcher.*non-node program.*#!\/bin\/sh/);
  });

  it('runs a .bin launcher whose target is ESM', async () => {
    const vfs = new MemoryFsSync();
    vfs.loadFixture({
      '/proj/node_modules/.bin/cli': "#!/usr/bin/env node\nimport('../widget/bin.mjs');\n",
      '/proj/node_modules/widget/package.json': JSON.stringify({ name: 'widget' }),
      '/proj/node_modules/widget/bin.mjs': 'globalThis.__cliEsm = 1;\nexport {};\n',
    });
    g.__cliEsm = 0;

    await runNodeEntry({ vfs, entryPath: '/proj/node_modules/.bin/cli', cwd: '/proj', bin: true });
    await new Promise((r) => setTimeout(r, 0));

    expect(g.__cliEsm).toBe(1);
  });

  it('runs a Prettier-style CJS bin that builds its ESM importer with Function', async () => {
    const vfs = new MemoryFsSync();
    setSyncMirror(vfs);
    vfs.loadFixture({
      '/proj/node_modules/.bin/prettier':
        "#!/usr/bin/env node\nimport('../prettier/bin/prettier.cjs');\n",
      '/proj/node_modules/prettier/package.json': JSON.stringify({ name: 'prettier' }),
      '/proj/node_modules/prettier/bin/prettier.cjs': `
        const importModule = new Function('specifier', 'return import(specifier)');
        module.exports.__promise = importModule('../internal/legacy-cli.mjs').then((m) => m.run());
      `,
      '/proj/node_modules/prettier/internal/legacy-cli.mjs': `
        import fs from 'node:fs';
        export function run() {
          fs.writeFileSync('/proj/out.txt', 'formatted');
        }
      `,
    });

    await runNodeEntry({
      vfs,
      entryPath: '/proj/node_modules/.bin/prettier',
      cwd: '/proj',
      bin: true,
    });
    await new Promise((r) => setTimeout(r, 0));

    expect(new TextDecoder().decode(vfs.readFileBytesSync('/proj/out.txt'))).toBe('formatted');
  });

  it('awaits a CJS bin exported __promise before the launcher run resolves', async () => {
    const vfs = new MemoryFsSync();
    setSyncMirror(vfs);
    vfs.loadFixture({
      '/proj/node_modules/.bin/prettier':
        "#!/usr/bin/env node\nimport('../prettier/bin/prettier.cjs');\n",
      '/proj/node_modules/prettier/package.json': JSON.stringify({ name: 'prettier' }),
      '/proj/node_modules/prettier/bin/prettier.cjs': `
        const fs = require('node:fs');
        module.exports.__promise = new Promise((resolve) => {
          setTimeout(() => {
            fs.writeFileSync('/proj/async-out.txt', 'settled');
            resolve();
          }, 0);
        });
      `,
    });

    await runNodeEntry({
      vfs,
      entryPath: '/proj/node_modules/.bin/prettier',
      cwd: '/proj',
      bin: true,
    });

    expect(new TextDecoder().decode(vfs.readFileBytesSync('/proj/async-out.txt'))).toBe('settled');
  });

  it('runs a plain Node script entry (child_process node <script>) including a shebang', async () => {
    const vfs = new MemoryFsSync();
    vfs.loadFixture({
      '/work/script.js': '#!/usr/bin/env node\nglobalThis.__script = 1;\n',
    });
    g.__script = 0;

    await runNodeEntry({ vfs, entryPath: '/work/script.js', cwd: '/work' });

    expect(g.__script).toBe(1);
  });

  it('projects a hashbang eval syntax error onto its second source line', async () => {
    const vfs = new MemoryFsSync();
    const source = '#!/usr/bin/env node\nreturn 1';
    let thrown: unknown;

    try {
      await runNodeEntry({
        kind: 'eval',
        vfs,
        cwd: '/work',
        source,
        print: false,
        explicitCommonJs: false,
      });
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(SyntaxError);
    expect((thrown as Error).stack).toBe(
      '[eval]:2\nreturn 1\n^^^^^^\nReturn statement is not allowed here\n\nSyntaxError: Illegal return statement',
    );
  });

  it('projects an explicit CommonJS TypeScript syntax error onto the const binding', async () => {
    const vfs = new MemoryFsSync();
    const source = 'const n: number = 1';
    let thrown: unknown;

    try {
      await runNodeEntry({
        kind: 'eval',
        vfs,
        cwd: '/work',
        source,
        print: false,
        explicitCommonJs: true,
      });
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(SyntaxError);
    expect((thrown as Error).stack).toBe(
      '[eval]:1\nconst n: number = 1\n      ^\n\nSyntaxError: Missing initializer in const declaration',
    );
  });

  it('points an eval throw diagnostic at the ThrowStatement after earlier code', async () => {
    const vfs = new MemoryFsSync();
    const source = "const x=1; throw new Error('x')";
    let thrown: unknown;

    try {
      await runNodeEntry({
        kind: 'eval',
        vfs,
        cwd: '/work',
        source,
        print: false,
        explicitCommonJs: false,
      });
    } catch (error) {
      thrown = error;
    }

    expect((thrown as Error).stack).toBe(
      "[eval]:1\nconst x=1; throw new Error('x')\n           ^\n\nError: x\n    at [eval]:1:18",
    );
  });

  it('preserves a runtime-owned SyntaxError prelude before the eval user frame', async () => {
    const vfs = new MemoryFsSync();
    let thrown: unknown;

    try {
      await runNodeEntry({
        kind: 'eval',
        vfs,
        cwd: '/work',
        source: "JSON.parse('{')",
        print: false,
        explicitCommonJs: false,
      });
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(SyntaxError);
    expect((thrown as Error).stack).toBe(
      "SyntaxError: Expected property name or '}' in JSON at position 1 (line 1 column 2)\n" +
        '    at JSON.parse (<anonymous>)\n' +
        '    at [eval]:1:6',
    );
  });

  it('uses process terminal capabilities captured before eval mutates the global', async () => {
    const stdout: string[] = [];
    const stderr: string[] = [];
    const exits: number[] = [];
    Object.defineProperty(globalThis, 'process', {
      configurable: true,
      writable: true,
      value: {
        stdout: { write: (chunk: string) => stdout.push(chunk) },
        stderr: { write: (chunk: string) => stderr.push(chunk) },
        exit(code: number) {
          exits.push(code);
          throw Object.assign(new Error(`process.exit(${String(code)})`), {
            code: 'RIFTY_PROCESS_EXIT',
            exitCode: code,
          });
        },
      },
    });

    await runNodeEntry({
      kind: 'eval',
      vfs: new MemoryFsSync(),
      cwd: '/work',
      source: 'globalThis.process={poisoned:true};42',
      print: true,
      explicitCommonJs: false,
    });
    expect(beginNodeEvalUnhandled(new Error('later'), 'uncaught-error')).toBe(true);
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    expect(stdout).toEqual(['42\n']);
    expect(stderr).toHaveLength(1);
    expect(stderr[0]).toContain('Error: later');
    expect(exits).toEqual([1]);
  });

  it('reports print failure through captured stderr before exiting 1', async () => {
    const printFailure = new Error('stdout failed');
    const stderr: string[] = [];
    const exits: number[] = [];
    Object.defineProperty(globalThis, 'process', {
      configurable: true,
      writable: true,
      value: {
        stdout: {
          write() {
            throw printFailure;
          },
        },
        stderr: { write: (chunk: string) => stderr.push(chunk) },
        exit(code: number) {
          exits.push(code);
          throw Object.assign(new Error(`process.exit(${String(code)})`), {
            code: 'RIFTY_PROCESS_EXIT',
            exitCode: code,
          });
        },
      },
    });

    await runNodeEntry({
      kind: 'eval',
      vfs: new MemoryFsSync(),
      cwd: '/work',
      source: '42',
      print: true,
      explicitCommonJs: false,
    });
    expect(beginNodeEvalUnhandled(new Error('later'), 'uncaught-error')).toBe(true);
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    expect(stderr).toHaveLength(1);
    expect(stderr[0]).toContain('Error: stdout failed');
    expect(exits).toEqual([1]);
  });

  it('does not treat a plain script exported Promise as a process-lifecycle handle', async () => {
    const vfs = new MemoryFsSync();
    vfs.loadFixture({
      '/work/script.cjs': 'module.exports.__promise = new Promise(() => {});\n',
    });

    const result = await Promise.race([
      runNodeEntry({ vfs, entryPath: '/work/script.cjs', cwd: '/work' }).then(
        () => 'resolved' as const,
      ),
      new Promise<'timed-out'>((resolve) => setTimeout(() => resolve('timed-out'), 50)),
    ]);

    expect(result).toBe('resolved');
  });

  it('throws a loud, named error when a .bin shim is not a recognizable launcher (never a silent no-op)', async () => {
    const vfs = new MemoryFsSync();
    vfs.loadFixture({ '/proj/node_modules/.bin/weird': 'not a launcher\n' });

    await expect(
      runNodeEntry({ vfs, entryPath: '/proj/node_modules/.bin/weird', cwd: '/proj', bin: true }),
    ).rejects.toThrow(/launcher/);
  });

  it('reshapes a missing ENTRY into a Node-faithful MODULE_NOT_FOUND (requireStack [], printed form)', async () => {
    // backlog/runtime-js/node-entry-miss-node-shape: `node ./nope.js` must emit
    // real Node's multi-line `Error: Cannot find module '<abs>'` + `{ code,
    // requireStack: [] }` on the child stderr (the kernel worker-entry writes
    // `err.stack`), NOT rifty's `ModuleLoadError` name + internal frames. The
    // entry has no requirer, so requireStack is empty (no `Require stack:` block).
    const vfs = new MemoryFsSync();
    vfs.mkdirSync('/w', { recursive: true });

    let thrown: unknown;
    try {
      await runNodeEntry({ vfs, entryPath: '/w/nope.js', cwd: '/w' });
    } catch (e) {
      thrown = e;
    }

    expect(thrown).toBeInstanceOf(Error);
    const err = thrown as Error & { code?: string; requireStack?: readonly string[] };
    expect(err.code).toBe('MODULE_NOT_FOUND');
    expect(err.requireStack).toEqual([]);
    expect(err.stack).toBe(
      "Error: Cannot find module '/w/nope.js'\n{\n  code: 'MODULE_NOT_FOUND',\n  requireStack: []\n}",
    );
  });

  it('does NOT fake-shape an ESM import() miss into the CJS form (Node uses ERR_MODULE_NOT_FOUND)', async () => {
    // A nested ESM `import` miss is a DIFFERENT Node error than CJS — real Node
    // emits `Error [ERR_MODULE_NOT_FOUND]: Cannot find module '<abs>' imported
    // from <parent>` (no requireStack, a `url` prop), NOT the CJS MODULE_NOT_FOUND
    // form. rifty does not emit that shape yet, so the honest rifty ModuleLoadError
    // must surface unchanged here — never masquerade as a (wrong) CJS Node error.
    // The entry-miss reshape stays correct: Node runs a missing `.mjs` entry
    // through the CJS loader (MODULE_NOT_FOUND), tested above.
    // TODO(backlog: runtime-js/esm-import-miss-err-module-not-found)
    const vfs = new MemoryFsSync();
    vfs.loadFixture({ '/w/app.mjs': "import './missing.mjs';\n" });

    let thrown: unknown;
    try {
      await runNodeEntry({ vfs, entryPath: '/w/app.mjs', cwd: '/w' });
    } catch (e) {
      thrown = e;
    }

    const err = thrown as Error & { code?: string; requireStack?: readonly string[] };
    expect(err.code).toBe('MODULE_NOT_FOUND');
    expect(err.name).toBe('ModuleLoadError');
    expect(err.requireStack).toBeUndefined();
    expect(err.stack ?? '').not.toMatch(/^Error: Cannot find module/);
  });

  it('reshapes a NESTED require miss with a Node-faithful Require-stack block + populated requireStack', async () => {
    const vfs = new MemoryFsSync();
    vfs.loadFixture({ '/w/app.js': "require('./gone.js');\n" });

    let thrown: unknown;
    try {
      await runNodeEntry({ vfs, entryPath: '/w/app.js', cwd: '/w' });
    } catch (e) {
      thrown = e;
    }

    const err = thrown as Error & { code?: string; requireStack?: readonly string[] };
    expect(err.code).toBe('MODULE_NOT_FOUND');
    expect(err.requireStack).toEqual(['/w/app.js']);
    expect(err.stack).toBe(
      "Error: Cannot find module './gone.js'\n" +
        'Require stack:\n' +
        '- /w/app.js\n' +
        '{\n' +
        "  code: 'MODULE_NOT_FOUND',\n" +
        "  requireStack: [ '/w/app.js' ]\n" +
        '}',
    );
  });

  // Regression: a Node entry may call `module.createRequire(import.meta.url)`
  // (Rolldown's `wasi-worker.mjs` does, in a worker_threads pthread realm).
  // `runNodeEntry` must publish a `createRequire` impl backed by its loader, else
  // `createRequire` throws "no loader registered".
  it('registers a `createRequire` impl backed by the entry loader', async () => {
    const vfs = new MemoryFsSync();
    vfs.loadFixture({
      '/work/dep.js': 'module.exports = { answer: 42 };\n',
      '/work/main.js': 'module.exports = {};\n',
    });
    await runNodeEntry({ vfs, entryPath: '/work/main.js', cwd: '/work' });

    // createRequire is now wired for this realm — resolve a sibling CJS module.
    const req = createRequire('/work/main.js') as (id: string) => { answer: number };
    expect(req('./dep.js').answer).toBe(42);
  });

  it('honors createRequire extension hooks that compile replacement CJS source', async () => {
    const vfs = new MemoryFsSync();
    vfs.loadFixture({
      '/work/main.mjs': `
        import { createRequire } from 'node:module';
        const req = createRequire(import.meta.url);
        const target = req.resolve('./vite.config.js');
        const defaultLoader = req.extensions['.js'];
        req.extensions['.js'] = (module, filename) => {
          if (filename === target) {
            module._compile(
              "module.exports = { source: 'bundled', dep: require('./dep.js') };",
              filename,
            );
          } else {
            defaultLoader(module, filename);
          }
        };
        delete req.cache[target];
        try {
          globalThis.__riftyRequireExtensionResult = req('./vite.config.js');
        } finally {
          req.extensions['.js'] = defaultLoader;
          delete req.cache[target];
        }
      `,
      '/work/vite.config.js': 'export default { source: "original" };\n',
      '/work/dep.js': 'module.exports = "dep";\n',
    });

    Reflect.deleteProperty(globalThis, '__riftyRequireExtensionResult');
    try {
      await runNodeEntry({ vfs, entryPath: '/work/main.mjs', cwd: '/work' });
      expect(
        (globalThis as { __riftyRequireExtensionResult?: unknown }).__riftyRequireExtensionResult,
      ).toEqual({ source: 'bundled', dep: 'dep' });
    } finally {
      Reflect.deleteProperty(globalThis, '__riftyRequireExtensionResult');
    }
  });
});
