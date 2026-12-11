import { NotImplementedError } from '@riftydev/io';
import { MemoryFsSync, resetSyncMirror, setSyncMirror } from '@riftydev/vfs/internal';
import { afterEach, describe, expect, it } from 'vitest';
import { createModuleLoader } from './loader.ts';
import type { TwinRedirectEvent, TwinRedirectRule } from './twin-substitution.ts';

const encoder = new TextEncoder();

function writeText(vfs: MemoryFsSync, path: string, content: string): void {
  const idx = path.lastIndexOf('/');
  if (idx > 0) vfs.mkdirSync(path.slice(0, idx), { recursive: true });
  vfs.writeFileSync(path, encoder.encode(content));
}

function writePkg(
  vfs: MemoryFsSync,
  root: string,
  pkgJson: Record<string, unknown>,
  files: Record<string, string>,
): void {
  writeText(vfs, `${root}/package.json`, JSON.stringify(pkgJson, null, 2));
  for (const [rel, content] of Object.entries(files)) {
    writeText(vfs, `${root}/${rel}`, content);
  }
}

const CATALOGUE: readonly TwinRedirectRule[] = [
  {
    packageName: 'pkg-native',
    admittedRange: '>=1.2.0 <2.0.0',
    redirects: {
      'lib/main.js': 'lib/main.js',
      'bin/cli.js': 'bin/cli.js',
    },
    twin: { packageName: 'pkg-native-wasm', version: 'same-as-trigger' },
  },
  {
    packageName: '@scope/pkg-hybrid',
    admittedRange: '^3.1.0',
    redirects: {
      'dist/native.js': 'dist/native.js',
    },
    twin: { packageName: '@scope/pkg-hybrid-wasm', version: 'same-as-trigger' },
  },
];

function createTrees(
  layout: 'npm' | 'pnpm',
  version = '1.5.0',
): {
  vfs: MemoryFsSync;
  twinRootFor: (name: string, ver: string) => string | null;
} {
  const vfs = new MemoryFsSync();
  vfs.mkdirSync('/project/node_modules/.bin', { recursive: true });
  writeText(vfs, '/project/package.json', JSON.stringify({ name: 'app', private: true }));

  const nativePkgFiles = {
    'lib/main.js': "throw new Error('NATIVE_PKG_NATIVE_UNSUPPORTED');\n",
    'lib/pure.js': "exports.pure = 'from-original-tree';\n",
    'bin/cli.js': "throw new Error('NATIVE_CLI_UNSUPPORTED');\n",
  };
  const hybridPkgFiles = {
    'dist/index.js':
      "const native = require('./native.js');\nexports.run = () => 'hybrid:' + native.compute();\nexports.pureHelper = () => 'orig-pure';\n",
    'dist/es/entry.js':
      "import { compute } from '../native.js';\nexport const run = () => 'esm-hybrid:' + compute();\nexport const pureTag = 'orig-esm-pure';\n",
    'dist/native.js': "throw new Error('NATIVE_HYBRID_UNSUPPORTED');\n",
  };

  if (layout === 'npm') {
    writePkg(
      vfs,
      '/project/node_modules/pkg-native',
      { name: 'pkg-native', version, main: 'lib/main.js', bin: { 'pkg-native': 'bin/cli.js' } },
      nativePkgFiles,
    );
    vfs.symlinkSync('../pkg-native/bin/cli.js', '/project/node_modules/.bin/pkg-native');
    writePkg(
      vfs,
      '/project/node_modules/@scope/pkg-hybrid',
      {
        name: '@scope/pkg-hybrid',
        version: '3.4.0',
        main: 'dist/index.js',
        exports: {
          '.': { import: './dist/es/entry.js', require: './dist/index.js' },
          './dist/*': './dist/*',
        },
      },
      hybridPkgFiles,
    );
  } else {
    writePkg(
      vfs,
      `/project/node_modules/.pnpm/pkg-native@${version}/node_modules/pkg-native`,
      { name: 'pkg-native', version, main: 'lib/main.js', bin: { 'pkg-native': 'bin/cli.js' } },
      nativePkgFiles,
    );
    vfs.symlinkSync(
      `.pnpm/pkg-native@${version}/node_modules/pkg-native`,
      '/project/node_modules/pkg-native',
    );
    vfs.symlinkSync(
      `../.pnpm/pkg-native@${version}/node_modules/pkg-native/bin/cli.js`,
      '/project/node_modules/.bin/pkg-native',
    );
    writePkg(
      vfs,
      '/project/node_modules/.pnpm/@scope+pkg-hybrid@3.4.0/node_modules/@scope/pkg-hybrid',
      {
        name: '@scope/pkg-hybrid',
        version: '3.4.0',
        main: 'dist/index.js',
        exports: {
          '.': { import: './dist/es/entry.js', require: './dist/index.js' },
          './dist/*': './dist/*',
        },
      },
      hybridPkgFiles,
    );
    vfs.mkdirSync('/project/node_modules/@scope', { recursive: true });
    vfs.symlinkSync(
      '../.pnpm/@scope+pkg-hybrid@3.4.0/node_modules/@scope/pkg-hybrid',
      '/project/node_modules/@scope/pkg-hybrid',
    );
  }

  // Real twin directories pre-populated on VFS
  const twinNativeRoot = `/.rifty/twins/pkg-native-wasm@${version}/node_modules/pkg-native-wasm`;
  writePkg(
    vfs,
    twinNativeRoot,
    { name: 'pkg-native-wasm', version, main: 'lib/main.js' },
    {
      'lib/main.js': `exports.kind = 'twin'; exports.version = ${JSON.stringify(version)}; exports.double = (n) => n * 2;\n`,
      'bin/cli.js': `exports.cli = 'twin-cli-' + ${JSON.stringify(version)};\n`,
    },
  );
  const twinHybridRoot =
    '/.rifty/twins/@scope+pkg-hybrid-wasm@3.4.0/node_modules/@scope/pkg-hybrid-wasm';
  writePkg(
    vfs,
    twinHybridRoot,
    { name: '@scope/pkg-hybrid-wasm', version: '3.4.0' },
    {
      'dist/native.js': "exports.compute = () => 'wasm-ok';\n",
    },
  );

  const twins = new Map<string, string>([
    [`pkg-native-wasm@${version}`, twinNativeRoot],
    ['@scope/pkg-hybrid-wasm@3.4.0', twinHybridRoot],
  ]);

  return {
    vfs,
    twinRootFor: (name, ver) => twins.get(`${name}@${ver}`) ?? null,
  };
}

