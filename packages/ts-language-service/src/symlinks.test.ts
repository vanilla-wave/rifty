/**
 * Symbolic links (ADR-0596) under the TS host: a pnpm `node_modules` layout resolves through real
 * paths, as tsc does. Expectations probed with real tsc 5.9.3 on Linux (same layouts on disk):
 *  - pnpm layout, `--listFiles`: `.pnpm/bar@1.0.0/node_modules/bar/index.d.ts` and
 *    `.pnpm/baz@1.0.0/node_modules/baz/index.d.ts` (real paths), only TS2322; with
 *    `--preserveSymlinks` (no realpath) bar's sibling `baz` is TS2307.
 *  - `include: ["src/**\/*"]` with `src/linked -> ../shared`, `src/loop -> ..`,
 *    `src/broken -> ../nowhere`: `src/a.ts`, `src/linked/s.ts` — no loop, broken link skipped.
 */
import { MemoryFsSync, createMemoryFs, linkView } from '@riftydev/vfs/internal';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { createVfsLanguageServiceHost } from './host.ts';
import { loadLibDts } from './lib-dts.ts';
import { createDocumentOverlay } from './overlay.ts';
import { createTsLanguageService } from './service.ts';
import { writeRealWorkspaceTypeScript } from './test-workspace-typescript.ts';
import { loadTsConfig } from './tsconfig.ts';

const enc = new TextEncoder();
const PNPM = '/proj/node_modules/.pnpm';

function writeFile(fs: MemoryFsSync, path: string, text: string): void {
  fs.mkdirSync(path.slice(0, path.lastIndexOf('/')) || '/', { recursive: true });
  fs.writeFileSync(path, enc.encode(text));
}

/** A raw store (links answer ELINK until a view follows them). */
function pnpmProject(): MemoryFsSync {
  const { fsSync } = createMemoryFs();
  const pkg = (name: string, dts: string): void => {
    const dir = `${PNPM}/${name}@1.0.0/node_modules/${name}`;
    writeFile(fsSync, `${dir}/package.json`, JSON.stringify({ name, types: 'index.d.ts' }));
    writeFile(fsSync, `${dir}/index.d.ts`, dts);
  };
  pkg('baz', 'export type Baz = number;\n');
  pkg('bar', "import type { Baz } from 'baz';\nexport declare function make(): Baz;\n");
  fsSync.symlinkSync('../../baz@1.0.0/node_modules/baz', `${PNPM}/bar@1.0.0/node_modules/baz`);
  fsSync.symlinkSync('.pnpm/bar@1.0.0/node_modules/bar', '/proj/node_modules/bar');
  writeFile(
    fsSync,
    '/proj/b.ts',
    "import { make } from 'bar';\nconst n: string = make();\nexport { n };\n",
  );
  return fsSync;
}

const options: ts.CompilerOptions = {
  ...ts.getDefaultCompilerOptions(),
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  noEmit: true,
};

describe('TS host over symbolic links', () => {
  it('resolves a pnpm package by its real path, its sibling dependency found (tsc parity)', async () => {
    const fsSync = pnpmProject();
    const host = createVfsLanguageServiceHost({
      fsSync: linkView(fsSync),
      projectRoot: '/proj',
      compilerOptions: options,
      fileNames: ['/proj/b.ts'],
      libMap: await loadLibDts(),
      overlay: createDocumentOverlay(),
    });
    const service = ts.createLanguageService(host, ts.createDocumentRegistry());
    expect(service.getSemanticDiagnostics('/proj/b.ts').map((d) => d.code)).toEqual([2322]);
    const files = (service.getProgram()?.getSourceFiles() ?? [])
      .map((f) => f.fileName)
      .filter((f) => f.startsWith('/proj/'));
    expect(files.sort()).toEqual([
      '/proj/b.ts',
      `${PNPM}/bar@1.0.0/node_modules/bar/index.d.ts`,
      `${PNPM}/baz@1.0.0/node_modules/baz/index.d.ts`,
    ]);
    expect(host.realpath?.('/proj/node_modules/bar/index.d.ts')).toBe(
      `${PNPM}/bar@1.0.0/node_modules/bar/index.d.ts`,
    );
    expect(host.realpath?.('/proj/missing.ts')).toBe('/proj/missing.ts');
  });

  it('the engine follows links in the store it is given (workspace typescript linked too)', async () => {
    const fsSync = pnpmProject();
    writeRealWorkspaceTypeScript(fsSync, `${PNPM}/typescript@5.9.3`);
    fsSync.symlinkSync(
      '.pnpm/typescript@5.9.3/node_modules/typescript',
      '/proj/node_modules/typescript',
    );
    writeFile(
      fsSync,
      '/proj/tsconfig.json',
      JSON.stringify({
        compilerOptions: { module: 'esnext', moduleResolution: 'bundler', noEmit: true },
        files: ['b.ts'],
      }),
    );
    expect(fsSync).toBeInstanceOf(MemoryFsSync);
    const svc = await createTsLanguageService({ fsSync, projectRoot: '/proj' });
    expect(svc.getSemanticDiagnostics('/proj/b.ts').map((d) => d.code)).toEqual([2322]);
  });

  it('fileExists/directoryExists follow links; getDirectories lists a dir link, not a broken one', () => {
    const fsSync = pnpmProject();
    fsSync.symlinkSync('nowhere', '/proj/node_modules/broken');
    fsSync.symlinkSync('../b.ts', '/proj/node_modules/file-link');
    const view = createVfsLanguageServiceHost({
      fsSync: linkView(fsSync),
      projectRoot: '/proj',
      compilerOptions: options,
      fileNames: [],
      libMap: new Map(),
      overlay: createDocumentOverlay(),
    });
    expect(view.fileExists('/proj/node_modules/file-link')).toBe(true);
    expect(view.directoryExists?.('/proj/node_modules/bar')).toBe(true);
    expect(view.fileExists('/proj/node_modules/bar/index.d.ts')).toBe(true);
    expect(view.directoryExists?.('/proj/node_modules/broken')).toBe(false);
    expect(view.getDirectories?.('/proj/node_modules').sort()).toEqual([
      '/proj/node_modules/.pnpm',
      '/proj/node_modules/bar',
    ]);
  });

  it('tsconfig include walks a dir link once, skips a loop and a broken link (tsc parity)', () => {
    const { fsSync } = createMemoryFs();
    writeFile(fsSync, '/p/src/a.ts', 'export const a = 1;\n');
    writeFile(fsSync, '/p/shared/s.ts', 'export const s = 2;\n');
    fsSync.symlinkSync('..', '/p/src/loop');
    fsSync.symlinkSync('../shared', '/p/src/linked');
    fsSync.symlinkSync('../nowhere', '/p/src/broken');
    writeFile(
      fsSync,
      '/p/tsconfig.json',
      JSON.stringify({ compilerOptions: { noEmit: true }, include: ['src/**/*'] }),
    );
    expect(loadTsConfig(linkView(fsSync), '/p').fileNames).toEqual([
      '/p/src/a.ts',
      '/p/src/linked/s.ts',
    ]);
  });
});
