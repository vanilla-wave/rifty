import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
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
});
