import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { connect } from 'node:net';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-expect-error plain .mjs module without type declarations
import { PARALLEL, runChecks } from './pr-check.mjs';
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-expect-error plain .mjs module without type declarations
import {
  SLOT_PREFIX,
  STAGE_PEAK_GIB,
  TSC_CONCURRENCY,
  acquireSlot,
  slotCount,
} from './static-slot.mjs';

type Slot = { release: () => void; bounded: boolean; waitedMs: number };
const GIB = 2 ** 30;
const MODULE = fileURLToPath(new URL('./static-slot.mjs', import.meta.url));
// One prefix per test: the slots are machine-wide, a real push must not meet these.
const prefix = (name: string) => `rifty-static-slot-test-${process.pid}-${name}`;

/** A log sink and a promise for its first line matching `re`. */
function logWatch() {
  const lines: string[] = [];
  const waits: { re: RegExp; resolve: (l: string) => void }[] = [];
  const log = (line: string) => {
    lines.push(line);
    for (const w of waits.filter((x) => x.re.test(line))) w.resolve(line);
  };
  const until = (re: RegExp) =>
    new Promise<string>((resolve) => {
      const hit = lines.find((l) => re.test(l));
      if (hit) resolve(hit);
      else waits.push({ re, resolve });
    });
  return { log, lines, until };
}

describe('static-stage slots: K stages degrade to waiting', () => {
  it('sizes slots by the smaller of memory beside the reserve and cores per stage', () => {
    expect(slotCount(27.4 * GIB, 20)).toBe(2); // this WSL machine: memory 2, cores 2
    expect(slotCount(16 * GIB, 4)).toBe(1); // CI runner: nothing waits
    expect(slotCount(16 * GIB, 32)).toBe(1); // memory-bound
    expect(slotCount(64 * GIB, 20)).toBe(2); // core-bound: memory alone says 8
    expect(slotCount(64 * GIB, 96)).toBe(8);
    expect(slotCount(27.7 * GIB, 40)).toBe(2); // RESERVE_GIB 8 exactly: 6 would give 3
    expect(slotCount(4 * GIB, 2)).toBe(1); // never zero: a small machine still pushes, one at a time
  });

  it('every branch listens on one slot name: older branches and this one count together', () => {
    expect(SLOT_PREFIX).toBe('rifty-pr-check-static');
  });

  it('the stage runs at the parallelism its measured peak holds for', () => {
    // STAGE_PEAK_GIB was measured at these caps; `pnpm -r --parallel` (19 tsc) peaked at 11.8 GiB.
    const root = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
    const typecheck: string = root.scripts.typecheck;
    expect(typecheck).not.toMatch(/--parallel\b/);
    const n = Number(/--workspace-concurrency[= ](\d+)\b/.exec(typecheck)?.[1]);
    expect(n).toBeGreaterThan(0);
    expect(n).toBeLessThanOrEqual(TSC_CONCURRENCY);
    expect(PARALLEL.static).toBeLessThanOrEqual(4);
    expect(STAGE_PEAK_GIB).toBeGreaterThan(0);
  });

  it('count slots are taken; the next waits, names the holders, and takes a slot when one is released', async () => {
    const p = prefix('count');
    const a: Slot = await acquireSlot({ prefix: p, count: 2, log: () => {} });
    const b: Slot = await acquireSlot({ prefix: p, count: 2, log: () => {} });
    expect([a.bounded, b.bounded]).toEqual([true, true]);
    const w = logWatch();
    const third = acquireSlot({ prefix: p, count: 2, pollMs: 20, log: w.log }) as Promise<Slot>;
    const note = await w.until(/all 2 static-stage slots/);
    expect(note).toContain(`pid ${process.pid} in ${process.cwd()}`);
    b.release();
    const c = await third;
    expect(c.bounded).toBe(true);
    expect(await w.until(/took stage slot/)).toMatch(/slot 2\/2/);
    a.release();
    c.release();
  });

  /** A child process holding slot `${p}-0` alone, resolved once it holds. */
  async function childHolder(p: string) {
    const child = spawn(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `const { acquireSlot } = await import(${JSON.stringify(MODULE)});
         await acquireSlot({ prefix: ${JSON.stringify(p)}, count: 1, log: () => {} });
         console.log('held');
         setInterval(() => {}, 1 << 30);`,
      ],
      { stdio: ['ignore', 'pipe', 'inherit'] },
    );
    await new Promise<void>((resolve) =>
      child.stdout.on('data', (d) => String(d).includes('held') && resolve()),
    );
    return child;
  }

  it('a holder killed with SIGKILL frees its slot: the kernel closes it, no stale state', async () => {
    const p = prefix('sigkill');
    const child = await childHolder(p);
    const w = logWatch();
    const waiter = acquireSlot({ prefix: p, count: 1, pollMs: 20, log: w.log }) as Promise<Slot>;
    expect(await w.until(/all 1 static-stage slots/)).toContain(`pid ${child.pid} in `);
    child.kill('SIGKILL');
    const slot = await waiter;
    expect(slot.bounded).toBe(true);
    slot.release();
  });

  it('a waiter that leaves before the holder answers does not kill the holder (EPIPE)', async () => {
    const p = prefix('epipe');
    const child = await childHolder(p);
    child.kill('SIGSTOP'); // a busy holder: it answers only after the asker is gone
    for (let i = 0; i < 3; i++) {
      const s = connect(`\0${p}-0`);
      await new Promise((resolve) => s.on('connect', resolve));
      s.destroy();
    }
    child.kill('SIGCONT');
    // Accepted in order: the holder answers this ask only after writing to the 3 gone askers.
    const w = logWatch();
    const waiter = acquireSlot({ prefix: p, count: 1, pollMs: 20, log: w.log }) as Promise<Slot>;
    const first = await Promise.race([
      w.until(/all 1 static-stage slots/),
      waiter.then(() => 'took the slot: the holder died'),
    ]);
    expect(first).toContain(`pid ${child.pid} in `);
    child.kill('SIGKILL');
    (await waiter).release();
  });

  it('without a bound mechanism the stage runs unbounded and says so; it never refuses', async () => {
    const w = logWatch();
    const slot: Slot = await acquireSlot({
      prefix: prefix('darwin'),
      platform: 'darwin',
      log: w.log,
    });
    expect(slot.bounded).toBe(false);
    expect(w.lines.join('\n')).toMatch(/no machine-wide stage bound .*darwin.*running unbounded/);
    // listen failing other than EADDRINUSE (an abstract name over 107 bytes → EINVAL)
    const w2 = logWatch();
    const slot2: Slot = await acquireSlot({ prefix: 'x'.repeat(200), log: w2.log });
    expect(slot2.bounded).toBe(false);
    expect(w2.lines.join('\n')).toMatch(/listen: EINVAL.*running unbounded/);
  });
});

