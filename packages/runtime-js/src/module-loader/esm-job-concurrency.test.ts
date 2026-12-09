import { MemoryFsSync } from '@riftydev/vfs/internal';
import { describe, expect, it } from 'vitest';
import { createModuleLoader } from './loader.ts';
import type { TransformSourceHook } from './esm-job-types.ts';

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

function pendingAfter<T>(promise: Promise<T>, ms: number): Promise<T | 'pending'> {
  return Promise.race([promise, new Promise<'pending'>((r) => setTimeout(() => r('pending'), ms))]);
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
    const entry = loader.import('./entry.mjs', '/work/main.mjs');
    expect(await pendingAfter(entry.then((ns) => ns.got), 300)).toBe('B+A');
  });

  // Node v24.16.0 never settles this graph either: b statically needs the awaiting entry.
  it('keeps a cycle through the awaiting module itself pending, as Node', async () => {
    const loader = loaderWith({
      '/work/entry.mjs': "import { loadB } from './a.mjs'; export const got = await loadB();",
      '/work/a.mjs': "export async function loadB() { return (await import('./b.mjs')).fromB; }",
      '/work/b.mjs': "import { got } from './entry.mjs'; export const fromB = 'B';",
    });
    const entry = loader.import('./entry.mjs', '/work/main.mjs');
    expect(await pendingAfter(entry, 300)).toBe('pending');
  });
});