afterEach(() => resetSyncMirror());

describe('generic load-time twin substitution hook', () => {
  for (const layout of ['npm', 'pnpm'] as const) {
    describe(`${layout} layout`, () => {
      it('redirects require, import, require.resolve, import.meta.resolve, createRequire, and relative ../native.js', async () => {
        const { vfs, twinRootFor } = createTrees(layout);
        setSyncMirror(vfs);
        const events: TwinRedirectEvent[] = [];
        const ensureCalls: string[] = [];
        const loader = createModuleLoader(vfs, {
          cwd: '/project',
          twinSubstitution: {
            catalogue: CATALOGUE,
            ensureTwin(pkg, ver) {
              ensureCalls.push(`${pkg}@${ver}`);
              return twinRootFor(pkg, ver);
            },
            onRedirect(event) {
              events.push(event);
            },
          },
        });

        writeText(
          vfs,
          '/project/cjs-check.cjs',
          `
          const fs = require('node:fs');
          const { createRequire } = require('node:module');
          const nativePkg = require('pkg-native');
          const pure = require('pkg-native/lib/pure.js');
          const hybrid = require('@scope/pkg-hybrid');
          const cr = createRequire('/project/cjs-check.cjs');
          const resolvedNative = require.resolve('pkg-native');
          const resolvedHybridPkg = require.resolve('@scope/pkg-hybrid');
          const resolvedHybridNative = require.resolve('@scope/pkg-hybrid/dist/native.js');
          const src = fs.readFileSync(resolvedNative, 'utf8');
          const m = { exports: {} };
          new Function('exports', 'module', src)(m.exports, m);
          module.exports = {
            kind: nativePkg.kind,
            version: nativePkg.version,
            doubled: nativePkg.double(21),
            pure: pure.pure,
            pureId: require.resolve('pkg-native/lib/pure.js'),
            hybridRun: hybrid.run(),
            hybridPure: hybrid.pureHelper(),
            resolvedNative,
            crResolvedNative: cr.resolve('pkg-native'),
            resolvedHybridPkg,
            resolvedHybridNative,
            evalDoubled: m.exports.double(10),
          };
          `,
        );

        const cjs = loader.require('/project/cjs-check.cjs', '/project') as Record<string, unknown>;
        expect(cjs.kind).toBe('twin');
        expect(cjs.version).toBe('1.5.0');
        expect(cjs.doubled).toBe(42);
        expect(cjs.evalDoubled).toBe(20);
        expect(cjs.pure).toBe('from-original-tree');
        expect(String(cjs.pureId)).toContain('/project/node_modules/');
        expect(cjs.hybridRun).toBe('hybrid:wasm-ok');
        expect(cjs.hybridPure).toBe('orig-pure');
        expect(cjs.resolvedNative).toBe(
          '/.rifty/twins/pkg-native-wasm@1.5.0/node_modules/pkg-native-wasm/lib/main.js',
        );
        expect(cjs.crResolvedNative).toBe(cjs.resolvedNative);
        expect(String(cjs.resolvedHybridPkg)).toContain('/project/node_modules/');
        expect(cjs.resolvedHybridNative).toBe(
          '/.rifty/twins/@scope+pkg-hybrid-wasm@3.4.0/node_modules/@scope/pkg-hybrid-wasm/dist/native.js',
        );

        // ESM: static import of hybrid (whose dist/es/entry.js imports ../native.js) + import.meta.resolve
        writeText(
          vfs,
          '/project/esm-check.mjs',
          `
          import { run, pureTag } from '@scope/pkg-hybrid';
          import nativePkg from 'pkg-native';
          export const result = {
            esmHybridRun: run(),
            pureTag,
            nativeKind: nativePkg.kind,
            metaNative: import.meta.resolve('pkg-native'),
            metaHybridNative: import.meta.resolve('@scope/pkg-hybrid/dist/native.js'),
          };
          `,
        );
        const esm = (await loader.import('/project/esm-check.mjs', '/project')) as {
          result: Record<string, unknown>;
        };
        expect(esm.result.esmHybridRun).toBe('esm-hybrid:wasm-ok');
        expect(esm.result.pureTag).toBe('orig-esm-pure');
        expect(esm.result.nativeKind).toBe('twin');
        expect(esm.result.metaNative).toBe(
          'file:///.rifty/twins/pkg-native-wasm@1.5.0/node_modules/pkg-native-wasm/lib/main.js',
        );
        expect(esm.result.metaHybridNative).toBe(
          'file:///.rifty/twins/@scope+pkg-hybrid-wasm@3.4.0/node_modules/@scope/pkg-hybrid-wasm/dist/native.js',
        );

        // ensureTwin memoized per (twinPackageName, version) across CJS + ESM calls
        expect(ensureCalls).toEqual(['pkg-native-wasm@1.5.0', '@scope/pkg-hybrid-wasm@3.4.0']);
        // Every redirected event carries exact real-path source and twin target
        expect(events.length).toBeGreaterThanOrEqual(4);
        for (const ev of events) {
          if (layout === 'pnpm') expect(ev.from).toContain('/.pnpm/');
          expect(ev.to.startsWith('/.rifty/twins/')).toBe(true);
        }
      });

      it('matches owning package on real path through symlinks outside node_modules and .bin', () => {
        const { vfs, twinRootFor } = createTrees(layout);
        vfs.symlinkSync('/project/node_modules/pkg-native/lib/main.js', '/project/alias-entry.js');
        const events: TwinRedirectEvent[] = [];
        const loader = createModuleLoader(vfs, {
          cwd: '/project',
          twinSubstitution: {
            catalogue: CATALOGUE,
            ensureTwin: twinRootFor,
            onRedirect: (ev) => events.push(ev),
          },
        });

        const viaAlias = loader.require('/project/alias-entry.js', '/project') as { kind: string };
        expect(viaAlias.kind).toBe('twin');

        const viaBin = loader.require('/project/node_modules/.bin/pkg-native', '/project') as {
          cli: string;
        };
        expect(viaBin.cli).toBe('twin-cli-1.5.0');
        expect(events.map((e) => e.packageName)).toEqual(['pkg-native', 'pkg-native']);
      });

      it('loads pure-JS files from the original tree untouched with exact redirect count', async () => {
        const { vfs, twinRootFor } = createTrees(layout);
        const events: TwinRedirectEvent[] = [];
        const loader = createModuleLoader(vfs, {
          cwd: '/project',
          twinSubstitution: {
            catalogue: CATALOGUE,
            ensureTwin: twinRootFor,
            onRedirect: (ev) => events.push(ev),
          },
        });

        // Only pure-JS file → 0 redirects
        const pure = loader.require('pkg-native/lib/pure.js', '/project') as { pure: string };
        expect(pure.pure).toBe('from-original-tree');
        expect(events).toHaveLength(0);

        // Hybrid ESM entry loads dist/es/entry.js from original tree + redirects ../native.js ONCE
        const mod = (await loader.import('@scope/pkg-hybrid', '/project')) as {
          run: () => string;
          pureTag: string;
        };
        expect(mod.run()).toBe('esm-hybrid:wasm-ok');
        expect(mod.pureTag).toBe('orig-esm-pure');
        expect(events).toHaveLength(1);
        expect(events[0]?.packageName).toBe('@scope/pkg-hybrid');
      });
    });
  }

  it('refuses out-of-range versions loudly without falling through to native bytes', () => {
    for (const badVersion of ['1.1.9', '2.0.0', '2.0.0-alpha.1']) {
      const { vfs, twinRootFor } = createTrees('npm', badVersion);
      const loader = createModuleLoader(vfs, {
        cwd: '/project',
        twinSubstitution: { catalogue: CATALOGUE, ensureTwin: twinRootFor },
      });
      let caught: unknown;
      try {
        loader.require('pkg-native', '/project');
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(NotImplementedError);
      expect((caught as NotImplementedError).feature).toBe(
        `twin-catalogue.pkg-native@${badVersion}.range`,
      );
    }
  });

  it('refuses absent twin loudly with missing-twin', () => {
    const { vfs } = createTrees('npm', '1.5.0');
    const loader = createModuleLoader(vfs, {
      cwd: '/project',
      twinSubstitution: { catalogue: CATALOGUE, ensureTwin: () => null },
    });
    let caught: unknown;
    try {
      loader.require('pkg-native', '/project');
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(NotImplementedError);
    expect((caught as NotImplementedError).feature).toBe(
      'twin-catalogue.pkg-native@1.5.0.missing-twin',
    );
  });

  it('refuses twin lacking target file loudly with entry-drift', () => {
    const { vfs, twinRootFor } = createTrees('npm', '1.5.0');
    vfs.rmSync('/.rifty/twins/pkg-native-wasm@1.5.0/node_modules/pkg-native-wasm/lib/main.js', {
      force: true,
    });
    const loader = createModuleLoader(vfs, {
      cwd: '/project',
      twinSubstitution: { catalogue: CATALOGUE, ensureTwin: twinRootFor },
    });
    let caught: unknown;
    try {
      loader.require('pkg-native', '/project');
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(NotImplementedError);
    expect((caught as NotImplementedError).feature).toBe(
      'twin-catalogue.pkg-native@1.5.0.entry-drift',
    );
  });

  it('leaves uncatalogued native packages failing identically to main', () => {
    const { vfs, twinRootFor } = createTrees('npm', '1.5.0');
    writePkg(
      vfs,
      '/project/node_modules/uncatalogued-addon',
      { name: 'uncatalogued-addon', version: '1.0.0', main: 'index.js' },
      {
        'index.js': "module.exports = require('./binding.node');\n",
        'binding.node': 'ELF-NATIVE',
      },
    );
    const baseLoader = createModuleLoader(vfs, { cwd: '/project' });
    const hookLoader = createModuleLoader(vfs, {
      cwd: '/project',
      twinSubstitution: { catalogue: CATALOGUE, ensureTwin: twinRootFor },
    });

    let baseErr: unknown;
    let hookErr: unknown;
    try {
      baseLoader.require('uncatalogued-addon', '/project');
    } catch (err) {
      baseErr = err;
    }
    try {
      hookLoader.require('uncatalogued-addon', '/project');
    } catch (err) {
      hookErr = err;
    }
    expect(baseErr).toBeInstanceOf(NotImplementedError);
    expect(hookErr).toBeInstanceOf(NotImplementedError);
    expect((hookErr as NotImplementedError).feature).toBe((baseErr as NotImplementedError).feature);
    expect((hookErr as Error).message).toBe((baseErr as Error).message);
  });

  it('clears memoized twin roots on loader.invalidate()', () => {
    const { vfs, twinRootFor } = createTrees('npm', '1.5.0');
    let calls = 0;
    const loader = createModuleLoader(vfs, {
      cwd: '/project',
      twinSubstitution: {
        catalogue: CATALOGUE,
        ensureTwin(pkg, ver) {
          calls += 1;
          return twinRootFor(pkg, ver);
        },
      },
    });
    loader.require('pkg-native', '/project');
    expect(calls).toBe(1);
    loader.invalidate();
    loader.require('pkg-native', '/project');
    expect(calls).toBe(2);
  });
});
