/**
 * ADR-0594 faults: what may reach the natural ending of an ES module entry. A settled or
 * rejected evaluation is never reported as unsettled; host work the entry awaits holds the
 * drain past the await; the drain's cap counts from the entry's end. Mutants red each row.
 * Where rifty keeps main's hold: `entry-uncounted-hold`, `entry-shared-realm-hold`.
 */
import { MemoryFsSync } from '@riftydev/vfs/internal';
import { afterEach, describe, expect, it } from 'vitest';
import {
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

  // Declared (backlog runtime-js/esm-tla-marker-columns): the marker stays on the await's line.
  const frame = async (body: string): Promise<string | undefined> => {
    const g = globalThis as { frame?: string };
    g.frame = undefined;
    const head = "const at = () => new Error().stack.split('\\n')[2].trim();\n";
    await drainProgramEntry(entry(`${head}${body}`), { capMs: 5_000 });
    return g.frame;
  };

  it('a site marker moves no line: a frame on the next line is the one without the await', async () => {
    const marked = await frame('await null;\nglobalThis.frame = at();');
    expect(marked).toBe(await frame('void null;\nglobalThis.frame = at();'));
  });

  it('a frame on the await line after the keyword moves right by the marker', async () => {
    const marked = await frame('await 0; globalThis.frame = await at();');
    // `await ` against six spaces: the same column without a marker.
    const plain = await frame('void 0;  globalThis.frame =       at();');
    const column = (at?: string) => Number(/:(\d+)\)?$/.exec(at ?? '')?.[1]);
    expect(marked?.replace(/:\d+\)?$/, '')).toBe(plain?.replace(/:\d+\)?$/, ''));
    // The line's two markers before the call: `__tla(0,(0))` and `__tla(1,(`.
    expect(column(marked) - column(plain)).toBe('__tla(0,())__tla(1,('.length);
  });
});
