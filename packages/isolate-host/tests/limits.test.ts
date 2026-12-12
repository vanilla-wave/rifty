/**
 * I4 limits (goal isolate-host-run-code, scenario step 5): each overrun ends
 * the child, not this (consumer) process, with a distinct `termination`; the
 * output cap truncates and discards. Every case runs a real child + isolate.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runCode } from '../src/index.ts';
import { nodeEval, nodeRun } from './support.ts';

/** Max main-thread lag of this process while `work` runs. */
async function withLag<T>(work: () => Promise<T>): Promise<{ value: T; maxLagMs: number }> {
  let maxLagMs = 0;
  let last = performance.now();
  const tick = (): void => {
    const now = performance.now();
    maxLagMs = Math.max(maxLagMs, now - last - 10);
    last = now;
  };
  const timer = setInterval(tick, 10);
  try {
    const value = await work();
    tick(); // a block just before the settle has no later interval to see it
    return { value, maxLagMs };
  } finally {
    clearInterval(timer);
  }
}

afterEach(async () => {
  // The consumer keeps working after every overrun (worker lifetime: pool.test.ts, ADR-0563 §1).
  await expect(runCode('console.log(6 * 7)')).resolves.toEqual({
    stdout: '42\n',
    stderr: '',
    exitCode: 0,
  });
});

