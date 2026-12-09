/**
 * ADR-0594 §7 faults: a realm that outlives its runs (no-COI) holds the loop while an import is
 * pending, as each import job did before ADR-0594, and marks no top-level await site. Own file:
 * the realm mark is sticky; a row that leaves a stalled import pending runs last.
 */
import { MemoryFsSync } from '@riftydev/vfs/internal';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { activeRefs, drainProgramEntry, resetKeepalive } from '../internal/event-loop-keepalive.ts';
import { markSharedRealm } from '../internal/pending-imports.ts';
import { createModuleLoader } from '../module-loader/loader.ts';
import { endUnsettledEntry, forgetEntryEvaluation } from './entry-unsettled-await.ts';
import { importNodeMain } from './node-entry-main.ts';

beforeAll(() => markSharedRealm());

afterEach(() => {
  forgetEntryEvaluation();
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

const g = globalThis as {
  unseen?: Promise<void>;
  after?: boolean;
  caught?: string;
  stack?: string;
};

describe('a realm that outlives its runs', () => {
  it('an await on work rifty does not count runs on, as on main: no 13', async () => {
    // A host timer: an unref'd timer's or a port message's stand-in.
    g.unseen = new Promise<void>((resolve) => setTimeout(resolve, 80));
    const run = entry('await globalThis.unseen; globalThis.after = true;');
    await drainProgramEntry(run, { capMs: 5_000 });
    expect(g.after).toBe(true);
    expect(endingCode()).toBeUndefined();
    expect(activeRefs()).toBe(0);
  });

  it('no site marker: a frame after a top-level await keeps its line and column', async () => {
    await drainProgramEntry(entry('await 0; globalThis.stack = new Error().stack;'), {
      capMs: 5_000,
    });
    const plain = g.stack;
    await drainProgramEntry(entry('void 0;  globalThis.stack = new Error().stack;'), {
      capMs: 5_000,
    });
    expect(plain?.split('\n')[1]).toBe(g.stack?.split('\n')[1]);
  });

  // Review r3 (F1): main held the import, not the evaluations of its graph.
  it('an import() that rejects while a module of its graph stays suspended holds no longer', async () => {
    const run = entry(
      `import('./a.mjs').then(() => {}, (e) => { globalThis.caught = e.message; });`,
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

  it('an import() still pending after its importer ended holds the drain, as on main', async () => {
    const run = entry(`import('./d.mjs');`, { '/work/d.mjs': 'await new Promise(() => {});' });
    await expect(drainProgramEntry(run, { capMs: 50 })).rejects.toThrow(/drain cap/);
    expect(activeRefs()).toBe(1);
  });
});