describe('pr:check holds a slot for exactly the static stage', () => {
  const ok = (name: string, stage: string) => ({
    name,
    stage,
    command: process.execPath,
    args: ['-e', ''],
  });
  const red = (name: string, stage: string) => ({
    ...ok(name, stage),
    args: ['-e', 'process.exit(1)'],
  });

  it('takes it before the first static lane, releases it before the build stage', async () => {
    const events: string[] = [];
    const { ok: green } = await runChecks(
      [ok('s1', 'static'), ok('s2', 'static'), ok('b1', 'build')],
      {
        parallel: { static: 2 },
        hold: {
          static: async () => {
            events.push('take');
            return () => events.push('release');
          },
        },
        onResult: (r: { name: string }) => events.push(r.name),
      },
    );
    expect(green).toBe(true);
    expect(events[0]).toBe('take');
    expect(events.slice(1, 3).sort()).toEqual(['s1', 's2']);
    expect(events.slice(3)).toEqual(['release', 'b1']);
  });

  it('a stage that throws still releases its slot', async () => {
    const events: string[] = [];
    const run = runChecks([ok('s1', 'static'), ok('b1', 'build')], {
      hold: { static: async () => () => events.push('release') },
      onResult: () => {
        throw new Error('boom');
      },
    });
    await expect(run).rejects.toThrow('boom');
    expect(events).toEqual(['release']);
  });

  it('a red static stage still releases its slot', async () => {
    const events: string[] = [];
    const { ok: green, notRun } = await runChecks([red('s1', 'static'), ok('b1', 'build')], {
      hold: {
        static: async () => () => events.push('release'),
      },
    });
    expect(green).toBe(false);
    expect(notRun).toEqual(['b1']);
    expect(events).toEqual(['release']);
  });
});