describe('runCode limits (I4)', () => {
  it('a synchronous busy loop is killed at the deadline without blocking the host', async () => {
    const started = Date.now();
    const { value, maxLagMs } = await withLag(() =>
      runCode("console.log('spin'); for (;;) {}", { timeoutMs: 1500 }),
    );
    expect(value).toEqual({ stdout: 'spin\n', stderr: '', exitCode: null, termination: 'timeout' });
    const overrunMs = Date.now() - started - 1500;
    expect(overrunMs).toBeGreaterThanOrEqual(-5);
    // README §API: every call settles within `timeoutMs` + 1 s.
    // physical: observed 8 ms, margin 125× (linux-x64, 30 runs at load average 29, 2026-12-06)
    expect(overrunMs).toBeLessThanOrEqual(1000);
    // A consumer blocked by the run is blocked for its length (≥ 1000 ms here).
    // physical: observed 16 ms, margin 15× (linux-x64, 20 cores under 40 busy shells, 2026-12-06)
    expect(maxLagMs).toBeLessThan(250);
  });

  it('a never-draining event loop is killed at the deadline', async () => {
    const started = Date.now();
    const { value, maxLagMs } = await withLag(() =>
      runCode("setInterval(() => {}, 50); console.log('armed')", { timeoutMs: 1000 }),
    );
    expect(value).toEqual({
      stdout: 'armed\n',
      stderr: '',
      exitCode: null,
      termination: 'timeout',
    });
    // libuv fires timers on its cached loop time, up to ~1 ms early by the wall clock.
    const overrunMs = Date.now() - started - 1000;
    expect(overrunMs).toBeGreaterThanOrEqual(-5);
    // README §API: every call settles within `timeoutMs` + 1 s.
    // physical: observed 8 ms, margin 125× (linux-x64, 30 runs at load average 29, 2026-12-06)
    expect(overrunMs).toBeLessThanOrEqual(1000);
    // physical: observed 16 ms, margin 15× (linux-x64, 20 cores under 40 busy shells, 2026-12-06)
    expect(maxLagMs).toBeLessThan(250);
  });

  it('isolate heap growth past memoryLimitMb ends with termination memory', async () => {
    const started = Date.now();
    const value = await runCode(
      "console.log('grow'); const a = []; for (;;) a.push({ x: Math.random(), s: 'y'.repeat(100) })",
      { memoryLimitMb: 64, timeoutMs: 60_000 },
    );
    expect(value).toEqual({ stdout: 'grow\n', stderr: '', exitCode: null, termination: 'memory' });
    expect(Date.now() - started).toBeLessThan(61_000);
  });

  it('memoryLimitMb is the heap limit: 2e6 small objects die at 128 MiB and complete at 512 MiB', async () => {
    const code =
      "const a = []; for (let i = 0; i < 2e6; i++) a.push({ i, s: 'k' + i }); console.log(a.length)";
    // 128 MiB is also isolated-vm's own default: the 512 MiB run proves the option reaches the isolate.
    await expect(runCode(code, { memoryLimitMb: 128, timeoutMs: 60_000 })).resolves.toEqual({
      stdout: '',
      stderr: '',
      exitCode: null,
      termination: 'memory',
    });
    await expect(runCode(code, { memoryLimitMb: 512, timeoutMs: 60_000 })).resolves.toEqual({
      stdout: '2000000\n',
      stderr: '',
      exitCode: 0,
    });
  }, 120_000);

  // README §API's floor (about 8 for runCode and exec) is watched by `scripts/measure-edges.mjs`.
  // At 8 MiB, the option's validated minimum, a trivial run fits from the V8 startup snapshot while
  // allocation past it still ends with `termination: 'memory'`.
  it('at memoryLimitMb 8, the least it takes, a trivial run fits and allocation past it ends with termination memory', async () => {
    expect(await runCode('console.log(1)', { memoryLimitMb: 8 })).toEqual({
      stdout: '1\n',
      stderr: '',
      exitCode: 0,
    });
    expect(
      await runCode('const a = []; for (let i = 0; i < 1e6; i++) a.push("x".repeat(64));', {
        memoryLimitMb: 8,
      }),
    ).toEqual({
      stdout: '',
      stderr: '',
      exitCode: null,
      termination: 'memory',
    });
  });

  it('a catastrophic allocation ends with termination memory', async () => {
    // Ends either by the isolate heap limit (peak ~260 MiB) or past the RSS watchdog's 448 MiB
    // ceiling, one sample late (isolated-vm lets it grow to ~1092 MiB before its fatal-OOM callback):
    // how far past the ceiling (S) is a measured edge, watched by `scripts/measure-edges.mjs`.
    // A watchdog that never kills reds the real rows of pool-faults.test.ts (guest memory outside
    // the isolate heap); here isolated-vm's own OOM would end it `memory` too.
    const value = await runCode("console.log('big'); new Array(2 ** 28).fill(0)", {
      memoryLimitMb: 64,
      timeoutMs: 60_000,
    });
    expect(value).toEqual({ stdout: 'big\n', stderr: '', exitCode: null, termination: 'memory' });
  }, 90_000);

  it('output past maxOutputBytes is truncated and the run continues to its own exit', async () => {
    const value = await runCode(
      "for (let i = 0; i < 300; i++) console.log('x'.repeat(999)); console.error('tail'); process.exitCode = 5",
      { maxOutputBytes: 100_000 },
    );
    expect(value.exitCode).toBe(5);
    expect(value.termination).toBeUndefined();
    expect(value.truncated).toBe(true);
    expect(value.stdout).toBe(`${'x'.repeat(999)}\n`.repeat(100));
    expect(value.stderr).toBe('');
  });

  // The consumer refuses an output frame past the cap or with no new bytes (protocol.test.ts,
  // 'output past the cap in two frames', 'output with no new bytes'): it holds at most the cap.
  it('a 1 GiB flood past the cap is discarded, not buffered, by its worker', async () => {
    const value = await runCode(
      "const s = 'z'.repeat(1 << 20); for (let i = 0; i < 1024; i++) process.stdout.write(s); console.error('end')",
      // memoryLimitMb 224 → worker RSS ceiling 928 MiB, 2.3 × the worker's peak through this run
      // (physical: 237–401 MiB VmHWM over 20 runs, linux-x64 at load average 40, 2026-12-06): a worker
      // keeping the flood (≥ 1140 MiB) is lost (ADR-0563 §5), and the call, rerun alone, ends
      // `memory`, not exit 0. The run takes 14–15 s there.
      { maxOutputBytes: 1 << 20, timeoutMs: 60_000, memoryLimitMb: 224 },
    );
    expect(value).toEqual({
      stdout: 'z'.repeat(1 << 20),
      stderr: '',
      exitCode: 0,
      truncated: true,
    });
  }, 90_000);

  it("empty writes count against nothing (1e6 × write('') at a 1 KiB cap)", async () => {
    const value = await runCode(
      "for (let i = 0; i < 1e6; i++) process.stdout.write(''); process.stdout.write('end')",
      { maxOutputBytes: 1024, timeoutMs: 120_000 },
    );
    expect(value).toEqual({ stdout: 'end', stderr: '', exitCode: 0 });
  }, 150_000);

  it('1e6 one-byte writes past a 512 KiB cap: the cap reaches the consumer, the rest is dropped', async () => {
    const value = await runCode(
      "for (let i = 0; i < 1e6; i++) process.stdout.write(i % 2 ? 'a' : 'b'); console.error('e')",
      { maxOutputBytes: 1 << 19, timeoutMs: 120_000 },
    );
    expect(value).toEqual({
      stdout: 'ba'.repeat(1 << 18),
      stderr: '',
      exitCode: 0,
      truncated: true,
    });
  }, 150_000);

  it('a flip to truncated with no new bytes still reaches the consumer', async () => {
    // Exactly the cap, then more: the later write adds no kept bytes, only the flip.
    const value = await runCode(
      "process.stdout.write('abcd'); setTimeout(() => process.stdout.write('e'), 20)",
      { maxOutputBytes: 4 },
    );
    expect(value).toEqual({ stdout: 'abcd', stderr: '', exitCode: 0, truncated: true });
  });

  it('truncation survives a timeout kill', async () => {
    const value = await runCode("process.stdout.write('x'.repeat(5000)); for (;;) {}", {
      maxOutputBytes: 100,
      timeoutMs: 1000,
    });
    expect(value).toEqual({
      stdout: 'x'.repeat(100),
      stderr: '',
      exitCode: null,
      termination: 'timeout',
      truncated: true,
    });
  });

  it('timeoutMs above the timer range is refused, not fired at once', async () => {
    await expect(runCode('1', { timeoutMs: 2 ** 31 })).rejects.toThrow(RangeError);
    await expect(runCode('1', { timeoutMs: 2 ** 31 - 1 })).resolves.toEqual({
      stdout: '',
      stderr: '',
      exitCode: 0,
    });
  });
});

