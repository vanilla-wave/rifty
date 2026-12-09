/**
 * ADR-0594 faults: what may reach the natural ending of an ES module entry. A settled or
 * rejected evaluation is never reported as unsettled; host work the entry awaits holds the
 * drain past the await; the drain's cap counts from the entry's end; a source rifty cannot
 * count makes a suspended evaluation hold, only while it is suspended. Mutants red each row.
 */
import { MemoryFsSync } from '@riftydev/vfs/internal';
import { afterEach, describe, expect, it } from 'vitest';
import {
  evaluationsPending,
  forgetEvaluations,
  markUncountedSource,
} from '../internal/esm-evaluations.ts';
import {
  activeRefs,
  drainProgramEntry,
  ref as keepaliveRef,
  unref as keepaliveUnref,
  resetKeepalive,
} from '../internal/event-loop-keepalive.ts';
import { createModuleLoader } from '../module-loader/loader.ts';
import { endUnsettledEntry, forgetEntryEvaluation } from './entry-unsettled-await.ts';
import { importNodeMain } from './node-entry-main.ts';
import zlib from './zlib.ts';

afterEach(() => {
  forgetEntryEvaluation();
  forgetEvaluations();
  resetKeepalive();
});

/** The natural ending's report over `exitCode` undefined: [stderr, status]. */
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

describe('the natural ending of an ES module entry', () => {
  it('a rejected evaluation is the run’s error, never an unsettled await', async () => {
    const run = entry(`await Promise.reject(new Error('boom'));`);
    await expect(drainProgramEntry(run, { capMs: 5_000 })).rejects.toThrow('boom');
    expect(ending()).toEqual(['', undefined]);
  });

  it('host work (zlib) completing after the drain began holds it; the entry then ends settled', async () => {
    const g = globalThis as { lateHostWork?: () => Promise<void> };
    g.lateHostWork = () => new Promise<void>((resolve) => zlib.gzip('x', () => resolve()));
    try {
      const run = entry('await globalThis.lateHostWork(); globalThis.after = true;');
      await drainProgramEntry(run, { capMs: 5_000 });
      expect((globalThis as { after?: boolean }).after).toBe(true);
      expect(ending()).toEqual(['', undefined]);
    } finally {
      g.lateHostWork = undefined;
      (globalThis as { after?: boolean }).after = undefined;
    }
  });

  it('an evaluation held past the cap by its host work is not a hang: the cap counts from its end', async () => {
    let release = (): void => {};
    keepaliveRef();
    const run = new Promise<void>((resolve) => {
      release = () => {
        keepaliveUnref();
        resolve();
      };
    });
    setTimeout(() => release(), 80);
    await expect(drainProgramEntry(run, { capMs: 20 })).resolves.toBeUndefined();
  });

  it('a stalled evaluation is reported once, then forgotten', async () => {
    const run = entry('await new Promise(() => {});');
    await drainProgramEntry(run, { capMs: 5_000 });
    const [stderr, code] = ending();
    expect(stderr).toMatch(
      /^Warning: Detected unsettled top-level await at file:\/\/\/work\/main\.mjs:1\n/,
    );
    expect(code).toBe(13);
    expect(ending()).toEqual(['', undefined]);
  });

  // A host timer stands in for a port message: rifty counts neither (ADR-0447 gap).
  const unseen = (ms: number) => {
    const g = globalThis as { unseen?: Promise<void>; mark?: () => void; after?: boolean };
    g.unseen = new Promise<void>((resolve) => setTimeout(resolve, ms));
    g.mark = markUncountedSource;
    g.after = undefined;
    return g;
  };

  it('a source made while the evaluation is suspended holds it until it settles, then nothing', async () => {
    const g = unseen(80);
    const run = entry(
      'await null; globalThis.mark(); await globalThis.unseen; globalThis.after = true;',
    );
    await drainProgramEntry(run, { capMs: 5_000 });
    expect(g.after).toBe(true);
    expect(ending()).toEqual(['', undefined]);
    expect(activeRefs()).toBe(0);
  });

  it('without such a source the same await is unsettled', async () => {
    const g = unseen(80);
    const run = entry('await globalThis.unseen; globalThis.after = true;');
    await drainProgramEntry(run, { capMs: 5_000 });
    expect(g.after).toBeUndefined();
    expect(ending()[1]).toBe(13);
  });

  it('an import() still suspended after its importer ended is pending evaluation work', async () => {
    const run = entry(`import('./d.mjs'); globalThis.after = true;`, {
      '/work/d.mjs': 'await new Promise(() => {});',
    });
    await drainProgramEntry(run, { capMs: 5_000 });
    expect(evaluationsPending()).toBe(true);
    forgetEvaluations();
    expect(evaluationsPending()).toBe(false);
  });
});
