import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { afterAll, afterEach, describe, expect, it } from 'vitest';

// Drive the SAME two-graph checker that `pnpm check:arch` runs in CI.
const ARCH_CHECK = 'tools/checks/check-arch.mjs';

// Fixtures live INSIDE the repo (not under tests/, which options.exclude drops) so
// depcruise yields clean cwd-relative paths and `solid-js` resolves via root node_modules.
const FIXTURE_BASE = join(process.cwd(), '.arch-fixtures');
mkdirSync(FIXTURE_BASE, { recursive: true });
afterAll(() => rmSync(FIXTURE_BASE, { recursive: true, force: true }));

/** Materialize {relativePath: contents}; return the fixture root, cwd-relative. */
function fixture(files: Record<string, string>): string {
  const root = mkdtempSync(join(FIXTURE_BASE, 'fx-'));
  for (const [rel, src] of Object.entries(files)) {
    const abs = join(root, rel);
    mkdirSync(join(abs, '..'), { recursive: true });
    writeFileSync(abs, src);
  }
  return relative(process.cwd(), root);
}

interface CruiseResult {
  summary: { violations: { rule: { name: string }; from: string; to: string }[] };
  modules: { dependencies: { module: string; resolved: string; couldNotResolve: boolean }[] }[];
}

// Async, so the row's timeout is a working hang guard (a sync child blocks the timer: rows ran
// 3-53 s on EPYC 7763 against 5 s, green). Own process group: check-arch runs depcruise via
// spawnSync, so a timed-out row's whole tree (wrapper + depcruise) is killed after it.
const groups = new Set<number>();
afterEach(() => {
  for (const pid of groups) {
    try {
      process.kill(-pid, 'SIGKILL');
    } catch {
      // ESRCH: the group already exited
    }
  }
  groups.clear();
});

async function runArch(paths: string[]): Promise<CruiseResult> {
  // spawn, not execFile: execFile drops `detached`.
  const child = spawn(process.execPath, [ARCH_CHECK, '--output-type', 'json', ...paths], {
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const pid = child.pid;
  if (pid !== undefined) groups.add(pid);
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8').on('data', (s: string) => {
    stdout += s;
  });
  child.stderr.setEncoding('utf8').on('data', (s: string) => {
    stderr += s;
  });
  try {
    const [code] = (await once(child, 'close')) as [number | null];
    // depcruise exits non-zero when violations exist; the JSON is still on stdout
    if (!stdout) throw new Error(`check-arch exited ${String(code)} with no output: ${stderr}`);
  } finally {
    if (pid !== undefined) groups.delete(pid);
  }
  return JSON.parse(stdout);
}

const ruleNames = async (paths: string[]) =>
  (await runArch(paths)).summary.violations.map((v) => v.rule.name);

