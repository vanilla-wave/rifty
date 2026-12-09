/**
 * ADR-0594 §7 faults: a realm that outlives its runs (no-COI) holds every suspended ES module
 * evaluation, as every import job did before ADR-0594; a new run starts without an earlier
 * run's holds. Own file: the realm mark is sticky.
 */
import { MemoryFsSync } from '@riftydev/vfs/internal';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { forgetEvaluations, holdSuspendedEvaluations } from '../internal/esm-evaluations.ts';
import { activeRefs, drainProgramEntry, resetKeepalive } from '../internal/event-loop-keepalive.ts';
import { createModuleLoader } from '../module-loader/loader.ts';
import { endUnsettledEntry, forgetEntryEvaluation } from './entry-unsettled-await.ts';
import { importNodeMain } from './node-entry-main.ts';

beforeAll(() => holdSuspendedEvaluations());

afterEach(() => {
  forgetEntryEvaluation();
  forgetEvaluations();
  resetKeepalive();
});

function ending(): [string, unknown] {
  let stderr = '';
  let code: unknown;
  endUnsettledEntry({
    readExitCode: () => code as number | undefined,
    writeExitCode: (value) => {
      code = value;
    },
    writeStderr: (text) => {
      stderr += text;
    },
  });
  return [stderr, code];
}

function entry(source: string, more: Record<string, string> = {}): Promise<void> {
  const vfs = new MemoryFsSync();
  vfs.loadFixture({ '/work/main.mjs': source, ...more });
  const loader = createModuleLoader(vfs, { cwd: '/work' });
  return importNodeMain(loader, '/work/main.mjs', '/work/main.mjs', () => {}).then(() => {});
}

const g = globalThis as { unseen?: Promise<void>; after?: boolean };

describe('a realm that outlives its runs', () => {
  it('an await on work rifty does not count runs on, as on main: no 13', async () => {
    // A host timer: an unref'd timer's or a port message's stand-in.
    g.unseen = new Promise<void>((resolve) => setTimeout(resolve, 80));
    g.after = undefined;
    const run = entry('await globalThis.unseen; globalThis.after = true;');
    await drainProgramEntry(run, { capMs: 5_000 });
    expect(g.after).toBe(true);
    expect(ending()).toEqual(['', undefined]);
    expect(activeRefs()).toBe(0);
  });

  it('an import() still suspended after its importer ended holds the drain, as on main', async () => {
    const run = entry(`import('./d.mjs');`, { '/work/d.mjs': 'await new Promise(() => {});' });
    await expect(drainProgramEntry(run, { capMs: 50 })).rejects.toThrow(/drain cap/);
    expect(activeRefs()).toBe(1);
    // The next run on the realm starts without it.
    forgetEvaluations();
    expect(activeRefs()).toBe(0);
  });
});
