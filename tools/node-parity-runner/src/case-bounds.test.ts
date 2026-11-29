import { readFileSync } from 'node:fs';
import { clearInterval as riftyClearInterval } from '@riftydev/runtime-js/builtins/timers';
import { describe, expect, it, vi } from 'vitest';
import {
  LONG_RUNNING_HANG_BOUND_MS,
  PhysicalWorkerClock,
  type PhysicalWorkerProgress,
  drainCapMs,
} from './case-bounds.ts';
import { runInRifty } from './run-in-rifty.ts';
import type { ParityCase } from './types.ts';

// The verdicts below are events; a run that is slow is slow and green. This
// test bound is only a hang guard no row reaches (traps.md
// wall-clock-assertion-under-load).
const HANG_GUARD_MS = 180_000;

function spawnCase(
  files: Readonly<Record<string, string>>,
  expectedPhysicalWorkers: number,
  code: string,
): ParityCase {
  return {
    kind: 'child-worker',
    expectedPhysicalWorkers,
    cwd: '/project',
    setup: {
      files: Object.fromEntries(Object.entries(files).map(([n, s]) => [`project/${n}`, s])),
    },
    code: `
      const { spawn } = require('node:child_process');
      const cwd = require('node:process').cwd();
      const run = (file) => new Promise((resolve) => {
        const child = spawn('node', [file], { cwd });
        let out = '';
        child.stdout.on('data', (chunk) => { out += chunk; });
        child.once('close', (code) => resolve(out + ':' + code));
      });
      ${code}
    `,
  };
}

// Six children of 2 s each: the case's run is ≥ 12 s, past the 10 s drain cap
// and the 10 s deadline below; every child makes its progress well inside both.
const SLOW_CHILDREN = 6;
const SLOW_CASE = spawnCase(
  { 'slow.js': "setTimeout(() => process.stdout.write('slept'), 2000);" },
  SLOW_CHILDREN,
  `(async () => { for (let i = 0; i < ${SLOW_CHILDREN}; i++) console.log(await run('slow.js')); })();`,
);

describe('PhysicalWorkerClock', () => {
  function clockAt(expected: number) {
    const time = { now: 100 };
    const beats: PhysicalWorkerProgress[] = [];
    const clock = new PhysicalWorkerClock(
      expected,
      (p) => beats.push(p),
      () => time.now,
    );
    return { time, beats, clock };
  }

  it('stands still while any constructed child is alive, overlapping ones included', () => {
    const { time, clock } = clockAt(2);
    expect(clock.parentClock()).toBe(100);
    time.now = 105;
    clock.constructed();
    time.now = 900;
    clock.constructed();
    expect(clock.parentClock()).toBe(105);
    time.now = 1_500;
    clock.exited();
    expect(clock.parentClock()).toBe(105);
    time.now = 4_000;
    clock.exited();
    time.now = 4_030;
    expect(clock.parentClock()).toBe(135);
  });

  it('counts a child constructed after every earlier one exited (a late fork)', () => {
    const { time, clock } = clockAt(2);
    clock.constructed();
    time.now = 600;
    clock.exited();
    time.now = 900;
    expect(clock.parentClock()).toBe(400);
    clock.constructed();
    time.now = 20_000;
    expect(clock.parentClock()).toBe(400);
  });

  it('beats on the declared constructions and exits only, never past them', () => {
    const { beats, clock } = clockAt(1);
    clock.constructed();
    clock.exited();
    clock.constructed();
    clock.exited();
    clock.constructed();
    expect(beats).toEqual([
      { constructed: 1, exited: 0, expected: 1 },
      { constructed: 1, exited: 1, expected: 1 },
    ]);
    expect(clock.progress()).toEqual({ constructed: 3, exited: 2, expected: 1 });
  });

  it('refuses an exit without a construction', () => {
    expect(() => clockAt(1).clock.exited()).toThrow(
      'physical Worker exited without a construction',
    );
  });
});

