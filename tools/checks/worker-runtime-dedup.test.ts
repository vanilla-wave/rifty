import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { build } from 'esbuild';
import { afterAll, describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs module without type declarations
import {
  assertOneRuntimePerRealm,
  detectChunkModules,
  evaluateRealmGraph,
  formatMarkdownReport,
  inspectIsolateGuest,
  inspectPlayground,
  inspectWorkbenchAssets,
  parseJsEdges,
  referencedSourceIndices,
} from './worker-runtime-dedup.mjs';

describe('worker-runtime-dedup', () => {
  const dir = mkdtempSync(join(tmpdir(), 'rifty-dedup-test-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('extracts static and dynamic ESM import edges via acorn (including new URL and templates)', () => {
    const edges = parseJsEdges(`
      import { a } from './shared.js';
      export { b } from './reexport.js';
      export * from './all.js';
      async function run() {
        await import('./lazy.js');
        await import(\`./tmpl.js\`);
        await import(new URL('./url-bare.js', import.meta.url));
        await import(new URL('./url-href.js', import.meta.url).href);
        await import(new URL('./url-str.js', import.meta.url).toString());
        await import(String(new URL('./url-cast.js', import.meta.url)));
      }
      const url = '/assets/node-entry-bootstrap-abc.js';
    `);
    expect(edges.isModule).toBe(true);
    expect(edges.staticImports).toEqual(['./shared.js', './reexport.js', './all.js']);
    expect(edges.dynamicImports).toEqual([
      './lazy.js',
      './tmpl.js',
      './url-bare.js',
      './url-href.js',
      './url-str.js',
      './url-cast.js',
    ]);
    expect(edges.strings).toContain('/assets/node-entry-bootstrap-abc.js');
  });

  it('detects duplicated runtime modules even when provenance points to another realpath or node_modules copy', () => {
    const bufferCode =
      'throw new TypeError("The \\"value\\" argument must be of type string or an instance of Buffer or ArrayBuffer");';
    const alienSources = new Set([
      'node_modules/.pnpm/@riftydev+io@0.2.0/node_modules/@riftydev/io/dist/index.js',
    ]);
    const copySources = new Set(['tmp/duplicate-copy/buffer.ts']);

    expect(detectChunkModules(bufferCode, alienSources).has('io/Buffer')).toBe(true);
    expect(detectChunkModules(bufferCode, copySources).has('io/Buffer')).toBe(true);
  });

  it('throws a clean missing-build error (never ReferenceError) when dist directories are absent', () => {
    const emptyRoot = mkdtempSync(join(tmpdir(), 'rifty-dedup-empty-'));
    try {
      expect(() => inspectPlayground(emptyRoot)).toThrow(/Missing playground build output/u);
      expect(() => inspectWorkbenchAssets(emptyRoot)).toThrow(/Missing Workbench assets/u);
      expect(() => inspectIsolateGuest(emptyRoot)).toThrow(/Missing isolate guest bundle/u);
    } finally {
      rmSync(emptyRoot, { recursive: true, force: true });
    }
  });

  it('decodes referenced sourcemap source indices from VLQ mappings', () => {
    // Segment 1: genCol=0, srcIdx=0, origLine=0, origCol=0 -> AAAA
    // Segment 2: genCol=4, srcIdx=+2 (=2), origLine=0, origCol=0 -> IEAA
    const indices = referencedSourceIndices('AAAA,IEAA');
    expect([...indices].sort((a, b) => a - b)).toEqual([0, 2]);
  });

  it('deduplicates shared ESM chunk URLs across phases in one realm and flags duplicate copies', () => {
    const write = (rel: string, code: string) => {
      const full = join(dir, rel);
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, code);
      return full;
    };

    const shared = write('assets/shared.js', 'export const x = 1;');
    const kernel = write('assets/kernel.js', 'import "./shared.js"; export const k = 1;');
    const childShared = write(
      'assets/child-shared.js',
      'import "./shared.js"; export const c = 1; void import("./lazy.js");',
    );
    const childDup = write('assets/child-dup.js', 'export const dup = 2;');
    write('assets/lazy.js', 'import "./shared.js"; export const l = 1;');

    const resolveRel = (fromAbs: string, spec: string) =>
      spec.startsWith('./') ? resolve(dirname(fromAbs), spec) : null;

    const fakeInfo = (abs: string) => {
      const code =
        abs === shared || abs === childDup
          ? '/* of type string or an instance of Buffer or ArrayBuffer */'
          : '';
      const edges =
        abs === kernel
          ? parseJsEdges('import "./shared.js";')
          : abs === childShared
            ? parseJsEdges('import "./shared.js"; void import("./lazy.js");')
            : abs === resolve(dir, 'assets/lazy.js')
              ? parseJsEdges('import "./shared.js";')
              : parseJsEdges('');
      return {
        ...edges,
        sources: new Set<string>(),
        modules: detectChunkModules(code, new Set()),
        sweptSources: new Set<string>(),
      };
    };

    // Shared chunk imported by kernel, child, and lazy evaluates ONCE in the realm.
    const sharedOrder = evaluateRealmGraph(
      dir,
      [
        { label: 'start', entries: [kernel] },
        { label: 'runEntry', entries: [childShared] },
      ],
      resolveRel,
      fakeInfo,
    );
    expect(sharedOrder.map((s: { chunk: string }) => s.chunk)).toEqual([
      'assets/shared.js',
      'assets/kernel.js',
      'assets/child-shared.js',
      'assets/lazy.js',
    ]);

    const sharedModules = sharedOrder.filter((s: { chunk: string }) =>
      fakeInfo(resolve(dir, s.chunk)).modules.has('io/Buffer'),
    );
    expect(sharedModules).toHaveLength(1);

    // Duplicate chunk without shared import evaluates TWO copies in the realm.
    const dupOrder = evaluateRealmGraph(
      dir,
      [
        { label: 'start', entries: [kernel] },
        { label: 'runEntry', entries: [childDup] },
      ],
      resolveRel,
      fakeInfo,
    );
    const dupModules = dupOrder.filter((s: { chunk: string }) =>
      fakeInfo(resolve(dir, s.chunk)).modules.has('io/Buffer'),
    );
    expect(dupModules).toHaveLength(2);
  });

  it('assertOneRuntimePerRealm fails on tracked and swept duplicates in guest realms and ignores non-guest realms', () => {
    const clean = {
      artifact: 'test',
      realm: 'kernel-worker (node)',
      guestRunning: true,
      chunks: [{ chunk: 'a.js', phase: 'start', via: 'entry' }],
      counts: { 'io/Buffer': 1 },
      moduleChunks: { 'io/Buffer': ['a.js'] },
      trackedDuplicates: [],
      sweptDuplicates: [],
    };
    expect(assertOneRuntimePerRealm([clean])).toEqual([]);

    const broken = {
      ...clean,
      counts: { 'io/Buffer': 2 },
      trackedDuplicates: [{ id: 'io/Buffer', count: 2, chunks: ['a.js', 'b.js'] }],
      sweptDuplicates: [{ source: 'packages/io/src/extra.ts', count: 2, chunks: ['a.js', 'b.js'] }],
    };
    const violations = assertOneRuntimePerRealm([broken]);
    expect(violations).toHaveLength(2);
    expect(violations[0]).toContain('io/Buffer has 2 copies');
    expect(violations[1]).toContain('packages/io/src/extra.ts has 2 copies');

    // Non-guest realms are reported in the table but do not trigger guest-realm violations.
    expect(assertOneRuntimePerRealm([{ ...broken, guestRunning: false }])).toEqual([]);

    const md = formatMarkdownReport([broken]);
    expect(md).toContain('**2**');
    expect(md).toContain('packages/io/src/extra.ts');
  });

  it('catches two physical copies of io/Buffer compiled into ONE chunk (same-chunk duplication)', async () => {
    const repoRoot = resolve(dirname(new URL(import.meta.url).pathname), '../..');
    const probeRoot = mkdtempSync(join(tmpdir(), 'rifty-dedup-same-chunk-'));
    try {
      cpSync(join(repoRoot, 'packages/io/src'), join(probeRoot, 'packages/io/src'), {
        recursive: true,
      });
      cpSync(join(repoRoot, 'packages/io/src'), join(probeRoot, 'second/packages/io/src'), {
        recursive: true,
      });
      const outfile = join(probeRoot, 'packages/isolate-guest/dist/guest.js');
      const input = `
        import { Buffer as A } from ${JSON.stringify(join(probeRoot, 'packages/io/src/buffer.ts'))};
        import { Buffer as B } from ${JSON.stringify(join(probeRoot, 'second/packages/io/src/buffer.ts'))};
        globalThis.__probe = [A.from('a'), B.from('b')];
      `;
      await build({
        stdin: { contents: input, resolveDir: repoRoot, loader: 'ts' },
        outfile,
        bundle: true,
        write: true,
        format: 'iife',
        platform: 'browser',
        target: 'es2022',
        sourcemap: true,
      });
      const rows = inspectIsolateGuest(probeRoot);
      expect(rows[0].counts['io/Buffer']).toBe(2);
      const violations = assertOneRuntimePerRealm(rows);
      expect(violations.join('\n')).toContain('io/Buffer has 2 copies');
    } finally {
      rmSync(probeRoot, { recursive: true, force: true });
    }
  }, 30_000);

  it('catches query-string (?v=2), hash (#x), and symlink re-evaluations plus non-literal/unresolved import(), importScripts(), and eval/Function import', async () => {
    const repoRoot = resolve(dirname(new URL(import.meta.url).pathname), '../..');
    const bufMarker =
      'export const m = "of type string or an instance of Buffer or ArrayBuffer";\n';

    const makeGuest = (code: string, extraFiles: Record<string, string> = {}) => {
      const root = mkdtempSync(join(tmpdir(), 'rifty-dedup-vec-'));
      const dist = join(root, 'packages/isolate-guest/dist');
      mkdirSync(dist, { recursive: true });
      writeFileSync(join(dist, 'guest.js'), code);
      for (const [name, content] of Object.entries(extraFiles)) {
        writeFileSync(join(dist, name), content);
      }
      return { root, dist };
    };

    // 1. Query-string duplicate: import('./dup.js') + import('./dup.js?v=2')
    {
      const { root } = makeGuest('import "./dup.js";\nvoid import("./dup.js?v=2");\n', {
        'dup.js': bufMarker,
      });
      try {
        const rows = inspectIsolateGuest(root);
        expect(rows[0].counts['io/Buffer']).toBe(2);
        expect(assertOneRuntimePerRealm(rows).join('\n')).toContain('io/Buffer has 2 copies');
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    }

    // 2. Fragment duplicate: import('./dup.js') + import('./dup.js#x')
    {
      const { root } = makeGuest('import "./dup.js";\nvoid import("./dup.js#x");\n', {
        'dup.js': bufMarker,
      });
      try {
        const rows = inspectIsolateGuest(root);
        expect(rows[0].counts['io/Buffer']).toBe(2);
        expect(assertOneRuntimePerRealm(rows).join('\n')).toContain('io/Buffer has 2 copies');
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    }

    // 3. Symlink under two specifiers: import('./dup.js') + import('./dup-link.js')
    {
      const { root, dist } = makeGuest('import "./dup.js";\nimport "./dup-link.js";\n', {
        'dup.js': bufMarker,
      });
      symlinkSync(join(dist, 'dup.js'), join(dist, 'dup-link.js'));
      try {
        const rows = inspectIsolateGuest(root);
        expect(rows[0].counts['io/Buffer']).toBe(2);
        expect(assertOneRuntimePerRealm(rows).join('\n')).toContain('io/Buffer has 2 copies');
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    }

    // 4. Non-literal dynamic import: const p = './dup.js'; import(p) -> fails closed
    {
      const { root } = makeGuest(`${bufMarker}const p = "./dup.js"; void import(p);\n`, {
        'dup.js': bufMarker,
      });
      try {
        const violations = assertOneRuntimePerRealm(inspectIsolateGuest(root));
        expect(violations.join('\n')).toMatch(/unaccounted dynamic import/u);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    }

    // 5. Blob / data / missing URL dynamic import -> fails closed
    for (const badSpec of [
      'blob:https://example.test/1',
      'data:text/javascript,export default 1',
      './missing.js',
    ]) {
      const { root } = makeGuest(`${bufMarker}void import(${JSON.stringify(badSpec)});\n`);
      try {
        const violations = assertOneRuntimePerRealm(inspectIsolateGuest(root));
        expect(violations.join('\n')).toMatch(/unresolved .*import/u);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    }

    // 6. importScripts() in guest realm -> fails closed
    {
      const { root } = makeGuest(`${bufMarker}importScripts("./other.js");\n`);
      try {
        const violations = assertOneRuntimePerRealm(inspectIsolateGuest(root));
        expect(violations.join('\n')).toMatch(/importScripts/u);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    }

    // 7. eval/new Function text containing import(...) (other than kernel's modeled runner) -> fails closed
    for (const snippet of [
      'eval("import(\'./dup.js\')")',
      'new Function("return import(\'./dup.js\')")()',
    ]) {
      const { root } = makeGuest(`${bufMarker}${snippet};\n`);
      try {
        const violations = assertOneRuntimePerRealm(inspectIsolateGuest(root));
        expect(violations.join('\n')).toMatch(/dynamic eval\/Function import/u);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    }

    // Sanity: modeled kernel indirect eval `(0, eval)('u => import(u)')` stays allowed.
    {
      const { root } = makeGuest(`${bufMarker}const f = (0, eval)("u => import(u)"); void f;\n`);
      try {
        expect(assertOneRuntimePerRealm(inspectIsolateGuest(root))).toEqual([]);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    }

    void repoRoot;
  }, 30_000);
});
