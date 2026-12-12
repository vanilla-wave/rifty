import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { NotImplementedError } from '../../packages/io/src/index.ts';
import {
  type TwinRedirectEvent,
  createModuleLoader,
} from '../../packages/runtime-js/src/module-loader/index.ts';
import {
  MemoryFsSync,
  resetSyncMirror,
  setSyncMirror,
} from '../../packages/vfs/src/internal/index.ts';
import { TWIN_CATALOGUE } from '../../tools/shadow-registry/src/twins/index.ts';
import { twinHost } from './fixtures/twin-host.ts';
import oracleFixture from './fixtures/twin-substitution-node-oracle.json';

const encoder = new TextEncoder();

const TARBALLS = {
  'esbuild@0.28.0': fileURLToPath(
    new URL('./fixtures/registry/rollup-companions/packages/esbuild-0.28.0.tgz', import.meta.url),
  ),
  'esbuild-wasm@0.28.0': fileURLToPath(
    new URL(
      './fixtures/registry/rollup-companions/packages/esbuild-wasm-0.28.0.tgz',
      import.meta.url,
    ),
  ),
  'esbuild@0.28.2': fileURLToPath(
    new URL('./fixtures/registry/twin-wrappers/esbuild-0.28.2.tgz', import.meta.url),
  ),
  'esbuild-wasm@0.28.2': fileURLToPath(
    new URL('./fixtures/registry/esbuild-upstream/esbuild-wasm-0.28.2.tgz', import.meta.url),
  ),
  'rollup@4.64.5': fileURLToPath(
    new URL('./fixtures/registry/rollup-companions/packages/rollup-4.64.5.tgz', import.meta.url),
  ),
  '@rollup/wasm-node@4.64.5': fileURLToPath(
    new URL(
      './fixtures/registry/rollup-companions/packages/rollup-wasm-node-4.64.5.tgz',
      import.meta.url,
    ),
  ),
  'rollup@4.42.0': fileURLToPath(
    new URL('./fixtures/registry/rollup-companions/packages/rollup-4.42.0.tgz', import.meta.url),
  ),
  '@rollup/wasm-node@4.42.0': fileURLToPath(
    new URL(
      './fixtures/registry/rollup-companions/packages/rollup-wasm-node-4.42.0.tgz',
      import.meta.url,
    ),
  ),
  'lightningcss@1.33.0': fileURLToPath(
    new URL('./fixtures/registry/twin-wrappers/lightningcss-1.33.0.tgz', import.meta.url),
  ),
  'lightningcss-wasm@1.33.0': fileURLToPath(
    new URL(
      '../../tools/shadow-registry/src/fixtures/lightningcss-wasm-1.33.0.tgz',
      import.meta.url,
    ),
  ),
  'lightningcss@1.32.0': fileURLToPath(
    new URL('./fixtures/registry/twin-wrappers/lightningcss-1.32.0.tgz', import.meta.url),
  ),
  'lightningcss-wasm@1.32.0': fileURLToPath(
    new URL(
      '../../tools/shadow-registry/src/fixtures/lightningcss-wasm-1.32.0.tgz',
      import.meta.url,
    ),
  ),
} as const;

type TarballKey = keyof typeof TARBALLS;

const unpackedCache = new Map<TarballKey, ReadonlyMap<string, Uint8Array>>();

function readTarballEntries(key: TarballKey): ReadonlyMap<string, Uint8Array> {
  const hit = unpackedCache.get(key);
  if (hit !== undefined) return hit;
  const scratch = mkdtempSync(join(tmpdir(), 'rifty-twin-tgz-'));
  try {
    execFileSync('tar', ['-xzf', TARBALLS[key], '-C', scratch, '--strip-components=1']);
    const files = new Map<string, Uint8Array>();
    const walk = (dir: string, rel: string) => {
      for (const name of readdirSync(dir)) {
        const full = join(dir, name);
        const nextRel = rel === '' ? name : `${rel}/${name}`;
        if (statSync(full).isDirectory()) walk(full, nextRel);
        else files.set(nextRel, new Uint8Array(readFileSync(full)));
      }
    };
    walk(scratch, '');
    unpackedCache.set(key, files);
    return files;
  } finally {
    const resolvedTmp = realpathSync(tmpdir());
    const resolvedScratch = realpathSync(scratch);
    if (
      resolvedScratch.startsWith(`${resolvedTmp}${sep}rifty-twin-tgz-`) &&
      !resolvedScratch.includes('..')
    ) {
      rmSync(resolvedScratch, { recursive: true, force: true });
    }
  }
}

function mountTarball(vfs: MemoryFsSync, key: TarballKey, destDir: string): void {
  const entries = readTarballEntries(key);
  for (const [rel, bytes] of entries) {
    const target = `${destDir}/${rel}`;
    const slash = target.lastIndexOf('/');
    if (slash > 0) vfs.mkdirSync(target.slice(0, slash), { recursive: true });
    vfs.writeFileSync(target, bytes);
  }
}

function writeText(vfs: MemoryFsSync, path: string, content: string): void {
  const slash = path.lastIndexOf('/');
  if (slash > 0) vfs.mkdirSync(path.slice(0, slash), { recursive: true });
  vfs.writeFileSync(path, encoder.encode(content));
}

function sha256(data: string | Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}

