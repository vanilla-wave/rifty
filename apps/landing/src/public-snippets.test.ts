import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { type Plugin, build } from 'vite';
import { afterEach, describe, expect, test } from 'vitest';
import {
  killTypeChecks,
  typeCheckInChild,
} from '../../../tests/integration/typescript-diagnostics.mjs';
import { QUICKSTART_SNIPPET, snippetText } from './public-snippets';

interface BuildArtifact {
  readonly type: 'asset' | 'chunk';
  readonly fileName: string;
  readonly code?: string;
}

interface ViteBuildOutput {
  readonly output: readonly BuildArtifact[];
}

const repoRoot = fileURLToPath(new URL('../../..', import.meta.url));
const playgroundRoot = resolve(repoRoot, 'apps/playground');
const quickStartId = 'virtual:landing-quickstart-snippet.ts';
const quickStartFile = resolve(playgroundRoot, '.landing-snippets/quickstart.ts');
const workerUrlTypesFile = resolve(playgroundRoot, '.landing-snippets/worker-url.d.ts');
const resolvedSnippetIds = new Map([[quickStartId, quickStartFile]]);
const snippetSources = new Map([
  [quickStartFile, snippetText(QUICKSTART_SNIPPET)],
  [
    workerUrlTypesFile,
    `declare module '@riftydev/runtime-js/worker?worker&url' {
  const runtimeWorkerUrl: string
  export default runtimeWorkerUrl
}`,
  ],
]);

function snippetPlugin(): Plugin {
  return {
    name: 'landing-public-snippets',
    resolveId(id) {
      return resolvedSnippetIds.get(id) ?? null;
    },
    load(id) {
      return snippetSources.get(id) ?? null;
    },
  };
}

describe('landing public snippets', () => {
  afterEach(killTypeChecks);

  // physical: in-process ≤ 8.2 s on EPYC 7763 (CI 2026-12-05/07, two scans: 38, 14 jobs), the
  // child adds ≈ 10 % (locally 4.5 → 4.8 s): ≈ 9.0 s, margin 2.2×. In a child process
  // (typescript-diagnostics.mjs), so this bound can fire.
  test('type-check against the current public SDK contract', async () => {
    const options: ts.CompilerOptions = {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      allowImportingTsExtensions: true,
      lib: ['lib.es2023.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts', 'lib.webworker.d.ts'],
      strict: true,
      skipLibCheck: true,
      noEmit: true,
      baseUrl: repoRoot,
      paths: {
        '@riftydev/sdk': ['packages/rifty/src/index.ts'],
      },
    };
    const diagnostics = await typeCheckInChild({
      rootNames: [quickStartFile, workerUrlTypesFile],
      options,
      sources: Object.fromEntries(snippetSources),
    });

    expect(
      diagnostics.map(({ file, message }) => (file ? `${file}: ${message}` : message)),
    ).toEqual([]);
  }, 20_000);

  test('compile in a Vite production build and emit the runtime Worker asset', async () => {
    const result = (await build({
      configFile: false,
      root: playgroundRoot,
      logLevel: 'silent',
      plugins: [snippetPlugin()],
      resolve: {
        alias: [
          {
            find: /^@riftydev\/sdk$/,
            replacement: resolve(repoRoot, 'packages/rifty/src/index.ts'),
          },
        ],
      },
      worker: {
        format: 'es',
      },
      build: {
        target: 'es2022',
        write: false,
        rollupOptions: {
          preserveEntrySignatures: 'strict',
          input: {
            quickstart: quickStartId,
          },
        },
      },
    })) as ViteBuildOutput | ViteBuildOutput[];

    const artifacts = (Array.isArray(result) ? result : [result]).flatMap(
      (output) => output.output,
    );
    const worker = artifacts.find((artifact) =>
      /^assets\/worker-entry-[\w-]+\.js$/.test(artifact.fileName),
    );
    const entryCode = artifacts
      .filter((artifact) => artifact.type === 'chunk')
      .map((artifact) => artifact.code ?? '')
      .join('\n');

    expect(worker).toBeDefined();
    expect(entryCode).toContain(worker?.fileName);
    expect(entryCode).not.toContain('@riftydev/runtime-js/worker');
  }, 30_000);
});
