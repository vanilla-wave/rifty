import { BroadcastChannel } from 'node:worker_threads';
import { clearInterval as riftyClearInterval } from '@riftydev/runtime-js/builtins/timers';
import { describe, expect, it, vi } from 'vitest';
import { CaseDeadline, PhysicalWorkerClock, type PhysicalWorkerProgress } from './case-bounds.ts';
import { runInRifty } from './run-in-rifty.ts';
import type { ParityCase } from './types.ts';

// A hang guard no row reaches (traps.md wall-clock-assertion-under-load). Real-child rows
// take the runner's default 30 s deadline; measured at load ~58: ~15 s per child, start-up
// included. Deadline arithmetic is `CaseDeadline`'s rows.
const HANG_GUARD_MS = 180_000;
// The six 5 s children of the green row plus a Worker start each (~15 s under load).
const SLOW_CHILDREN_GUARD_MS = 300_000;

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

// Six children of 5 s each: the case's run is ≥ 30 s plus start-ups, past the 10 s drain cap
// and the 30 s deadline it started with.
const SLOW_CHILDREN = 6;
const SLOW_CASE = spawnCase(
  { 'slow.js': "setTimeout(() => process.stdout.write('slept'), 5000);" },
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

describe('CaseDeadline', () => {
  it('expires only after its length without a declared child event, naming the last one', () => {
    vi.useFakeTimers();
    try {
      const expired: string[] = [];
      const deadline = new CaseDeadline(
        1_000,
        (e) => expired.push(e.message),
        setTimeout,
        clearTimeout,
      );
      for (let exited = 0; exited < 5; exited++) {
        vi.advanceTimersByTime(999);
        deadline.progress({ constructed: exited + 1, exited, expected: 5 });
      }
      vi.advanceTimersByTime(999);
      expect(expired).toEqual([]);
      vi.advanceTimersByTime(1);
      expect(expired).toEqual([
        'rifty parity case timed out after 1000ms; last declared physical Worker progress: constructed 5, exited 4, expected 5',
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('expires without any event, and not once cleared', () => {
    vi.useFakeTimers();
    try {
      const expired: string[] = [];
      new CaseDeadline(1_000, (e) => expired.push(e.message), setTimeout, clearTimeout);
      new CaseDeadline(500, (e) => expired.push(e.message), setTimeout, clearTimeout).clear();
      vi.advanceTimersByTime(5_000);
      expect(expired).toEqual(['rifty parity case timed out after 1000ms']);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('physical-worker case: children are the work, the drain is the parent', () => {
  it(
    'stays green when its children together outlast the drain cap and the case deadline',
    async () => {
      await expect(runInRifty(SLOW_CASE)).resolves.toBe('slept:0\n'.repeat(SLOW_CHILDREN));
    },
    SLOW_CHILDREN_GUARD_MS,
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

  it('refuses createMessageChannel (in-realm, no deadline) before running the case', async () => {
    // Read before anything is installed.
    const setup = vi.fn(() => undefined);
    const c: ParityCase = {
      ...spawnCase({ 'hang.js': 'setInterval(() => {}, 1000);' }, 1, "run('hang.js');"),
      get setup() {
        return setup();
      },
    };
    await expect(
      runInRifty(c, { createMessageChannel: () => new MessageChannel() }),
    ).rejects.toThrow('createMessageChannel is refused on a physical Worker case');
    expect(setup).not.toHaveBeenCalled();
  });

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

  it.concurrent(
    'reds at the case deadline on a child that never exits',
    async () => {
      await expect(
        runInRifty(
          spawnCase(
            { 'hang.js': 'setInterval(() => {}, 1000);' },
            1,
            "run('hang.js').then(console.log);",
          ),
        ),
      ).rejects.toThrow(
        'rifty parity case timed out after 30000ms; last declared physical Worker progress: constructed 1, exited 0, expected 1',
      );
    },
    HANG_GUARD_MS,
  );

  it.concurrent(
    'reds at the case deadline on a guest that forks without end: only declared children are progress',
    async () => {
      const name = `rifty-case-bounds-forks-${Date.now()}-${Math.random()}`;
      const probe = new BroadcastChannel(name);
      let ended = 0;
      probe.onmessage = () => {
        ended += 1;
      };
      try {
        await expect(
          runInRifty(
            spawnCase(
              { 'quick.js': "process.stdout.write('q');" },
              1,
              `const probe = new BroadcastChannel(${JSON.stringify(name)});
               const loop = () => run('quick.js').then(() => { probe.postMessage('ended'); loop(); });
               loop();`,
            ),
          ),
        ).rejects.toThrow(
          /^rifty parity case timed out after 30000ms; last declared physical Worker progress: constructed \d+, exited 1, expected 1$/,
        );
        // The undeclared second child ended too: forks went on, not one hung child.
        expect(ended).toBeGreaterThanOrEqual(2);
      } finally {
        probe.close();
      }
    },
    HANG_GUARD_MS,
  );
});

describe('in-realm case', () => {
  it(
    'reds at the 1 s drain cap on a leaked interval',
    async () => {
      const g = globalThis as { __riftyCaseBoundsLeak?: unknown };
      try {
        await expect(
          runInRifty({ code: 'globalThis.__riftyCaseBoundsLeak = setInterval(() => {}, 1000);' }),
        ).rejects.toThrow(/keepalive drain cap \(1000ms\).*\(1 active ref\(s\)\)/);
      } finally {
        riftyClearInterval(g.__riftyCaseBoundsLeak);
        Reflect.deleteProperty(g, '__riftyCaseBoundsLeak');
      }
    },
    HANG_GUARD_MS,
  );
});