function installPackageLayout(
  vfs: MemoryFsSync,
  layout: 'npm' | 'pnpm',
  pkgName: string,
  version: string,
  tarballKey: TarballKey,
): void {
  if (layout === 'npm') {
    mountTarball(vfs, tarballKey, `/project/node_modules/${pkgName}`);
    return;
  }
  const storeSlug = `${pkgName.replace('/', '+')}@${version}`;
  const storeDir = `/project/node_modules/.pnpm/${storeSlug}/node_modules/${pkgName}`;
  mountTarball(vfs, tarballKey, storeDir);
  if (pkgName.includes('/')) {
    const scope = pkgName.slice(0, pkgName.indexOf('/'));
    vfs.mkdirSync(`/project/node_modules/${scope}`, { recursive: true });
    vfs.symlinkSync(
      `../.pnpm/${storeSlug}/node_modules/${pkgName}`,
      `/project/node_modules/${pkgName}`,
    );
  } else {
    vfs.symlinkSync(
      `.pnpm/${storeSlug}/node_modules/${pkgName}`,
      `/project/node_modules/${pkgName}`,
    );
  }
}

function createTwinEnsurer(vfs: MemoryFsSync, entries: readonly [string, string, TarballKey][]) {
  const map = new Map<string, string>();
  for (const [pkg, ver, key] of entries) {
    const root = `/.rifty/twins/${pkg.replace('/', '+')}@${ver}/node_modules/${pkg}`;
    mountTarball(vfs, key, root);
    map.set(`${pkg}@${ver}`, root);
  }
  return (pkg: string, ver: string): string | null => map.get(`${pkg}@${ver}`) ?? null;
}

afterEach(() => resetSyncMirror());