describe('physical-worker case: children are the work, the drain is the parent', () => {
  it(
    'stays green when its children together outlast the drain cap and the case deadline',
    async () => {
      await expect(runInRifty(SLOW_CASE, { caseTimeoutMs: 10_000 })).resolves.toBe(
        'slept:0\n'.repeat(SLOW_CHILDREN),
      );
    },
    HANG_GUARD_MS,
  );

  it(
    'still awaits a child forked from a timer after the first child exited',
    async () => {
      const stdout = await runInRifty(
        spawnCase(
          { 'quick.js': "process.stdout.write('q');" },
          2,
          `
          run('quick.js').then((first) => {
            console.log(first);
            setTimeout(() => run('quick.js').then((second) => console.log('late', second)), 300);
          });
        `,
        ),
      );
      expect(stdout).toBe('q:0\nlate q:0\n');
    },
    HANG_GUARD_MS,
  );

  it(
    'fails loudly when the guest constructs one more child than the case declares',
    async () => {
      await expect(
        runInRifty(
          spawnCase(
            { 'quick.js': "process.stdout.write('q');" },
            1,
            "(async () => { console.log(await run('quick.js')); console.log(await run('quick.js')); })();",
          ),
        ),
      ).rejects.toThrow(/expected 1 typed-bootstrap Workers.*constructed 2, initialized 2/);
    },
    HANG_GUARD_MS,
  );

  // Stall-injected REDs: each bound still catches its hang.
  it(
    'reds at the drain cap on a handle the parent leaks after its last child exited',
    async () => {
      await expect(
        runInRifty(
          spawnCase(
            { 'quick.js': "process.stdout.write('q');" },
            1,
            "run('quick.js').then((out) => { console.log(out); setInterval(() => {}, 1000); });",
          ),
        ),
      ).rejects.toThrow(/keepalive drain cap \(10000ms\).*\(1 active ref\(s\)\)/);
    },
    HANG_GUARD_MS,
  );

  it(
    'reds at the case deadline on a child that never exits',
    async () => {
      await expect(
        runInRifty(
          spawnCase(
            { 'hang.js': 'setInterval(() => {}, 1000);' },
            1,
            "run('hang.js').then(console.log);",
          ),
          { caseTimeoutMs: 3_000 },
        ),
      ).rejects.toThrow(
        'rifty parity case timed out after 3000ms without physical Worker progress (constructed 1, exited 0, expected 1)',
      );
    },
    HANG_GUARD_MS,
  );

  it(
    'reds at the case deadline on a guest that forks without end: only declared children are progress',
    async () => {
      await expect(
        runInRifty(
          spawnCase(
            { 'quick.js': "process.stdout.write('q');" },
            1,
            "const loop = () => run('quick.js').then(loop); loop();",
          ),
          { caseTimeoutMs: 3_000 },
        ),
      ).rejects.toThrow(
        /^rifty parity case timed out after 3000ms without physical Worker progress \(constructed (?:[2-9]|[1-9]\d+), exited [1-9]\d*, expected 1\)$/,
      );
    },
    HANG_GUARD_MS,
  );
});

// PR #496's programs (fixtures/long-running/README.md): seconds of their own timed rows.
const LONG_RUNNING = new URL('../fixtures/long-running/', import.meta.url);
const PROGRAMS = [
  ['g-child-stdio', 'cjs'],
  ['g-http', 'http'],
  ['g-net-server', 'http'],
] as const;
function program(id: string, kind: 'cjs' | 'http', longRunning?: true): ParityCase {
  const code = readFileSync(new URL(`${id}.cjs`, LONG_RUNNING), 'utf8');
  return { kind, cwd: '/app', stdin: [], code, ...(longRunning ? { longRunning } : {}) };
}

describe('in-realm case: a program that runs its own timed work declares longRunning', () => {
  it('refuses the mark on a physical-worker kind before running it', async () => {
    const physical: ParityCase = {
      kind: 'child-worker',
      expectedPhysicalWorkers: 1,
      longRunning: true,
      code: "throw new Error('ran');",
    };
    expect(() => drainCapMs(physical)).toThrow(
      'ParityCase.longRunning is for in-realm kinds; a physical-worker case is judged by its children',
    );
    await expect(runInRifty(physical)).rejects.toThrow('ParityCase.longRunning is for in-realm');
  });

  for (const [id, kind] of PROGRAMS) {
    it(
      `${id}: unmarked, its own timed rows red at the 1 s cap`,
      async () => {
        await expect(runInRifty(program(id, kind))).rejects.toThrow(
          /^child realm exceeded keepalive drain cap \(1000ms\)/,
        );
      },
      HANG_GUARD_MS,
    );
    it(
      `${id}: longRunning, runs to its own tail`,
      async () => {
        const stdout = await runInRifty(program(id, kind, true));
        expect(stdout.trimEnd().split('\n').at(-1)).toBe('tail => done');
      },
      HANG_GUARD_MS,
    );
  }

  // Stall-injected REDs: a leaked do-nothing interval never ends; each bound still catches it.
  const LEAK =
    "globalThis.__riftyCaseBoundsLeak = setInterval(() => {}, 1000); console.log('leaked');";
  async function leakRejection(c: ParityCase): Promise<unknown> {
    const g = globalThis as { __riftyCaseBoundsLeak?: unknown };
    try {
      return await runInRifty(c).then(
        () => null,
        (error: unknown) => error,
      );
    } finally {
      riftyClearInterval(g.__riftyCaseBoundsLeak);
      Reflect.deleteProperty(g, '__riftyCaseBoundsLeak');
    }
  }

  it('a default case reds at the 1 s cap on a leaked interval', async () => {
    expect(String(await leakRejection({ code: LEAK }))).toBe(
      'Error: child realm exceeded keepalive drain cap (1000ms) — suspected hang or leaked handle (1 active ref(s))',
    );
  });

  it('a longRunning case reds at the fixed bound on a leaked interval (injected clock)', async () => {
    // `performance.now` is `awaitDrain`'s clock; each read here advances it 1 s.
    let t = 0;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => {
      t += 1_000;
      return t;
    });
    try {
      expect(String(await leakRejection({ code: LEAK, longRunning: true }))).toBe(
        `Error: child realm exceeded keepalive drain cap (${LONG_RUNNING_HANG_BOUND_MS}ms) — suspected hang or leaked handle (1 active ref(s))`,
      );
    } finally {
      clock.mockRestore();
    }
  });

  it(
    'polls the drain on the host timer: a guest clearing timers by number cannot cancel it',
    async () => {
      await expect(
        runInRifty(
          {
            stdin: [],
            code: "setTimeout(() => { console.log('swept'); for (let i = 0; i < 10_000; i++) clearTimeout(i); }, 20);",
          },
          { caseTimeoutMs: 10_000 },
        ),
      ).resolves.toBe('swept\n');
    },
    HANG_GUARD_MS,
  );
});
