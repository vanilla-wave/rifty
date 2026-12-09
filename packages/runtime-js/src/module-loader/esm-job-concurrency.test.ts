import { MemoryFsSync } from '@riftydev/vfs/internal';
import { describe, expect, it } from 'vitest';
import type { TransformSourceHook } from './esm-job-types.ts';
import { createModuleLoader } from './loader.ts';

const ticks = async (count: number): Promise<void> => {
  for (let i = 0; i < count; i++) await new Promise((resolve) => setTimeout(resolve, 1));
};

/** A Promise-based transform that finishes each file after its own delay: overlapping graphs. */
function staggered(delays: Readonly<Record<string, number>>): TransformSourceHook {
  return async ({ source, id }) => {
    await ticks(delays[id] ?? 0);
    return source;
  };
}

function loaderWith(files: Record<string, string>, transformSource?: TransformSourceHook) {
  const vfs = new MemoryFsSync();
  vfs.loadFixture({ ...files, '/work/package.json': '{"type":"module"}' });
  return createModuleLoader(vfs, { cwd: '/work', transformSource });
}

/** Resolves once `file` has been transformed: its graph is prepared from here on, no I/O left. */
function onTransformed(file: string): {
  seen: Promise<void>;
  transformSource: TransformSourceHook;
} {
  let mark = (): void => {};
  const seen = new Promise<void>((resolve) => {
    mark = resolve;
  });
  return {
    seen,
    transformSource: async ({ source, id }) => {
      if (id === file) mark();
      return source;
    },
  };
}