describe('load-time twin catalogue parity on real original tarballs', () => {
  for (const layout of ['npm', 'pnpm'] as const) {
    describe(`rollup@4.64.5 (${layout})`, () => {
      it('matches live Node 24.16.0 native rollup in CJS and ESM with exact redirect count', async () => {
        const oracle = oracleFixture.entries['rollup@4.64.5'];
        const vfs = new MemoryFsSync();
        writeText(vfs, '/project/package.json', JSON.stringify({ name: 'app', private: true }));
        installPackageLayout(vfs, layout, 'rollup', '4.64.5', 'rollup@4.64.5');
        const ensureTwin = createTwinEnsurer(vfs, [
          ['@rollup/wasm-node', '4.64.5', '@rollup/wasm-node@4.64.5'],
        ]);
        setSyncMirror(vfs);

        const events: TwinRedirectEvent[] = [];
        const loader = createModuleLoader(vfs, {
          cwd: '/project',
          twinSubstitution: {
            catalogue: TWIN_CATALOGUE,
            ensureTwin,
            onRedirect: (ev) => events.push(ev),
          },
        });

        writeText(
          vfs,
          '/project/cjs.cjs',
          `
          const fs = require('node:fs');
          const path = require('node:path');
          const { createRequire } = require('node:module');
          const { rollup, watch } = require('rollup');
          const { parseAst } = require('rollup/parseAst');
          module.exports = (async () => {
            const ast = parseAst('export const x = 1 + 2;');
            const bundle = await rollup({
              input: 'entry',
              plugins: [{ name: 'v', resolveId(id) { return id === 'entry' ? id : null; }, load(id) { return id === 'entry' ? 'export const x = 1 + 2;' : null; } }],
            });
            const { output } = await bundle.generate({ format: 'es' });
            await bundle.close();
            let badErr = null;
            try { parseAst('const = ;'); } catch (e) {
              badErr = { name: e.name, code: e.code, messagePrefix: String(e.message).slice(0, 40) };
            }
            const resolvedPkg = require.resolve('rollup');
            const resolvedNative = require.resolve('rollup/dist/native.js');
            const cr = createRequire('/project/package.json');
            const src = fs.readFileSync(resolvedNative, 'utf8');
            const m = { exports: {} };
            const req2 = createRequire(resolvedNative);
            new Function('exports', 'require', 'module', '__filename', '__dirname', src)(
              m.exports, req2, m, resolvedNative, path.dirname(resolvedNative),
            );
            return {
              astJson: JSON.stringify(ast),
              code: output[0].code,
              watchType: typeof watch,
              badErr,
              resolvedPkg,
              resolvedNative,
              crMatches: cr.resolve('rollup/dist/native.js') === resolvedNative,
              readFileEvalHash: m.exports.xxhashBase64Url(Buffer.from('hello')),
            };
          })();
          `,
        );

        const cjs = (await (loader.require('/project/cjs.cjs', '/project') as Promise<
          Record<string, unknown>
        >)) as Record<string, unknown>;
        expect(sha256(cjs.astJson as string)).toBe(oracle.cjs.parseAstSha);
        expect(sha256(cjs.code as string)).toBe(oracle.cjs.rollupSha);
        expect(cjs.watchType).toBe(oracle.cjs.watchType);
        expect(cjs.badErr).toEqual(oracle.cjs.badErr);
        expect(cjs.readFileEvalHash).toBe(oracle.cjs.readFileEvalHash);
        // rollup's own entry stays in original tree; only dist/native.js redirects
        expect(String(cjs.resolvedPkg)).toContain('/project/node_modules/');
        expect(cjs.resolvedNative).toBe(
          '/.rifty/twins/@rollup+wasm-node@4.64.5/node_modules/@rollup/wasm-node/dist/native.js',
        );
        expect(cjs.crMatches).toBe(true);
        // Every redirected file was dist/native.js; pure-JS rollup modules stayed in /project/node_modules
        expect(events).toHaveLength(6);
        expect(
          events.every((e) => e.packageName === 'rollup' && e.from.endsWith('/dist/native.js')),
        ).toBe(true);

        // ESM check on a fresh loader to assert exact redirect count for ESM relative ../native.js
        const esmEvents: TwinRedirectEvent[] = [];
        const esmLoader = createModuleLoader(vfs, {
          cwd: '/project',
          twinSubstitution: {
            catalogue: TWIN_CATALOGUE,
            ensureTwin,
            onRedirect: (ev) => esmEvents.push(ev),
          },
        });
        writeText(
          vfs,
          '/project/esm.mjs',
          `
          import { rollup, watch } from 'rollup';
          import { parseAst } from 'rollup/parseAst';
          const ast = parseAst('export const x = 1 + 2;');
          const bundle = await rollup({
            input: 'entry',
            plugins: [{ name: 'v', resolveId(id) { return id === 'entry' ? id : null; }, load(id) { return id === 'entry' ? 'export const x = 1 + 2;' : null; } }],
          });
          const { output } = await bundle.generate({ format: 'es' });
          await bundle.close();
          let badErr = null;
          try { parseAst('const = ;'); } catch (e) {
            badErr = { name: e.name, code: e.code, messagePrefix: String(e.message).slice(0, 40) };
          }
          export const result = {
            astJson: JSON.stringify(ast),
            code: output[0].code,
            watchType: typeof watch,
            badErr,
            metaNative: import.meta.resolve('rollup/dist/native.js'),
          };
          `,
        );
        const esm = (await esmLoader.import('/project/esm.mjs', '/project')) as {
          result: Record<string, unknown>;
        };
        expect(sha256(esm.result.astJson as string)).toBe(oracle.esm.parseAstSha);
        expect(sha256(esm.result.code as string)).toBe(oracle.esm.rollupSha);
        expect(esm.result.watchType).toBe(oracle.esm.watchType);
        expect(esm.result.badErr).toEqual(oracle.esm.badErr);
        expect(esm.result.metaNative).toBe(
          'file:///.rifty/twins/@rollup+wasm-node@4.64.5/node_modules/@rollup/wasm-node/dist/native.js',
        );
        expect(esmEvents).toHaveLength(5);
        expect(esmEvents.every((e) => e.from.endsWith('/dist/native.js'))).toBe(true);
      });
    });

    describe(`lightningcss@1.33.0 (${layout})`, () => {
      it('matches live Node 24.16.0 native lightningcss in CJS and ESM', async () => {
        const oracle = oracleFixture.entries['lightningcss@1.33.0'];
        const vfs = new MemoryFsSync();
        writeText(vfs, '/project/package.json', JSON.stringify({ name: 'app', private: true }));
        writeText(vfs, '/project/a.css', '@import "./b.css"; .a { color: #ff0000; }\n');
        writeText(vfs, '/project/b.css', '.b { display: flex; }\n');
        installPackageLayout(vfs, layout, 'lightningcss', '1.33.0', 'lightningcss@1.33.0');
        const ensureTwin = createTwinEnsurer(vfs, [
          ['lightningcss-wasm', '1.33.0', 'lightningcss-wasm@1.33.0'],
        ]);
        setSyncMirror(vfs);

        const events: TwinRedirectEvent[] = [];
        const loader = createModuleLoader(vfs, {
          cwd: '/project',
          twinSubstitution: {
            catalogue: TWIN_CATALOGUE,
            ensureTwin,
            onRedirect: (ev) => events.push(ev),
          },
        });

        writeText(
          vfs,
          '/project/cjs.cjs',
          `
          const fs = require('node:fs');
          const path = require('node:path');
          const { createRequire } = require('node:module');
          const lc = require('lightningcss');
          const tr = lc.transform({ filename: 'test.css', code: Buffer.from('.a { color: #ff0000; background: rgba(0, 0, 0, 0.5); }'), minify: true });
          const bnd = lc.bundle({ filename: '/project/a.css', minify: true });
          const targets = lc.browserslistToTargets(['chrome 100', 'safari 15']);
          let badErr = null;
          try { lc.transform({ filename: 'bad.css', code: Buffer.from('@import ;'), errorRecovery: false }); } catch (e) {
            badErr = { name: e.name, hasLoc: typeof e.loc === 'object' && e.loc !== null, line: e.loc?.line, message: e.message };
          }
          const resolved = require.resolve('lightningcss');
          const cr = createRequire('/project/a.css');
          const src = fs.readFileSync(resolved, 'utf8');
          const m = { exports: {} };
          const req2 = createRequire(resolved);
          new Function('exports', 'require', 'module', '__filename', '__dirname', src)(
            m.exports, req2, m, resolved, path.dirname(resolved),
          );
          const evalTr = m.exports.transform({ filename: 'e.css', code: Buffer.from('.z { color: #00ff00; }'), minify: true });
          module.exports = {
            exports: Object.keys(lc).sort(),
            transformBytes: new Uint8Array(tr.code),
            bundleBytes: new Uint8Array(bnd.code),
            targetsJson: JSON.stringify(targets),
            badErr,
            resolved,
            crMatches: cr.resolve('lightningcss') === resolved,
            evalBytes: new Uint8Array(evalTr.code),
          };
          `,
        );

        const cjs = loader.require('/project/cjs.cjs', '/project') as Record<string, unknown>;
        expect(sha256(cjs.transformBytes as Uint8Array)).toBe(oracle.cjs.transformSha);
        expect(sha256(cjs.bundleBytes as Uint8Array)).toBe(oracle.cjs.bundleSha);
        expect(sha256(cjs.targetsJson as string)).toBe(oracle.cjs.targetsSha);
        // Upstream WASM adds an initializer absent from both native export sets.
        expect(cjs.exports).toEqual([...oracle.cjs.exports, 'default'].sort());
        expect(cjs.badErr).toEqual(oracle.cjs.badErr);
        expect(sha256(cjs.evalBytes as Uint8Array)).toBe(oracle.cjs.readFileEvalSha);
        expect(cjs.resolved).toBe(
          '/.rifty/twins/lightningcss-wasm@1.33.0/node_modules/lightningcss-wasm/wasm-node.cjs',
        );
        expect(cjs.crMatches).toBe(true);
        expect(events).toHaveLength(3);
        expect(events.every((e) => e.packageName === 'lightningcss')).toBe(true);

        writeText(
          vfs,
          '/project/esm.mjs',
          `
          import * as lc from 'lightningcss';
          const { transform, bundle, browserslistToTargets } = lc;
          const tr = transform({ filename: 'test.css', code: Buffer.from('.a { color: #ff0000; background: rgba(0, 0, 0, 0.5); }'), minify: true });
          const bnd = bundle({ filename: '/project/a.css', minify: true });
          const targets = browserslistToTargets(['chrome 100', 'safari 15']);
          let badErr = null;
          try { transform({ filename: 'bad.css', code: Buffer.from('@import ;'), errorRecovery: false }); } catch (e) {
            badErr = { name: e.name, hasLoc: typeof e.loc === 'object' && e.loc !== null, line: e.loc?.line, message: e.message };
          }
          export const result = {
            exports: Object.keys(lc).sort(),
            transformBytes: new Uint8Array(tr.code),
            bundleBytes: new Uint8Array(bnd.code),
            targetsJson: JSON.stringify(targets),
            badErr,
            metaResolved: import.meta.resolve('lightningcss'),
          };
          `,
        );
        const esm = (await loader.import('/project/esm.mjs', '/project')) as {
          result: Record<string, unknown>;
        };
        expect(sha256(esm.result.transformBytes as Uint8Array)).toBe(oracle.esm.transformSha);
        expect(sha256(esm.result.bundleBytes as Uint8Array)).toBe(oracle.esm.bundleSha);
        expect(sha256(esm.result.targetsJson as string)).toBe(oracle.esm.targetsSha);
        expect(esm.result.exports).toEqual([...oracle.esm.exports, 'default'].sort());
        expect(esm.result.badErr).toEqual(oracle.esm.badErr);
        expect(events).toHaveLength(5);
        expect(esm.result.metaResolved).toBe(
          'file:///.rifty/twins/lightningcss-wasm@1.33.0/node_modules/lightningcss-wasm/wasm-node.mjs',
        );
      });
    });

    describe(`esbuild@0.28.2 (${layout})`, () => {
      it('redirects CJS/ESM/resolve/createRequire/bin/readFile+eval to esbuild-wasm', async () => {
        const vfs = new MemoryFsSync();
        writeText(vfs, '/project/package.json', JSON.stringify({ name: 'app', private: true }));
        installPackageLayout(vfs, layout, 'esbuild', '0.28.2', 'esbuild@0.28.2');
        const binPath =
          layout === 'npm'
            ? '/project/node_modules/.bin/esbuild'
            : '/project/node_modules/.pnpm/esbuild@0.28.2/node_modules/esbuild/bin/esbuild';
        if (layout === 'npm') {
          vfs.mkdirSync('/project/node_modules/.bin', { recursive: true });
          vfs.symlinkSync('../esbuild/bin/esbuild', binPath);
        }
        const ensureTwin = createTwinEnsurer(vfs, [
          ['esbuild-wasm', '0.28.2', 'esbuild-wasm@0.28.2'],
        ]);
        setSyncMirror(vfs);

        const events: TwinRedirectEvent[] = [];
        const loader = createModuleLoader(vfs, {
          cwd: '/project',
          twinSubstitution: {
            catalogue: TWIN_CATALOGUE,
            ensureTwin,
            onRedirect: (ev) => events.push(ev),
          },
        });

        writeText(
          vfs,
          '/project/cjs.cjs',
          `
          const fs = require('node:fs');
          const path = require('node:path');
          const { createRequire } = require('node:module');
          const esbuild = require('esbuild');
          const resolved = require.resolve('esbuild');
          const cr = createRequire('/project/package.json');
          const src = fs.readFileSync(resolved, 'utf8');
          const m = { exports: {} };
          const req2 = createRequire(resolved);
          new Function('exports', 'require', 'module', '__filename', '__dirname', src)(
            m.exports, req2, m, resolved, path.dirname(resolved),
          );
          module.exports = {
            version: esbuild.version,
            evalVersion: m.exports.version,
            hasAsyncApi:
              typeof esbuild.transform === 'function' &&
              typeof esbuild.build === 'function' &&
              typeof esbuild.formatMessages === 'function' &&
              typeof esbuild.context === 'function',
            resolved,
            crMatches: cr.resolve('esbuild') === resolved,
            binResolved: require.resolve(${JSON.stringify(binPath)}),
          };
          `,
        );

        const cjs = loader.require('/project/cjs.cjs', '/project') as Record<string, unknown>;
        expect(cjs.version).toBe('0.28.2');
        expect(cjs.evalVersion).toBe('0.28.2');
        expect(cjs.hasAsyncApi).toBe(true);
        expect(cjs.resolved).toBe(
          '/.rifty/twins/esbuild-wasm@0.28.2/node_modules/esbuild-wasm/lib/main.js',
        );
        expect(cjs.crMatches).toBe(true);
        expect(cjs.binResolved).toBe(
          '/.rifty/twins/esbuild-wasm@0.28.2/node_modules/esbuild-wasm/bin/esbuild',
        );
        expect(events.every((e) => e.packageName === 'esbuild')).toBe(true);

        writeText(
          vfs,
          '/project/esm.mjs',
          `
          import * as esbuild from 'esbuild';
          export const result = {
            version: esbuild.version,
            metaResolved: import.meta.resolve('esbuild'),
          };
          `,
        );
        const esm = (await loader.import('/project/esm.mjs', '/project')) as {
          result: Record<string, unknown>;
        };
        expect(esm.result.version).toBe('0.28.2');
        expect(events).toHaveLength(6);
        expect(esm.result.metaResolved).toBe(
          'file:///.rifty/twins/esbuild-wasm@0.28.2/node_modules/esbuild-wasm/lib/main.js',
        );
      });
    });
  }

  it('supports another in-range version (rollup@4.42.0 and lightningcss@1.32.0) automatically', async () => {
    const vfs = new MemoryFsSync();
    writeText(vfs, '/project/package.json', JSON.stringify({ name: 'app', private: true }));
    writeText(vfs, '/project/a.css', '@import "./b.css"; .a { color: #ff0000; }\n');
    writeText(vfs, '/project/b.css', '.b { display: flex; }\n');
    installPackageLayout(vfs, 'npm', 'rollup', '4.42.0', 'rollup@4.42.0');
    installPackageLayout(vfs, 'npm', 'lightningcss', '1.32.0', 'lightningcss@1.32.0');
    const ensureTwin = createTwinEnsurer(vfs, [
      ['@rollup/wasm-node', '4.42.0', '@rollup/wasm-node@4.42.0'],
      ['lightningcss-wasm', '1.32.0', 'lightningcss-wasm@1.32.0'],
    ]);
    setSyncMirror(vfs);

    const loader = createModuleLoader(vfs, {
      cwd: '/project',
      twinSubstitution: { catalogue: TWIN_CATALOGUE, ensureTwin },
    });

    const { parseAst } = (await loader.import('rollup/parseAst', '/project/package.json')) as {
      parseAst: (code: string) => unknown;
    };
    expect(sha256(JSON.stringify(parseAst('export const x = 1 + 2;')))).toBe(
      oracleFixture.entries['rollup@4.42.0'].esm.parseAstSha,
    );

    const lc = loader.require('lightningcss', '/project/package.json') as {
      transform: (opts: { filename: string; code: Uint8Array; minify: boolean }) => {
        code: Uint8Array;
      };
      bundle: (opts: { filename: string; minify: boolean }) => { code: Uint8Array };
    };
    expect(
      sha256(
        lc.transform({
          filename: 'test.css',
          code: Buffer.from('.a { color: #ff0000; background: rgba(0, 0, 0, 0.5); }'),
          minify: true,
        }).code,
      ),
    ).toBe(oracleFixture.entries['lightningcss@1.32.0'].cjs.transformSha);
    expect(
      sha256(
        lc.transform({
          filename: 'a.css',
          code: Buffer.from('.a { color: #ff0000; }'),
          minify: true,
        }).code,
      ),
    ).toBe(oracleFixture.rangeBounds.lightningcss['1.32.0'].transformSha);
    expect(sha256(lc.bundle({ filename: '/project/a.css', minify: true }).code)).toBe(
      oracleFixture.entries['lightningcss@1.32.0'].cjs.bundleSha,
    );
  });

  it('resolves both versions independently and rejects native bytes read directly from disk', () => {
    const vfs = new MemoryFsSync();
    const nested = '/project/node_modules/tool';
    mountTarball(vfs, 'esbuild@0.28.0', '/project/node_modules/esbuild');
    mountTarball(vfs, 'esbuild@0.28.2', `${nested}/node_modules/esbuild`);
    mountTarball(vfs, 'rollup@4.64.5', '/project/node_modules/rollup');
    const ensureTwin = createTwinEnsurer(vfs, [
      ['esbuild-wasm', '0.28.0', 'esbuild-wasm@0.28.0'],
      ['esbuild-wasm', '0.28.2', 'esbuild-wasm@0.28.2'],
    ]);
    setSyncMirror(vfs);
    const events: TwinRedirectEvent[] = [];
    const loader = createModuleLoader(vfs, {
      cwd: '/project',
      twinSubstitution: {
        catalogue: TWIN_CATALOGUE,
        ensureTwin,
        onRedirect: (event) => events.push(event),
      },
    });
    for (const [from, version] of [
      ['/project', '0.28.0'],
      [nested, '0.28.2'],
      ['/project', '0.28.0'],
    ] as const) {
      expect(loader.require('esbuild', from)).toMatchObject({ version });
    }
    writeText(
      vfs,
      '/project/raw.cjs',
      `
      const source = require('node:fs').readFileSync('/project/node_modules/rollup/dist/native.js','utf8');
      new Function('require','module','__dirname',source)(require,{},'/project/node_modules/rollup/dist');
    `,
    );
    expect(() => loader.require('./raw.cjs')).toThrow(/platform "rifty".*not yet supported/);
    expect(events.map((event) => event.version)).toEqual(['0.28.0', '0.28.2', '0.28.0']);
  });

  it('uses declared identity for both npm aliases, package links and nested installs', async () => {
    const vfs = new MemoryFsSync();
    const wasm = '/project/node_modules/esbuild';
    mountTarball(vfs, 'esbuild-wasm@0.28.2', wasm);
    mountTarball(vfs, 'esbuild@0.28.2', '/project/node_modules/fast');
    mountTarball(vfs, 'esbuild@0.28.2', '/linked/compiler');
    vfs.symlinkSync('/linked/compiler', '/project/node_modules/linked');
    mountTarball(vfs, 'esbuild@0.28.2', '/project/node_modules/esbuild/node_modules/other');
    setSyncMirror(vfs);
    const events: TwinRedirectEvent[] = [];
    const loader = createModuleLoader(vfs, {
      cwd: '/project',
      twinSubstitution: {
        catalogue: TWIN_CATALOGUE,
        ensureTwin: (name, version) =>
          name === 'esbuild-wasm' && version === '0.28.2' ? wasm : null,
        onRedirect: (event) => events.push(event),
      },
    });
    const original = loader.require('esbuild');
    expect(events).toHaveLength(0);
    expect(loader.require('fast')).toBe(original);
    expect(loader.require('other', wasm)).toBe(original);
    const linked = await loader.import('linked');
    expect(linked.default).toBe(original);
    expect(events.map((e) => e.from)).toEqual([
      '/project/node_modules/fast/lib/main.js',
      '/project/node_modules/esbuild/node_modules/other/lib/main.js',
      '/linked/compiler/lib/main.js',
    ]);
    expect(sha256(vfs.readFileBytesSync('/project/node_modules/fast/lib/main.js'))).toEqual(
      sha256(readTarballEntries('esbuild@0.28.2').get('lib/main.js')!),
    );
  });

  it('does not redirect an already installed wasm alias when no twin is supplied', () => {
    const vfs = new MemoryFsSync();
    mountTarball(vfs, 'esbuild-wasm@0.28.2', '/project/node_modules/esbuild');
    const loader = createModuleLoader(vfs, {
      cwd: '/project',
      twinSubstitution: { catalogue: TWIN_CATALOGUE, ensureTwin: () => null },
    });
    expect(loader.resolver.resolve('esbuild', { fromFile: '/project', esm: false }).id).toBe(
      '/project/node_modules/esbuild/lib/main.js',
    );
  });

  it.each(['0.028.0', '0.28.0+...', '0.28.9007199254740992'])(
    'rejects invalid npm version %s before twin lookup',
    (version) => {
      const vfs = new MemoryFsSync();
      mountTarball(vfs, 'esbuild@0.28.2', '/project/node_modules/esbuild');
      writeText(
        vfs,
        '/project/node_modules/esbuild/package.json',
        JSON.stringify({ name: 'esbuild', main: 'lib/main.js', version }),
      );
      const loader = createModuleLoader(vfs, {
        cwd: '/project',
        twinSubstitution: { catalogue: TWIN_CATALOGUE, ensureTwin: () => null },
      });
      expect(() => loader.require('esbuild')).toThrowError(
        expect.objectContaining({ feature: `twin-catalogue.esbuild@${version}.range` }),
      );
    },
  );

  it('finds the named owner above a type-only scope without crossing package boundaries', () => {
    const vfs = new MemoryFsSync();
    const pkg = '/project/node_modules/compiler';
    mountTarball(vfs, 'esbuild@0.28.2', pkg);
    mountTarball(vfs, 'esbuild-wasm@0.28.2', '/twin');
    writeText(vfs, `${pkg}/lib/package.json`, '{"type":"commonjs"}');
    const loader = createModuleLoader(vfs, {
      cwd: '/project',
      twinSubstitution: { catalogue: TWIN_CATALOGUE, ensureTwin: () => '/twin' },
    });
    const resolve = () =>
      loader.resolver.resolve('compiler', { fromFile: '/project', esm: false }).id;
    expect(resolve()).toBe('/twin/lib/main.js');
    for (const boundary of ['{"name":"independent","type":"commonjs"}', '{invalid']) {
      writeText(vfs, `${pkg}/lib/package.json`, boundary);
      loader.invalidate();
      expect(resolve()).toBe(`${pkg}/lib/main.js`);
    }
  });

  for (const fault of ['wrong version', 'entry loss']) {
    it(`uses the current provider once on cached ${fault}`, () => {
      const vfs = new MemoryFsSync();
      mountTarball(vfs, 'esbuild@0.28.2', '/project/node_modules/esbuild');
      mountTarball(vfs, 'esbuild-wasm@0.28.2', '/a');
      mountTarball(vfs, 'esbuild-wasm@0.28.2', '/b');
      const events: string[] = [];
      let calls = 0;
      const loader = createModuleLoader(vfs, {
        cwd: '/project',
        twinSubstitution: {
          catalogue: TWIN_CATALOGUE,
          ensureTwin: () => (++calls === 1 ? '/a' : '/b'),
          onRedirect: ({ to }) => events.push(to),
        },
      });
      const resolve = () =>
        loader.resolver.resolve('esbuild', { fromFile: '/project', esm: false }).id;
      expect(resolve()).toBe('/a/lib/main.js');
      if (fault === 'entry loss') vfs.rmSync('/a/lib/main.js', {});
      else
        vfs.writeFileSync(
          '/a/package.json',
          readTarballEntries('esbuild-wasm@0.28.0').get('package.json')!,
        );
      expect(resolve()).toBe('/b/lib/main.js');
      expect(events).toEqual(['/a/lib/main.js', '/b/lib/main.js']);
      expect(calls).toBe(2);
      vfs.rmSync('/b/lib/main.js', {});
      expect(resolve).toThrowError(
        expect.objectContaining({ feature: 'twin-catalogue.esbuild@0.28.2.entry-drift' }),
      );
      expect(calls).toBe(3);
      expect(events).toHaveLength(2);
    });
  }

  it('checks twin identity, retries failed roots and detects replacement on a cache hit', () => {
    const vfs = new MemoryFsSync();
    const native = '/project/node_modules/esbuild';
    mountTarball(vfs, 'esbuild@0.28.2', native);
    mountTarball(vfs, 'esbuild-wasm@0.28.0', '/older');
    mountTarball(vfs, 'esbuild-wasm@0.28.2', '/good');
    let root = native;
    const loader = createModuleLoader(vfs, {
      cwd: '/project',
      twinSubstitution: { catalogue: TWIN_CATALOGUE, ensureTwin: () => root },
    });
    const resolve = () =>
      loader.resolver.resolve('esbuild', { fromFile: '/project', esm: false }).id;
    const missing = expect.objectContaining({
      feature: 'twin-catalogue.esbuild@0.28.2.missing-twin',
    });
    expect(resolve).toThrowError(missing);
    root = '/older';
    expect(resolve).toThrowError(missing);
    vfs.symlinkSync('/good', '/via-link');
    root = '/via-link';
    expect(resolve()).toBe('/good/lib/main.js');
    vfs.writeFileSync('/good/package.json', vfs.readFileBytesSync('/older/package.json'));
    expect(resolve).toThrowError(missing);
    root = '/fixed';
    vfs.mkdirSync(root, { recursive: true });
    vfs.writeFileSync(
      '/fixed/package.json',
      readTarballEntries('esbuild-wasm@0.28.2').get('package.json')!,
    );
    expect(resolve).toThrowError(
      expect.objectContaining({ feature: 'twin-catalogue.esbuild@0.28.2.entry-drift' }),
    );
    root = '/replacement';
    mountTarball(vfs, 'esbuild-wasm@0.28.2', root);
    expect(resolve()).toBe('/replacement/lib/main.js');
    loader.invalidate('/replacement/lib/main.js');
    root = '/older';
    expect(resolve).toThrowError(missing);
  });

  it('keeps createRequire bound to the calling loader across later loader creation', async () => {
    const vfs = new MemoryFsSync();
    mountTarball(vfs, 'esbuild@0.28.2', '/project/node_modules/esbuild');
    mountTarball(vfs, 'esbuild-wasm@0.28.2', '/twin');
    const plain = createModuleLoader(vfs, { cwd: '/project' });
    const hooked = createModuleLoader(vfs, {
      cwd: '/project',
      twinSubstitution: { catalogue: TWIN_CATALOGUE, ensureTwin: () => '/twin' },
    });
    writeText(
      vfs,
      '/project/late.cjs',
      "module.exports = require('module').createRequire(__filename).resolve('esbuild')",
    );
    writeText(
      vfs,
      '/project/late.mjs',
      "import {createRequire} from 'node:module'; export default createRequire(import.meta.url).resolve('esbuild')",
    );
    expect(plain.require('./late.cjs')).toBe('/project/node_modules/esbuild/lib/main.js');
    createModuleLoader(vfs);
    expect(hooked.require('./late.cjs')).toBe('/twin/lib/main.js');
    expect((await hooked.import('./late.mjs')).default).toBe('/twin/lib/main.js');
  });

  it('refuses out-of-range, missing-twin, and entry-drift loudly on real catalogue entries', () => {
    const cases = [
      { pkg: 'esbuild', badVer: '0.20.2', key: 'esbuild@0.28.2' as TarballKey, spec: 'esbuild' },
      {
        pkg: 'rollup',
        badVer: '4.1.0',
        key: 'rollup@4.64.5' as TarballKey,
        spec: 'rollup/dist/native.js',
      },
      {
        pkg: 'lightningcss',
        badVer: '1.22.1',
        key: 'lightningcss@1.33.0' as TarballKey,
        spec: 'lightningcss',
      },
    ];
    for (const tc of cases) {
      const vfs = new MemoryFsSync();
      installPackageLayout(vfs, 'npm', tc.pkg, tc.badVer, tc.key);
      // Rewrite installed package.json version to out-of-range version
      const pkgPath = `/project/node_modules/${tc.pkg}/package.json`;
      const manifest = JSON.parse(new TextDecoder().decode(vfs.readFileBytesSync(pkgPath)));
      manifest.version = tc.badVer;
      writeText(vfs, pkgPath, JSON.stringify(manifest));

      const loader = createModuleLoader(vfs, {
        cwd: '/project',
        twinSubstitution: { catalogue: TWIN_CATALOGUE, ensureTwin: () => null },
      });
      let err: unknown;
      try {
        loader.require(tc.spec, '/project');
      } catch (e) {
        err = e;
      }
      expect(err).toBeInstanceOf(NotImplementedError);
      expect((err as NotImplementedError).feature).toBe(
        `twin-catalogue.${tc.pkg}@${tc.badVer}.range`,
      );
    }

    // Missing twin on in-range lightningcss@1.33.0
    {
      const vfs = new MemoryFsSync();
      installPackageLayout(vfs, 'npm', 'lightningcss', '1.33.0', 'lightningcss@1.33.0');
      const loader = createModuleLoader(vfs, {
        cwd: '/project',
        twinSubstitution: { catalogue: TWIN_CATALOGUE, ensureTwin: () => null },
      });
      let err: unknown;
      try {
        loader.require('lightningcss', '/project');
      } catch (e) {
        err = e;
      }
      expect(err).toBeInstanceOf(NotImplementedError);
      expect((err as NotImplementedError).feature).toBe(
        'twin-catalogue.lightningcss@1.33.0.missing-twin',
      );
    }

    // Entry drift on lightningcss@1.33.0
    {
      const vfs = new MemoryFsSync();
      installPackageLayout(vfs, 'npm', 'lightningcss', '1.33.0', 'lightningcss@1.33.0');
      const twinRoot = '/.rifty/twins/lightningcss-wasm@1.33.0/node_modules/lightningcss-wasm';
      vfs.mkdirSync(twinRoot, { recursive: true });
      writeText(
        vfs,
        `${twinRoot}/package.json`,
        JSON.stringify({ name: 'lightningcss-wasm', version: '1.33.0' }),
      );
      const loader = createModuleLoader(vfs, {
        cwd: '/project',
        twinSubstitution: { catalogue: TWIN_CATALOGUE, ensureTwin: () => twinRoot },
      });
      let err: unknown;
      try {
        loader.require('lightningcss', '/project');
      } catch (e) {
        err = e;
      }
      expect(err).toBeInstanceOf(NotImplementedError);
      expect((err as NotImplementedError).feature).toBe(
        'twin-catalogue.lightningcss@1.33.0.entry-drift',
      );
    }
  });
});
describe('real kernel worker twin entry points', () => {
  let host: Awaited<ReturnType<typeof twinHost>>;
  beforeAll(async () => {
    host = await twinHost();
  }, 30000);
  afterAll(() => host?.close());
  for (const layout of ['npm', 'pnpm'] as const) {
    it(`runs the async esbuild API in CJS and ESM on ${layout}`, async () => {
      const vfs = new MemoryFsSync();
      installPackageLayout(vfs, layout, 'esbuild', '0.28.2', 'esbuild@0.28.2');
      createTwinEnsurer(vfs, [['esbuild-wasm', '0.28.2', 'esbuild-wasm@0.28.2']]);
      writeText(vfs, '/project/entry.ts', 'export const answer: number = 40 + 2;\n');
      const script = readFileSync(new URL('./fixtures/twin-api.cjs', import.meta.url), 'utf8');
      for (const mode of ['cjs', 'esm'] as const) {
        writeText(vfs, '/project/check.cjs', script);
        const source =
          mode === 'cjs'
            ? 'await check();'
            : "import * as esbuild from 'esbuild'; await check(esbuild);";
        writeText(vfs, '/project/check.mjs', `import check from './check.cjs'; ${source}`);
        const result = await host.run(vfs, '/project/check.mjs');
        expect(result.code, result.stderr).toBe(0);
        expect(result.stdout, result.stderr).not.toBe('');
        const oracle = oracleFixture.entries['esbuild@0.28.2'][mode];
        expect(JSON.parse(result.stdout)).toEqual({
          version: oracle.version,
          transformSha: oracle.transformSha,
          buildSha: oracle.buildSha,
          formatMessagesSha: oracle.formatMessagesSha,
          contextRebuildSha: oracle.contextRebuildSha,
          badErr: oracle.badErr,
          readFileEvalSha: oracleFixture.entries['esbuild@0.28.2'].cjs.readFileEvalSha,
          createRequireMatch: true,
          resolved: '/.rifty/twins/esbuild-wasm@0.28.2/node_modules/esbuild-wasm/lib/main.js',
          syncErr: {
            name: 'NotImplementedError',
            feature: 'worker_threads.Worker.transferList.MessagePort',
          },
        });
        expect(result.stderr.split('\n')).toEqual(Array(3).fill('[redirect] esbuild@0.28.2'));
      }
    }, 100000);

    it(`executes an additional in-range bin on ${layout}`, async () => {
      const vfs = new MemoryFsSync();
      installPackageLayout(vfs, layout, 'esbuild', '0.28.0', 'esbuild@0.28.0');
      createTwinEnsurer(vfs, [['esbuild-wasm', '0.28.0', 'esbuild-wasm@0.28.0']]);
      const bin = '/project/node_modules/.bin/esbuild';
      vfs.mkdirSync('/project/node_modules/.bin', { recursive: true });
      if (layout === 'npm') vfs.symlinkSync('../esbuild/bin/esbuild', bin);
      // pnpm's sh launcher invokes Node on this store path.
      const target =
        layout === 'npm'
          ? bin
          : '/project/node_modules/.pnpm/esbuild@0.28.0/node_modules/esbuild/bin/esbuild';
      expect(await host.run(vfs, target, layout === 'npm', ['--version'])).toEqual({
        code: 0,
        stdout: '0.28.0',
        stderr: '[redirect] esbuild@0.28.0',
      });
    }, 50000);
  }
});