describe('a refused timer keeps nothing alive (I4)', () => {
  it('2000 caught setTimeout(f, 1n) holding 80 KB each run in a 64 MiB heap, as in Node', async () => {
    // `after *= 1` throws before the timer exists: its callback (and what it
    // closes over) must not stay in the host's timer table.
    const code =
      "for (let i = 0; i < 2000; i++) { const big = new Array(1e4).fill(i); try { setTimeout(() => big, 1n) } catch {} } console.log('done')";
    const cwd = mkdtempSync(join(tmpdir(), 'isolate-host-oracle-'));
    try {
      const node = await nodeRun(['--max-old-space-size=64', '-e', code], { cwd, env: {} });
      expect({ stdout: node.stdout, code: node.status }).toEqual({ stdout: 'done\n', code: 0 });
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
    expect(await runCode(code, { memoryLimitMb: 64 })).toEqual({
      stdout: 'done\n',
      stderr: '',
      exitCode: 0,
    });
  });
});

describe("declared: the guest's call stack is deeper than Node's (compat ⚠️)", () => {
  // isolated-vm 7.0.2 limits the isolate's stack to its pool thread's whole stack, not V8's
  // (backlog distribution/isolate-host-guest-stack-depth-not-nodes). The direction only: a guest
  // as deep as Node reds it.
  it('a recursion until RangeError: the guest reaches more frames than live Node', async () => {
    const code = 'let d = 0; function f() { d++; f(); } try { f(); } catch {} console.log(d);';
    const node = await nodeEval(code);
    const guest = await runCode(code);
    expect([node.code, guest.exitCode]).toEqual([0, 0]);
    expect(Number(guest.stdout)).toBeGreaterThan(Number(node.stdout));
  });
});