describe('ESM job concurrency', () => {
  it('merges concurrently imported roots in the same ESM cycle', async () => {
    const vfs = new MemoryFsSync();
    vfs.loadFixture({
      '/work/a.mjs': `
        globalThis.__concurrentCycleA = (globalThis.__concurrentCycleA || 0) + 1;
        import { b } from './b.mjs';
        export const a = 'A';
        export const seenB = () => b;
      `,
      '/work/b.mjs': `
        globalThis.__concurrentCycleB = (globalThis.__concurrentCycleB || 0) + 1;
        import { a } from './a.mjs';
        export const b = 'B';
        export const seenA = () => a;
      `,
    });
    const loader = createModuleLoader(vfs, { cwd: '/work' });

    const [a, b] = await Promise.all([
      loader.import('./a.mjs', '/work/entry.cjs'),
      loader.import('./b.mjs', '/work/entry.cjs'),
    ]);

    expect([a.a, (a.seenB as () => unknown)()]).toEqual(['A', 'B']);
    expect([b.b, (b.seenA as () => unknown)()]).toEqual(['B', 'A']);
    expect(Reflect.get(globalThis, '__concurrentCycleA')).toBe(1);
    expect(Reflect.get(globalThis, '__concurrentCycleB')).toBe(1);
  });

  // Async preparation lets two root graphs own and evaluate overlapping modules; each module's
  // job phase is the one evaluation authority (no cross-graph lock).
  it.each([
    { b: 0, a: 3 },
    { b: 3, a: 0 },
    { b: 1, a: 1 },
  ])('evaluates a cycle shared by two overlapping graphs once (delays $a/$b)', async (delay) => {
    const runs: string[] = [];
    Reflect.set(globalThis, '__overlapRuns', runs);
    try {
      const loader = loaderWith(
        {
          '/work/a.ts': `
            globalThis.__overlapRuns.push('a');
            import { b } from './b.ts';
            export const a = 'A';
            export const seenB = () => b;
          `,
          '/work/b.ts': `
            globalThis.__overlapRuns.push('b');
            import { a } from './a.ts';
            export const b = 'B';
            export const seenA = () => a;
          `,
        },
        staggered({ '/work/a.ts': delay.a, '/work/b.ts': delay.b }),
      );
      const [a, b] = await Promise.all([
        loader.import('./a.ts', '/work/entry.mjs'),
        loader.import('./b.ts', '/work/entry.mjs'),
      ]);
      expect([(a.seenB as () => unknown)(), (b.seenA as () => unknown)()]).toEqual(['B', 'A']);
      expect([...runs].sort()).toEqual(['a', 'b']);
    } finally {
      Reflect.deleteProperty(globalThis, '__overlapRuns');
    }
  });

  it('evaluates a top-level-await dependency of two overlapping graphs once', async () => {
    const runs: string[] = [];
    Reflect.set(globalThis, '__overlapRuns', runs);
    try {
      const loader = loaderWith(
        {
          '/work/ra.ts': "import { s } from './s.ts'; export const v = 'ra' + s;",
          '/work/rb.ts': "import { s } from './s.ts'; export const v = 'rb' + s;",
          '/work/s.ts': `
            globalThis.__overlapRuns.push('s');
            await new Promise((resolve) => setTimeout(resolve, 5));
            export const s = 'S';
          `,
        },
        staggered({ '/work/rb.ts': 3 }),
      );
      const [ra, rb] = await Promise.all([
        loader.import('./ra.ts', '/work/entry.mjs'),
        loader.import('./rb.ts', '/work/entry.mjs'),
      ]);
      expect([ra.v, rb.v, runs]).toEqual(['raS', 'rbS', ['s']]);
    } finally {
      Reflect.deleteProperty(globalThis, '__overlapRuns');
    }
  });

  // Node v24.16.0 (oracle `s0,s1,a,b`): parents of an awaiting module run in the order they
  // reached it ([[AsyncEvaluationOrder]]), whichever graph started the module.
  it('resumes importers of a shared awaiting module in the order they reached it', async () => {
    const trace: string[] = [];
    let started = (): void => {};
    const sStarted = new Promise<void>((resolve) => {
      started = resolve;
    });
    let release = (): void => {};
    const sReleased = new Promise<void>((resolve) => {
      release = resolve;
    });
    const b = onTransformed('/work/b.ts');
    Reflect.set(globalThis, '__orderTrace', trace);
    Reflect.set(globalThis, '__orderStarted', started);
    Reflect.set(globalThis, '__orderRelease', sReleased);
    try {
      const loader = loaderWith(
        {
          '/work/a.ts': "import './s.ts'; globalThis.__orderTrace.push('a');",
          '/work/b.ts': "import './s.ts'; globalThis.__orderTrace.push('b');",
          '/work/s.ts': `
            globalThis.__orderTrace.push('s0');
            globalThis.__orderStarted();
            await globalThis.__orderRelease;
            globalThis.__orderTrace.push('s1');
          `,
        },
        async (input) => {
          // b's graph reaches s only after a's graph has started it.
          if (input.id === '/work/b.ts') await sStarted;
          return b.transformSource(input);
        },
      );
      const both = Promise.all([
        loader.import('./a.ts', '/work/entry.mjs'),
        loader.import('./b.ts', '/work/entry.mjs'),
      ]);
      await b.seen;
      // One host task: b's graph is prepared and waits on s (the FS is synchronous).
      await new Promise((resolve) => setTimeout(resolve, 0));
      release();
      await both;
      expect(trace).toEqual(['s0', 's1', 'a', 'b']);
    } finally {
      Reflect.deleteProperty(globalThis, '__orderTrace');
      Reflect.deleteProperty(globalThis, '__orderStarted');
      Reflect.deleteProperty(globalThis, '__orderRelease');
    }
  });

  // Node: `import('./b')` waits only for b's own dependencies, never for an ancestor's
  // top-level await (parity `modules/esm-tla-dynamic-import-cycle`).
  it('settles a cycle closed through import() while an ancestor awaits it', async () => {
    const loader = loaderWith({
      '/work/entry.mjs': "import { loadB } from './a.mjs'; export const got = await loadB();",
      '/work/a.mjs': `
        export const fromA = 'A';
        export async function loadB() { return (await import('./b.mjs')).fromB; }
      `,
      '/work/b.mjs': "import { fromA } from './a.mjs'; export const fromB = 'B+' + fromA;",
    });
    const ns = await loader.import('./entry.mjs', '/work/main.mjs');
    expect(ns.got).toBe('B+A');
  });

  // Node v24.16.0 never settles this graph either: b statically needs the awaiting entry.
  it('keeps a cycle through the awaiting module itself pending, as Node', async () => {
    const b = onTransformed('/work/b.ts');
    const loader = loaderWith(
      {
        '/work/entry.ts': "import { loadB } from './a.ts'; export const got = await loadB();",
        '/work/a.ts': "export async function loadB() { return (await import('./b.ts')).fromB; }",
        '/work/b.ts': "import { got } from './entry.ts'; export const fromB = 'B';",
      },
      b.transformSource,
    );
    let settled = 'pending';
    loader.import('./entry.ts', '/work/main.mjs').then(
      () => {
        settled = 'fulfilled';
      },
      () => {
        settled = 'rejected';
      },
    );
    await b.seen;
    // One host task: every promise job after b's preparation has run (the FS is synchronous).
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(settled).toBe('pending');
  });
  // A module whose own preparation fails is dead for every graph observing it: their imports
  // reject with its error (they waited forever), and a later import prepares it again
  // (ADR-0348 D1), also where the graph that started it was already rolled back.
  it.each([
    { bad: 2, rb: 0, s: 5 },
    { bad: 1, rb: 0, s: 3 },
    { bad: 3, rb: 1, s: 8 },
  ])(
    'retries a module that failed under a rolled-back graph (delays $bad/$rb/$s)',
    async (delay) => {
      const vfs = new MemoryFsSync();
      vfs.loadFixture({
        '/work/package.json': '{"type":"module"}',
        '/work/ra.ts': "import './bad.ts'; import './s.ts';",
        '/work/bad.ts': 'export const = 1;',
        '/work/rb.ts': "import { s } from './s.ts'; export const rb = 'rb' + s;",
        '/work/s.ts': "import { x } from './x.ts'; export const s = 's' + x;",
        '/work/x.ts': 'export const = 2;',
      });
      const loader = createModuleLoader(vfs, {
        cwd: '/work',
        transformSource: staggered({
          '/work/bad.ts': delay.bad,
          '/work/rb.ts': delay.rb,
          '/work/s.ts': delay.s,
        }),
      });
      const code = (promise: Promise<unknown>) =>
        promise.then(
          () => 'ok',
          (error: { code?: string }) => error.code,
        );
      const first = await Promise.all([
        code(loader.import('./ra.ts', '/work/e.mjs')),
        code(loader.import('./rb.ts', '/work/e.mjs')),
      ]);
      expect(first).toEqual(['SYNTAX_ERROR', 'SYNTAX_ERROR']);
      vfs.writeFileSync('/work/x.ts', new TextEncoder().encode("export const x = 'x';"));
      expect((await loader.import('./rb.ts', '/work/e.mjs')).rb).toBe('rbsx');
      expect((await loader.import('./x.ts', '/work/e.mjs')).x).toBe('x');
    },
  );
  it('fails a graph observing a root whose own preparation fails', async () => {
    const loader = loaderWith(
      { '/work/r.ts': 'export const = 1;', '/work/q.ts': "import './r.ts';" },
      staggered({ '/work/r.ts': 5 }),
    );
    const code = (promise: Promise<unknown>) =>
      promise.then(
        () => 'ok',
        (error: { code?: string }) => error.code,
      );
    const r = code(loader.import('./r.ts', '/work/e.mjs'));
    await ticks(1);
    const q = code(loader.import('./q.ts', '/work/e.mjs'));
    expect([await r, await q]).toEqual(['SYNTAX_ERROR', 'SYNTAX_ERROR']);
  });
  it('fails with an earlier failure while a later module is still preparing, as Node', async () => {
    // Node 24.16.0, a `load` hook never settling b.mjs: `SyntaxError` for a (link stops there).
    const loader = loaderWith(
      {
        '/work/r.ts': "import './a.ts'; import './b.ts';",
        '/work/a.ts': 'aa aa;',
        '/work/b.ts': '',
      },
      async ({ source, id }) => (id === '/work/b.ts' ? new Promise<string>(() => {}) : source),
    );
    const outcome = loader.import('./r.ts', '/work/e.mjs').then(
      () => 'ok',
      (error: { code?: string }) => error.code,
    );
    // A wait on b never settles: a hang reds by the test timeout.
    expect(await outcome).toBe('SYNTAX_ERROR');
  });
});