// physical: one fixture cruise (check-arch + 2 depcruise processes) observed ≤ 3.0 s on EPYC 7763
// (CI, 22 jobs 2026-12-06/07), margin 3.3×; rows that cruise more carry their own.
describe('check:arch layer boundaries', { timeout: 10_000 }, () => {
  it('flags a reverse import (low tier importing a higher tier)', async () => {
    const root = fixture({
      'vfs/src/a.ts': "import '../../kernel/src/b';\nexport const a = 1;\n",
      'kernel/src/b.ts': 'export const b = 2;\n',
    });
    expect(await ruleNames([root])).toContain('no-reverse-import-vfs');
  });

  it('allows a downward import (high tier importing a lower tier)', async () => {
    const root = fixture({
      'kernel/src/a.ts': "import '../../vfs/src/b';\nexport const a = 1;\n",
      'vfs/src/b.ts': 'export const b = 2;\n',
    });
    expect((await ruleNames([root])).filter((n) => n.startsWith('no-reverse-import'))).toEqual([]);
  });

  it('flags an import cycle', async () => {
    const root = fixture({
      'vfs/src/a.ts': "import '../../io/src/b';\nexport const a = 1;\n",
      'io/src/b.ts': "import '../../vfs/src/a';\nexport const b = 2;\n",
    });
    expect(await ruleNames([root])).toContain('no-circular');
  });

  it('does not treat a cycle closed only by an erased type edge as a runtime cycle', async () => {
    const root = fixture({
      'vfs/src/a.ts':
        "import type { B } from './b';\nexport const a = 1;\nexport type UsesB = B;\n",
      'vfs/src/b.ts': "import { a } from './a';\nexport interface B { value: typeof a }\n",
    });
    expect(await ruleNames([root])).not.toContain('no-circular');
  });

  it('flags reaching into another package src/internal (deep, non-index)', async () => {
    const root = fixture({
      'kernel/src/a.ts': "import '../../vfs/src/internal/secret';\nexport const a = 1;\n",
      'vfs/src/internal/secret.ts': 'export const s = 1;\n',
    });
    expect(await ruleNames([root])).toContain('no-foreign-internal');
  });

  it('allows another package internal via its declared ./internal index entry', async () => {
    const root = fixture({
      'kernel/src/a.ts': "import '../../vfs/src/internal/index';\nexport const a = 1;\n",
      'vfs/src/internal/index.ts': 'export const s = 1;\n',
    });
    expect(await ruleNames([root])).not.toContain('no-foreign-internal');
  });

  it('flags solid-js imported outside playground (D-002)', async () => {
    const root = fixture({ 'shell/src/a.ts': "import 'solid-js';\nexport const a = 1;\n" });
    expect(await ruleNames([root])).toContain('solid-only-in-playground');
  });

  it('allows solid-js inside playground', async () => {
    const root = fixture({ 'playground/src/a.ts': "import 'solid-js';\nexport const a = 1;\n" });
    expect(await ruleNames([root])).not.toContain('solid-only-in-playground');
  });

  it('flags App extraction-boundary imports of Workbench implementation modules', async () => {
    const root = fixture({
      'playground/src/adapters/host.ts':
        "import '../../../workbench/src/workbench/internal/owner';\nexport const host = 1;\n",
      'playground/src/templates/project-spec.ts':
        "import '../../../workbench/src/workbench/project-definition';\nexport const spec = 1;\n",
      'playground/src/browser-unit/legacy-public.ts':
        "import '../../../workbench/src/workbench/public';\nexport const legacy = 1;\n",
      'workbench/src/workbench/internal/owner.ts': 'export const owner = 1;\n',
      'workbench/src/workbench/project-definition.ts': 'export const definition = 1;\n',
      'workbench/src/workbench/public.ts': 'export const legacyPublic = 1;\n',
    });
    expect(
      (await ruleNames([root])).filter(
        (name) => name === 'workbench-package-uses-sealed-entrypoints',
      ),
    ).toHaveLength(3);
  });

  it('flags type-only App imports of Workbench implementation modules', async () => {
    const root = fixture({
      'playground/src/adapters/host.ts':
        "import type { Secret } from '../workbench/internal/owner';\nexport type Host = Secret;\n",
      'playground/src/workbench/internal/owner.ts': 'export interface Secret { value: string }\n',
    });
    expect(await ruleNames([root])).toContain('playground-app-uses-sealed-workbench-entrypoints');
  });

  it('applies layer and internal dependency policy to type-only imports', async () => {
    const root = fixture({
      'vfs/src/a.ts':
        "import type { Kernel } from '../../kernel/src/b';\nexport type Low = Kernel;\n",
      'kernel/src/b.ts': 'export interface Kernel { value: string }\n',
      'kernel/src/c.ts':
        "import type { Secret } from '../../vfs/src/internal/secret';\nexport type High = Secret;\n",
      'vfs/src/internal/secret.ts': 'export interface Secret { value: string }\n',
    });
    const names = await ruleNames([root]);
    expect(names).toContain('no-reverse-import-vfs');
    expect(names).toContain('no-foreign-internal');
  });

  it('allows App extraction-boundary imports through sealed Workbench entrypoints', async () => {
    const root = fixture({
      'playground/src/adapters/host.ts':
        "import '../../../workbench/src/index';\nimport '../../../workbench/src/workbench/playground';\nimport '../../../workbench/src/workers/workbench-owner-bootstrap';\nexport const host = 1;\n",
      'workbench/src/index.ts': 'export const publicApi = 1;\n',
      'workbench/src/workbench/playground.ts': 'export const companion = 1;\n',
      'workbench/src/workers/workbench-owner-bootstrap.ts': 'export const owner = 1;\n',
    });
    expect(await ruleNames([root])).not.toContain('workbench-package-uses-sealed-entrypoints');
  });

  it('allows the artifact owners that prove package-owned Workbench recipes', async () => {
    const root = fixture({
      'apps/playground/tools/bake-dep-snapshots.ts':
        "import '../../../packages/workbench/src/glue/private-serializer';\nexport const bake = 1;\n",
      'tools/shadow-registry/tools/check-dep-snapshot-artifacts.ts':
        "import '../../../packages/workbench/src/glue/private-serializer';\nexport const check = 1;\n",
      'tools/shadow-registry/tools/generate-install-artifact-identity.ts':
        "import '../../../packages/workbench/src/workers/private-policy';\nexport const generate = 1;\n",
      'tools/node-parity-runner/src/worker-env-kernel-worker.ts':
        "import '../../../packages/workbench/src/workers/node-program-lifecycle';\nexport const parity = 1;\n",
      'packages/workbench/src/glue/private-serializer.ts': 'export const serialize = 1;\n',
      'packages/workbench/src/workers/private-policy.ts': 'export const policy = 1;\n',
      'packages/workbench/src/workers/node-program-lifecycle.ts': 'export const lifecycle = 1;\n',
    });
    expect(await ruleNames([root])).not.toContain('workbench-package-uses-sealed-entrypoints');
  });

  it('flags Workbench implementation imports from unrelated repo tools', async () => {
    const root = fixture({
      'tools/unrelated.ts':
        "import '../packages/workbench/src/glue/private-serializer';\nexport const unrelated = 1;\n",
      'packages/workbench/src/glue/private-serializer.ts': 'export const serialize = 1;\n',
    });
    expect(await ruleNames([root])).toContain('workbench-package-uses-sealed-entrypoints');
  });

  it('flags an eager monaco-editor import outside the lazy editor stack', async () => {
    const root = fixture({
      'playground/src/glue/eager.ts': "import 'monaco-editor';\nexport const a = 1;\n",
    });
    expect(await ruleNames([root])).toContain('monaco-only-in-lazy-editor-stack');
  });

  it('allows monaco-editor inside the lazy editor stack allowlist', async () => {
    const root = fixture({
      'playground/src/components/editor-host-core.ts':
        "import 'monaco-editor';\nexport const a = 1;\n",
    });
    expect(await ruleNames([root])).not.toContain('monaco-only-in-lazy-editor-stack');
  });

  it('flags a STATIC App.tsx import of the editor host (must stay a lazy chunk)', async () => {
    const root = fixture({
      'playground/src/App.tsx':
        "import { EditorHost } from './components/EditorHost.tsx';\nexport const a = EditorHost;\n",
      'playground/src/components/EditorHost.tsx': 'export const EditorHost = 1;\n',
    });
    expect(await ruleNames([root])).toContain('editor-stack-loads-lazily');
  });

  it('allows App.tsx to reach the editor host via dynamic import', async () => {
    const root = fixture({
      'playground/src/App.tsx':
        "void import('./components/EditorHost.tsx');\nexport const a = 1;\n",
      'playground/src/components/EditorHost.tsx': 'export const EditorHost = 1;\n',
    });
    expect(await ruleNames([root])).not.toContain('editor-stack-loads-lazily');
  });

  it('flags a production module reaching the Node stream core by computed import() or new URL (ADR-0575 unit 8a)', async () => {
    const core = { 'io/src/streams/node/bindings.ts': 'export const b = 1;\n' };
    for (const [file, src] of [
      [
        'io/src/a.ts',
        "const target = './streams/node/bindings.ts';\nexport const load = () => import(target);\n",
      ],
      [
        'io/src/a.ts',
        "export const url = new URL('./streams/node/bindings.ts', import.meta.url);\n",
      ],
      [
        'io/src/streams/a.ts',
        'export const url = new URL(`./node/bindings.ts`, import.meta.url);\n',
      ],
      [
        'kernel/src/a.ts',
        'const target = "../../io/src/streams/node/bindings.ts";\nexport const load = () => import(target);\n',
      ],
      // Unit 8c-i: io's workspace subpath has one importer, and no other module of that package is it.
      ['runtime-js/src/builtins/a.ts', "export * from '@riftydev/io/streams/node';\n"],
      ['isolate-guest/src/guest/a.ts', "export * from '@riftydev/io/streams/node';\n"],
      ['io/src/index.ts', "export * from './streams/node/bindings.ts';\n"],
    ] as const) {
      const root = fixture({ ...core, [file]: src });
      expect(await ruleNames([root]), `${file}: ${src}`).toContain(
        'node-stream-core-has-no-production-importer',
      );
    }
  }, 40_000); // physical: 7 cruises, observed 19.1 s on EPYC 7763 (CI), margin 2.1×

  it('flags an importer of the selection module other than the guest entry (a re-export is a second way to the core)', async () => {
    const selection = {
      'isolate-guest/src/guest/node-streams.ts': 'export const createStreamCore = 1;\n',
    };
    for (const [file, src] of [
      [
        'workbench/src/a.ts',
        "export { createStreamCore } from '../../isolate-guest/src/guest/node-streams.ts';\n",
      ],
      [
        'isolate-guest/src/index.ts',
        "export { createStreamCore } from './guest/node-streams.ts';\n",
      ],
      [
        'isolate-guest/src/guest/entry-streams.ts',
        "const target = './node-streams.ts';\nexport const load = () => import(target);\n",
      ],
      [
        'kernel/src/a.ts',
        "export const url = new URL('../../isolate-guest/src/guest/node-streams.ts', import.meta.url);\n",
      ],
    ] as const) {
      const root = fixture({ ...selection, [file]: src });
      expect(await ruleNames([root]), `${file}: ${src}`).toContain(
        'node-stream-core-selection-has-one-importer',
      );
    }
    const root = fixture({
      ...selection,
      'isolate-guest/src/guest/entry.ts':
        "import { createStreamCore } from './node-streams.ts';\nexport const c = createStreamCore;\n",
    });
    expect(await ruleNames([root])).not.toContain('node-stream-core-selection-has-one-importer');
  }, 30_000); // physical: observed 13.7 s on EPYC 7763 (CI), margin 2.2×

  it('flags a way to the core through its one importer, a tool or a test (PR #516 review)', async () => {
    const core = { 'io/src/streams/node/bindings.ts': 'export const b = 1;\n' };
    const entry = {
      'isolate-guest/src/guest/node-streams.ts':
        "export * from '../../../io/src/streams/node/bindings.ts';\n",
      'isolate-guest/src/guest/entry.ts': "export * from './node-streams.ts';\n",
    };
    const tool = {
      'tools/load.mjs':
        "const target = '../io/src/streams/node/bindings.ts';\nexport const load = () => import(target);\n",
    };
    for (const [files, rule] of [
      // The entry re-exports the selection; a Workbench module takes it from there.
      [
        {
          ...entry,
          'workbench/src/a.ts': "export * from '../../isolate-guest/src/guest/entry.ts';\n",
        },
        'node-stream-core-selection-entry-has-no-importer',
      ],
      [
        {
          ...entry,
          'workbench/src/a.ts':
            "const t = '../../isolate-guest/src/guest/entry.ts';\nexport const l = () => import(t);\n",
        },
        'node-stream-core-selection-entry-has-no-importer',
      ],
      // A tool, which no rule reads for the core, reached from a product module.
      [
        { ...tool, 'kernel/src/a.ts': "export * from '../../tools/load.mjs';\n" },
        'product-imports-no-tool-or-test',
      ],
      [
        {
          ...tool,
          'kernel/src/a.ts':
            "const t = '../../tools/load.mjs';\nexport const l = () => import(t);\n",
        },
        'product-imports-no-tool-or-test',
      ],
      [
        {
          ...tool,
          'kernel/src/a.ts': "export * from '../../isolate-guest/scripts/x.mjs';\n",
          'isolate-guest/scripts/x.mjs': 'export const x = 1;\n',
        },
        'product-imports-no-tool-or-test',
      ],
      // A test module, which no rule reads either (round 2).
      [
        {
          'tests/integration/core.mts': "export * from '../../io/src/streams/node/bindings.ts';\n",
          'isolate-host/src/zz/s.ts': "export * from '../../../tests/integration/core.mts';\n",
        },
        'product-imports-no-tool-or-test',
      ],
      [
        {
          'io/tests/core.ts': "export * from '../src/streams/node/bindings.ts';\n",
          'kernel/src/a.ts':
            "const t = '../../io/tests/core.ts';\nexport const l = () => import(t);\n",
        },
        'product-imports-no-tool-or-test',
      ],
    ] as const) {
      const root = fixture({ ...core, ...files });
      expect(await ruleNames([root]), JSON.stringify(files)).toContain(rule);
    }
    // A tool's own reach, and a product of `tools/` (the shadow registry), are not this rule's.
    const root = fixture({
      ...core,
      ...tool,
      'tools/shadow-registry/src/a.ts': 'export const a = 1;\n',
      'kernel/src/a.ts': "export * from '../../tools/shadow-registry/src/a.ts';\n",
      // Its own package's build output.
      'isolate-host/src/pool.ts':
        "export const child = new URL('../dist/child.js', import.meta.url);\n",
    });
    expect(await ruleNames([root])).not.toContain('product-imports-no-tool-or-test');
  }, 45_000); // physical: observed 21.8 s on EPYC 7763 (CI), margin 2.1×

  it('allows computed import() / new URL elsewhere, the core reaching itself, and its tests', async () => {
    const root = fixture({
      'io/src/a.ts':
        "const target = './other.ts';\nexport const load = () => import(target);\nexport const url = new URL('./streams/web.ts', import.meta.url);\n// see streams/node/bindings.ts\n",
      'io/src/streams/node/bindings.ts':
        "export const g = new URL('./generated/node-streams.js', import.meta.url);\n",
      'io/src/streams/node/generated/node-streams.js': 'export default 1;\n',
      'io/tests/core.test.ts': "export const t = import('../src/streams/node/bindings.ts');\n",
      'isolate-guest/src/guest/node-streams.ts':
        "export * from '../../../io/src/streams/node/bindings.ts';\nexport const id = '@riftydev/io/streams/node';\n",
    });
    expect(await ruleNames([root])).not.toContain('node-stream-core-has-no-production-importer');
  });

  it('flags a builtin module importing the zlib engine or handle (ADR-0573, until the browser half)', async () => {
    const root = fixture({
      'runtime-js/src/builtins/zlib.ts': "import '../zlib-engine/handle';\nexport const a = 1;\n",
      'runtime-js/src/zlib-engine/handle.ts': "import './engine';\nexport const h = 1;\n",
      'runtime-js/src/zlib-engine/engine.ts': 'export const e = 1;\n',
    });
    expect(await ruleNames([root])).toContain('zlib-engine-reaches-the-isolate-guest-only');
  });

  it('flags an isolate guest module other than node-streams.ts importing the zlib engine', async () => {
    const root = fixture({
      'isolate-guest/src/guest/entry.ts':
        "import '../../../runtime-js/src/zlib-engine/engine';\nexport const a = 1;\n",
      'runtime-js/src/zlib-engine/engine.ts': 'export const e = 1;\n',
    });
    expect(await ruleNames([root])).toContain('zlib-engine-reaches-the-isolate-guest-only');
  });

  it('allows the isolate guest stream core selection and the engine modules to import the engine', async () => {
    const root = fixture({
      'isolate-guest/src/guest/node-streams.ts':
        "import '../../../runtime-js/src/zlib-engine/index';\nexport const a = 1;\n",
      'runtime-js/src/zlib-engine/index.ts': "import './handle';\nexport const i = 1;\n",
      'runtime-js/src/zlib-engine/handle.ts': "import './engine';\nexport const h = 1;\n",
      'runtime-js/src/zlib-engine/engine.ts': 'export const e = 1;\n',
    });
    expect(await ruleNames([root])).not.toContain('zlib-engine-reaches-the-isolate-guest-only');
  });

  it('resolves cross-package subpath exports (madge blindspot regression)', async () => {
    const edges = (await runArch(['packages/runtime-js/src/worker-entry.ts'])).modules.flatMap(
      (m) => m.dependencies,
    );
    const sub = edges.find((d) => d.module === '@riftydev/vfs/internal');
    expect(sub, '@riftydev/vfs/internal edge present').toBeDefined();
    expect(sub?.couldNotResolve).toBe(false);
    expect(sub?.resolved).toContain('vfs/src/internal');
  }, 40_000); // physical: the real worker-entry graph, observed 19.8 s on EPYC 7763 (CI), margin 2.0×

  it('the real codebase passes check:arch', async () => {
    const viol = (await runArch(['packages', 'apps', 'tools', 'services'])).summary.violations;
    expect(viol.map((v) => `${v.rule.name} ${v.from}→${v.to}`)).toEqual([]);
  }, 110_000); // physical: the whole repo, observed 52.6 s on EPYC 7763 (CI), margin 2.1×
});
