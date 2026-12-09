/**
 * ADR-0594 §6 faults: once a program made a source rifty cannot count (a `MessageChannel`, a
 * `Worker`), a pending import holds the loop from its start until its promise settles, as each
 * import job did before ADR-0594 — never longer. Own file: a stalled import stays pending in the
 * realm, as `main`'s ref did; rows that leave one run last.
 */
import { MemoryFsSync } from '@riftydev/vfs/internal';
import { afterEach, describe, expect, it } from 'vitest';
import { activeRefs, drainProgramEntry, resetKeepalive } from '../internal/event-loop-keepalive.ts';
import { forgetUncountedSources, markUncountedSource } from '../internal/pending-imports.ts';
import { createModuleLoader } from '../module-loader/loader.ts';
import { endUnsettledEntry, forgetEntryEvaluation } from './entry-unsettled-await.ts';
import { importNodeMain } from './node-entry-main.ts';

afterEach(() => {
  forgetEntryEvaluation();
  forgetUncountedSources();
  resetKeepalive();
});

function endingCode(): unknown {
  let code: unknown;
  endUnsettledEntry({
    readExitCode: () => code as number | undefined,
    writeExitCode: (value) => {
      code = value;
    },
    writeStderr: () => {},
  });
  return code;
}

function entry(source: string, more: Record<string, string> = {}): Promise<void> {
  const vfs = new MemoryFsSync();
  vfs.loadFixture({ '/work/main.mjs': source, ...more });
  const loader = createModuleLoader(vfs, { cwd: '/work' });
  return importNodeMain(loader, '/work/main.mjs', '/work/main.mjs', () => {}).then(() => {});
}

// A host timer stands in for a port message: rifty counts neither (ADR-0447 gap).
const g = globalThis as {
  unseen?: Promise<void>;
  mark?: () => void;
  after?: boolean;
  caught?: string;
};
const unseen = (ms: number): void => {
  g.unseen = new Promise<void>((resolve) => setTimeout(resolve, ms));
  g.mark = markUncountedSource;
  g.after = undefined;
  g.caught = undefined;
};

describe('a program that made an uncounted source', () => {
  it('a source made while the entry is pending holds it until it settles, then nothing', async () => {
    unseen(80);
    const run = entry(
      'await null; globalThis.mark(); await globalThis.unseen; globalThis.after = true;',
    );
    await drainProgramEntry(run, { capMs: 5_000 });
    expect(g.after).toBe(true);
    expect(endingCode()).toBeUndefined();
    expect(activeRefs()).toBe(0);
  });

  it('an entry that then throws releases its hold with the run’s error', async () => {
    unseen(0);
    const run = entry(`await null; globalThis.mark(); throw new Error('late');`);
    await expect(drainProgramEntry(run, { capMs: 5_000 })).rejects.toThrow('late');
    expect(activeRefs()).toBe(0);
  });

  // Review r3 (F1): main held the import, not the evaluations of its graph.
  it('an import() that rejects while a module of its graph stays suspended holds no longer', async () => {
    unseen(0);
    const run = entry(
      `globalThis.mark(); import('./a.mjs').then(() => {}, (e) => { globalThis.caught = e.message; });`,
      {
        '/work/a.mjs': `import './b.mjs'; import './c.mjs';`,
        '/work/b.mjs': 'await new Promise(() => {});',
        '/work/c.mjs': `throw new Error('c');`,
      },
    );
    await drainProgramEntry(run, { capMs: 5_000 });
    expect(g.caught).toBe('c');
    expect(activeRefs()).toBe(0);
  });

  it('without such a source the same await is unsettled', async () => {
    unseen(80);
    const run = entry('await globalThis.unseen; globalThis.after = true;');
    await drainProgramEntry(run, { capMs: 5_000 });
    expect(g.after).toBeUndefined();
    expect(endingCode()).toBe(13);
  });
});
