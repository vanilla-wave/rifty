/**
 * ADR-0563 §4–§7: a culprit on a shared worker (memory in or out of its heap,
 * time, host-side floods) costs its neighbours nothing but delay; a worker lost
 * with no culprit reruns each call once, alone, inside its deadline. Each
 * scenario runs in its own cold consumer process, so 4 concurrent calls share
 * its one worker (pool.test.ts proves the packing).
 */
import { describe, expect, it } from 'vitest';
import { FRAMES, consumer } from './support.ts';

/** The acceptance carrier; RED was `it.fails` before the pool landed. */
const carrier = it;
/**
 * `consumer` body code: `printed(n)` resolves once the pool has read `n` output frames, over all its
 * workers (a guest that prints first is running; its print is on the consumer side).
 */
const PRINTED = `${FRAMES}
      const outputs = () => [...channels.values()].reduce((n, c) => n + c.frames.filter((f) => f.startsWith('output:')).length, 0);
      const printed = (n) => until(() => (outputs() >= n ? true : undefined));`;
const MANUAL_TIMER = new URL('./fixtures/manual-timer/manual.mjs', import.meta.url).href;
/**
 * `consumer` body code, before its first call: the workers it spawns hold each `setTimeout` of `ms`
 * until `fireTimers(pid)` (`watch`: run it as the real one, logged), and log each run of a
 * `setInterval` of `tick` ms (`fixtures/manual-timer`, through a wrapper of `process.execPath`);
 * `timers()` the log's lines, `count(line)` those equal to `line`.
 */
const manualTimers = (ms: number, { tick = 0, watch = false } = {}) => `
      const { existsSync, mkdtempSync, writeFileSync } = await import('node:fs');
      const timerDir = mkdtempSync((await import('node:os')).tmpdir() + '/manual-timer-');
      const timerLog = timerDir + '/log';
      writeFileSync(timerDir + '/node', '#!/bin/sh\\nexec "' + process.execPath + '" --import "${MANUAL_TIMER}?ms=${ms}&tick=${tick}&watch=${watch ? 1 : 0}&log=' + timerLog + '" "$@"\\n', { mode: 0o755 });
      process.execPath = timerDir + '/node';
      const timers = () => (existsSync(timerLog) ? readFileSync(timerLog, 'utf8').trim().split('\\n') : []);
      const count = (line) => timers().filter((l) => l === line).length;
      const fireTimers = (pid) => process.kill(pid, 'SIGWINCH');`;
/**
 * `consumer` body code, after `manualTimers`, before its first call: the consumer's own `setTimeout`
 * of `ms`, still the real one, logged the same way (the fixture `import()`ed here, `watch`);
 * `hostTimers()` its log's lines.
 */
const watchedHostTimers = (ms: number) => `
      const hostLog = timerDir + '/host-log';
      await import('${MANUAL_TIMER}?ms=${ms}&watch=1&log=' + hostLog);
      const hostTimers = () => (existsSync(hostLog) ? readFileSync(hostLog, 'utf8').trim().split('\\n') : []);`;
/** README §Security: «an isolate still running 1 s after termination retires its worker». */
const GRACE_MS = 1000;

interface Outcome {
  /** Workers once all 4 calls are placed (placement is synchronous): 1 = they share a worker. */
  shared: number;
  /** The shared worker's pid is gone 3 s after the last of its calls settled. */
  retired: boolean;
  culprit: Record<string, unknown> & { ms: number };
  neighbours: unknown[];
  next: unknown;
  /** A call placed after the culprit settled (`grace`: once past its worker's grace): its result, and whether a new worker took it. */
  probe: { result: unknown; newWorker: boolean };
  /** `grace`: the worker's and the consumer's logs of their 1 s timers when the probe was placed. */
  grace?: { worker: string[]; consumer: string[] };
  /** `retire` frames of the shared worker, read once the probe's result was out. */
  retires: number;
  /** Distinct workers seen while the culprit ran (`sampleWorkers` only). */
  workers?: number;
}

/**
 * 3 neighbours (b<i> at 3.5 s, `neighbourOptions`), then — once each printed a<i> — the culprit,
 * concurrently on one cold worker; a probe call once the culprit settled, while the neighbours still
 * run; then one more call. `grace` (a culprit its deadline cancelled): the probe waits until the
 * 1 s stuck grace ran — the real timers of the worker and of the consumer, logged by
 * `fixtures/manual-timer` (watch) — `'unwound'`: past the culprit's `gone` and the worker's run,
 * `'stuck'`: past both runs and the worker's `retire` frame.
 */
async function withNeighbours(
  culprit: string,
  options: string,
  neighbourOptions = '{}',
  {
    count = 3,
    harnessMs = 90_000,
    sampleWorkers = false,
    grace = undefined as 'unwound' | 'stuck' | undefined,
  } = {},
): Promise<Outcome> {
  const { value } = await consumer(
    `${PRINTED}
     ${grace === undefined ? '' : manualTimers(GRACE_MS, { watch: true }) + watchedHostTimers(GRACE_MS)}
     const neighbours = Array.from({ length: ${count} }, (_, i) =>
       settle(runCode("console.log('a" + i + "'); setTimeout(() => console.log('b" + i + "'), 3500)", ${neighbourOptions})));
     await printed(${count});
     const t0 = now();
     const running = settle(runCode(${JSON.stringify(culprit)}, ${options}));
     const pids = children();
     const seen = new Set(pids);
     const sampler = ${sampleWorkers} ? setInterval(() => children().forEach((p) => seen.add(p)), 100) : undefined;
     const culprit = await running;
     const ms = now() - t0;
     clearInterval(sampler);
     ${
       grace === undefined
         ? ''
         : // The worker's grace is armed as it reads the culprit's cancel, the consumer's at the
           // deadline; each logs 'ran' after it ran. An unwound culprit's 'gone' (the first: the
           // neighbours still run) clears the consumer's.
           `await until(() => (${
             grace === 'unwound'
               ? "frames().some((f) => f.startsWith('gone:')) && timers().includes('ran')"
               : "timers().includes('ran') && hostTimers().includes('ran') && frames().includes('retire:0')"
           } ? true : undefined));
            const graceLog = { worker: timers(), consumer: hostTimers() };`
     }
     const probing = settle(runCode("console.log('p')"));
     const newWorker = children().some((p) => !pids.includes(p));
     const probe = { result: await probing, newWorker };
     // A retire the grace sent precedes the probe's frames on that channel.
     const retires = frames().filter((f) => f === 'retire:0').length;
     const results = await Promise.all(neighbours);
     const retired = await waitFor(() => (children().includes(pids[0]) ? undefined : true), 3000).catch(() => false);
     out({ shared: pids.length, retired, probe, retires, ${grace === undefined ? '' : 'grace: graceLog, '}culprit: { ...culprit, ms }, neighbours: results, next: await settle(runCode('console.log(6 * 7)')), ...(${sampleWorkers} ? { workers: seen.size } : {}) });`,
    { timeoutMs: harnessMs },
  );
  const harness = (value as { harnessError?: string } | null)?.harnessError;
  if (harness !== undefined) throw new Error(`withNeighbours: ${harness}`);
  return value as Outcome;
}

const neighbour = (i: number) => ({ stdout: `a${i}\nb${i}\n`, stderr: '', exitCode: 0 });
const NEIGHBOURS = [0, 1, 2].map(neighbour);
const NEXT = { stdout: '42\n', stderr: '', exitCode: 0 };
/** The rejection a consumer can retry on: a call lost with its worker (manager decision F1). */
const LOST = 'ERR_ISOLATE_HOST_WORKER_LOST';
/** `runCode`'s largest `timeoutMs`: a deadline no scenario reaches. */
const MAX_TIMEOUT_MS = 2 ** 31 - 1;

describe('memory on a shared worker (ADR-0563 §5)', () => {
  carrier(
    'a catastrophic allocation is the culprit alone; neighbours get their own result once',
    async () => {
      const v = await withNeighbours(
        "console.log('big'); new Array(2 ** 28).fill(0)",
        '{ memoryLimitMb: 64, timeoutMs: 60000 }',
      );
      const { ms: _ms, ...culprit } = v.culprit;
      expect(culprit).toEqual({
        stdout: 'big\n',
        stderr: '',
        exitCode: null,
        termination: 'memory',
      });
      expect(v.shared).toBe(1);
      expect(v.neighbours).toEqual(NEIGHBOURS);
      expect(v.next).toEqual(NEXT);
    },
    120_000,
  );

  carrier(
    'heap growth past the limit is the culprit alone',
    async () => {
      const v = await withNeighbours(
        "console.log('grow'); const a = []; for (;;) a.push({ x: Math.random(), s: 'y'.repeat(100) })",
        '{ memoryLimitMb: 64, timeoutMs: 60000 }',
      );
      const { ms: _ms, ...culprit } = v.culprit;
      expect(culprit).toEqual({
        stdout: 'grow\n',
        stderr: '',
        exitCode: null,
        termination: 'memory',
      });
      expect(v.shared).toBe(1);
      expect(v.neighbours).toEqual(NEIGHBOURS);
      expect(v.next).toEqual(NEXT);
    },
    120_000,
  );
});

describe('time on a shared worker (ADR-0563 §4)', () => {
  carrier.each([
    ['a busy loop', "console.log('c'); for (;;) {}"],
    [
      'Atomics.wait forever',
      "console.log('c'); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0)",
    ],
    [
      'a builtin that ignores termination (default-comparator sort of 3e6 doubles)',
      "const a = Array.from({ length: 3e6 }, Math.random); console.log('c'); for (;;) a.sort()",
    ],
  ])(
    '%s: culprit timeout within timeoutMs + 1000 ms; neighbours exact',
    async (label, code) => {
      // Neighbours (b at 3.5 s) at 5000 ms: a rerun after the worker's loss (≥ 1.8 s)
      // could not finish in time, so they must finish where they are. Two of them:
      // the shared worker keeps a free slot for the probe unless it retires.
      // The probe waits for the real 1 s grace timers to have run (logged, never held).
      const stuck = label.startsWith('a builtin');
      const v = await withNeighbours(code, '{ timeoutMs: 1500 }', '{ timeoutMs: 5000 }', {
        count: 2,
        grace: stuck ? 'stuck' : 'unwound',
      });
      const { ms, ...culprit } = v.culprit;
      expect(culprit).toEqual({
        stdout: 'c\n',
        stderr: '',
        exitCode: null,
        termination: 'timeout',
      });
      // libuv fires timers on its cached loop time, up to ~1 ms behind performance.now().
      expect(ms).toBeGreaterThanOrEqual(1500 - 5);
      expect(ms).toBeLessThanOrEqual(1500 + 1000);
      expect(v.shared).toBe(1);
      expect(v.neighbours).toEqual(NEIGHBOURS.slice(0, 2));
      // A guest still running after termination retires its worker once the
      // neighbours are done (ADR-0563 §4); `next` cannot have landed there.
      expect(v.probe.result).toEqual({ stdout: 'p\n', stderr: '', exitCode: 0 });
      if (stuck) {
        // Retiring (stuck past 1000 ms; each side's grace armed once and run, the worker's sent
        // `retire`): no new call goes there, and it dies after its neighbours.
        expect(v.grace).toEqual({ worker: ['armed', 'ran'], consumer: ['armed', 'ran'] });
        expect(v.retires).toBe(1);
        expect(v.probe.newWorker).toBe(true);
        expect(v.retired).toBe(true);
      } else {
        // Stopped by termination: past the grace — the worker's (armed once, run) and the consumer's
        // (armed once, cleared by the culprit's `gone`) — its worker keeps serving.
        expect(v.grace).toEqual({ worker: ['armed', 'ran'], consumer: ['armed', 'cleared'] });
        expect(v.retires).toBe(0);
        expect(v.probe.newWorker).toBe(false);
      }
      expect(v.next).toEqual(NEXT);
    },
    120_000,
  );
});

describe('host-side floods change a neighbour only by delay (ADR-0563 §7)', () => {
  carrier.each([
    [
      'an output flood past a 1 KiB cap',
      "for (;;) process.stdout.write('x'.repeat(65536))",
      '{ timeoutMs: 2000, maxOutputBytes: 1024 }',
    ],
    [
      '20000 one-millisecond intervals',
      'for (let i = 0; i < 20000; i++) setInterval(() => {}, 1)',
      '{ timeoutMs: 3000 }',
    ],
  ])(
    '%s: the culprit ends, neighbours exact',
    async (_, code, options) => {
      const v = await withNeighbours(code, options);
      expect(v.culprit.exitCode).toBeNull();
      expect(['timeout', 'memory']).toContain(v.culprit.termination);
      expect(v.shared).toBe(1);
      expect(v.neighbours).toEqual(NEIGHBOURS);
      expect(v.next).toEqual(NEXT);
    },
    120_000,
  );
});

describe('a worker lost with no culprit (ADR-0563 §6)', () => {
  carrier('killed once: the call reruns on a new worker and resolves exactly once', async () => {
    const { value } = await consumer(`
      ${PRINTED}
      const call = settle(runCode("console.log('x'); setTimeout(() => console.log('y'), 5000)", { timeoutMs: 20000 }));
      const [first] = children();
      // Attempt 1's 'x' has reached the consumer: a pool keeping it shows 'x' twice.
      await printed(1);
      kill(first);
      const second = await waitFor(() => children().find((p) => p !== first), 5000);
      const result = await call;
      // The reruns' worker ends once they are settled: no idle process per loss.
      const ended = await waitFor(() => (children().includes(second) ? undefined : true), 3000).catch(() => false);
      out({ result, moved: first !== second, ended });`);
    expect(value).not.toHaveProperty('harnessError');
    expect(value).toEqual({
      result: { stdout: 'x\ny\n', stderr: '', exitCode: 0 },
      moved: true,
      ended: true,
    });
  });

  carrier('killed twice: the call rejects naming the signal, at once', async () => {
    const { value } = await consumer(`
      ${PRINTED}
      const call = settle(runCode("console.log('x'); setTimeout(() => console.log('y'), 5000)", { timeoutMs: 30000 }));
      const [first] = children();
      await printed(1);
      kill(first);
      const second = await waitFor(() => children().find((p) => p !== first), 5000);
      // Its rerun is running: it printed too.
      await printed(2);
      const t0 = now();
      kill(second);
      const result = await call;
      out({ result, ms: now() - t0, next: await settle(runCode('console.log(6 * 7)')) });`);
    expect(value).not.toHaveProperty('harnessError');
    const v = value as { result: { rejected?: string; code?: string }; ms: number; next: unknown };
    expect(v.result.rejected).toMatch(/isolate-host .*exited unexpectedly .*SIGKILL/);
    expect(v.result.code).toBe(LOST);
    expect(v.ms).toBeLessThan(1000);
    expect(v.next).toEqual(NEXT);
  });

  carrier(
    'a rerun that cannot finish inside its original deadline rejects naming the lost worker, at the deadline',
    async () => {
      const { value } = await consumer(`
      ${PRINTED}
      const t0 = now();
      // Its guest needs 3 s, its deadline is 4 s; lost 1.5 s in (its second print): its rerun cannot
      // finish inside what is left of the 4 s, it could inside a fresh 4 s.
      const call = settle(runCode("console.log('x'); setTimeout(() => console.log('y'), 1500); setTimeout(() => console.log('z'), 3000)", { timeoutMs: 4000 }));
      const [first] = children();
      await printed(2);
      kill(first);
      // The rerun is attempted (a new worker), not refused up front.
      await waitFor(() => children().find((p) => p !== first), 2000);
      const result = await call;
      out({ result, ms: now() - t0 });`);
      expect(value).not.toHaveProperty('harnessError');
      const v = value as { result: { rejected?: string; code?: string }; ms: number };
      expect(v.result.rejected).toMatch(/isolate-host .*exited unexpectedly .*SIGKILL/);
      expect(v.result.code).toBe(LOST);
      expect(v.ms).toBeGreaterThanOrEqual(4000 - 5);
      expect(v.ms).toBeLessThanOrEqual(4000 + 1000);
    },
  );

  carrier(
    "a fresh call is never placed with reruns: killing the reruns' worker rejects only them",
    async () => {
      const { value } = await consumer(`
      ${PRINTED}
      const suspect = settle(runCode("console.log('r'); setTimeout(() => console.log('s'), 4000)", { timeoutMs: 20000 }));
      const [first] = children();
      await printed(1);
      kill(first);
      const solo = await waitFor(() => children().find((p) => p !== first), 5000);
      // Its rerun runs on the solo.
      await printed(2);
      const fresh = settle(runCode("setTimeout(() => console.log('f'), 2000)", { timeoutMs: 20000 }));
      const workers = children().length;
      kill(solo);
      out({ suspect: await suspect, fresh: await fresh, workers });`);
      expect(value).not.toHaveProperty('harnessError');
      const v = value as { suspect: { code?: string }; fresh: unknown; workers: number };
      expect(v.workers).toBe(2);
      expect(v.suspect.code).toBe(LOST);
      expect(v.fresh).toEqual({ stdout: 'f\n', stderr: '', exitCode: 0 });
    },
  );

  carrier('each lost call reruns alone, never on a live worker with free slots', async () => {
    const { value } = await consumer(`
      ${PRINTED}
      const lost = [0, 1, 2, 3].map((i) => settle(runCode("console.log('r'); setTimeout(() => console.log('s" + i + "'), 5000)", { timeoutMs: 20000 })));
      const [first] = children();
      const other = settle(runCode("setTimeout(() => console.log('o'), 4000)", { timeoutMs: 20000 }));
      const second = children().find((p) => p !== first);
      // The four run on the first worker.
      await printed(4);
      kill(first);
      // Four solo workers, one per lost call; the live worker with 3 free slots takes none.
      const solos = await waitFor(() => { const s = children().filter((p) => p !== first && p !== second); return s.length === 4 ? s : undefined; }, 5000);
      // Each rerun runs on its solo.
      await printed(8);
      // A solo's loss is its own call's: the other three still resolve.
      kill(solos[0]);
      const results = await Promise.all(lost);
      out({ codes: results.map((r) => r.code ?? r.stdout), other: await other });`);
    expect(value).not.toHaveProperty('harnessError');
    const v = value as { codes: string[]; other: unknown };
    expect(v.codes.filter((c) => c === LOST)).toHaveLength(1);
    expect(v.codes.filter((c) => c !== LOST).sort()).toHaveLength(3);
    for (const c of v.codes) if (c !== LOST) expect(c).toMatch(/^r\ns[0-3]\n$/);
    expect(v.other).toEqual({ stdout: 'o\n', stderr: '', exitCode: 0 });
  });

  carrier(
    'a call placed as a second idle worker ends is not lost with it: it keeps its one rerun',
    async () => {
      const { value } = await consumer(`
      // W1 holds 4 calls that end last; W2 holds 1 that ends first. When W1 goes
      // idle it is the second idle worker and ends: the next call must not land there.
      ${PRINTED}
      const w1 = [0, 1, 2, 3].map(() => runCode("setTimeout(() => {}, 1200)"));
      await runCode("setTimeout(() => {}, 200)");
      const call = Promise.all(w1).then(() =>
        settle(runCode("console.log('n'); setTimeout(() => console.log('m'), 3000)", { timeoutMs: 20000 })));
      // It runs (it printed).
      await printed(1);
      // One loss for whatever runs it now: a call that already spent its rerun would reject.
      for (const pid of children()) kill(pid);
      out({ result: await call });`);
      expect(value).toEqual({ result: { stdout: 'n\nm\n', stderr: '', exitCode: 0 } });
    },
  );

  carrier('two calls sharing a killed worker both resolve exactly', async () => {
    const { value } = await consumer(`
      ${PRINTED}
      const calls = [0, 1].map((i) => settle(runCode("console.log('x" + i + "'); setTimeout(() => console.log('y'), 4000)")));
      const [first] = children();
      await printed(2);
      const shared = children().length;
      kill(first);
      // Each rerun alone, on a worker of its own.
      const sampler = sampleChildren();
      const results = await Promise.all(calls);
      out({ shared, rerunWorkers: sampler.stop(), results });`);
    expect(value).toEqual({
      shared: 1,
      rerunWorkers: 2,
      results: [0, 1].map((i) => ({ stdout: `x${i}\ny\n`, stderr: '', exitCode: 0 })),
    });
  });
});

describe('bounded worker memory (ADR-0563 §5)', () => {
  carrier(
    'a worker left holding a big call’s memory is recycled: it retires on its own read after the call and ends',
    async () => {
      const { value } = await consumer(`
      ${PRINTED}
      await runCode('1');
      const warm = children();
      const big = await runCode("const a = []; for (let i = 0; i < 8e6; i++) a.push({ i, s: 'k' + i }); console.log(a.length)", { memoryLimitMb: 1536, timeoutMs: 60000 });
      // It left ~620 MiB resident (linux-x64): the worker's own read after the call is over the line,
      // it sends retire and, no call on it, ends. No worker is kept warm. Not the 256 MiB idle line at
      // its value: an idle retire at a higher line stays green here (open, PR #633).
      await until(() => (frames().includes('retire:0') && !children().includes(warm[0]) ? true : undefined));
      out({ warm: warm.length, big, left: children(), next: await runCode('console.log(6 * 7)') });`);
      expect(value).toEqual({
        warm: 1,
        big: { stdout: '8000000\n', stderr: '', exitCode: 0 },
        left: [],
        next: NEXT,
      });
    },
    120_000,
  );
});

describe('guest memory outside the isolate heap: a solo rerun names the culprit (ADR-0563 §7, §5)', () => {
  // Neighbours at memoryLimitMb 64: the shared worker's ceiling is 256 + 3 × 256 MiB.
  const SMALL = '{ memoryLimitMb: 64 }';
  carrier.each([
    [
      'WebAssembly.Memory with written pages',
      // 10 MiB more every 10 ms: slow enough to be seen sharing its worker first.
      'const m = new WebAssembly.Memory({ initial: 1, maximum: 65536 }); let k = 0; const step = () => { if (k++ >= 400) return; m.grow(160); const u = new Uint8Array(m.buffer); for (let i = 0; i < u.length; i += 4096) u[i] = 1; setTimeout(step, 10) }; step()',
    ],
    [
      'a resizable ArrayBuffer with written pages',
      'const b = new ArrayBuffer(0, { maxByteLength: 2 ** 34 }); let k = 0; const step = () => { if (k++ >= 400) return; b.resize(k * (10 << 20)); const u = new Uint8Array(b); for (let i = 0; i < u.length; i += 4096) u[i] = 1; setTimeout(step, 10) }; step()',
    ],
    [
      'a growable SharedArrayBuffer with written pages',
      'const b = new SharedArrayBuffer(0, { maxByteLength: 2 ** 34 }); let k = 0; const step = () => { if (k++ >= 400) return; b.grow(k * (10 << 20)); const u = new Uint8Array(b); for (let i = 0; i < u.length; i += 4096) u[i] = 1; setTimeout(step, 10) }; step()',
    ],
    [
      'an Intl flood (ICU memory)',
      'const a = []; for (let i = 0; i < 1e6; i++) a.push(new Intl.DateTimeFormat("en", { timeZone: "UTC" }))',
    ],
  ])(
    '%s: the culprit gets memory, neighbours their own result once',
    async (_, code) => {
      const v = await withNeighbours(code, '{ memoryLimitMb: 64, timeoutMs: 60000 }', SMALL);
      const { ms: _ms, ...culprit } = v.culprit;
      expect(culprit).toEqual({ stdout: '', stderr: '', exitCode: null, termination: 'memory' });
      expect(v.shared).toBe(1);
      expect(v.neighbours).toEqual(NEIGHBOURS);
      expect(v.next).toEqual(NEXT);
    },
    180_000,
  );

  carrier(
    '262 000 one-millisecond intervals at memoryLimitMb 64: the culprit gets memory, neighbours exact',
    async () => {
      // Its own heap limit ends it (~256 B of guest heap per interval); the point is the
      // neighbours', not the path: the solo RSS path is pinned by the rows above.
      const v = await withNeighbours(
        'for (let i = 0; i < 262000; i++) setInterval(() => {}, 1)',
        // A loaded machine reaches the heap limit late: 60 s keeps the outcome its own.
        '{ memoryLimitMb: 64, timeoutMs: 60000 }',
        SMALL,
      );
      const { ms: _ms, ...culprit } = v.culprit;
      expect(culprit).toEqual({ stdout: '', stderr: '', exitCode: null, termination: 'memory' });
      expect(v.shared).toBe(1);
      expect(v.neighbours).toEqual(NEIGHBOURS);
      expect(v.next).toEqual(NEXT);
    },
    180_000,
  );

  carrier(
    'large code is read linearly: 8 MiB runs, 40 MiB ends on its own, a neighbour is untouched',
    async () => {
      const { value } = await consumer(`
      ${PRINTED}
      const neighbour = settle(runCode("console.log('m'); setTimeout(() => console.log('n'), 1500)"));
      await printed(1);
      const eight = await settle(runCode("console.log(1)//" + 'x'.repeat(8 << 20)));
      const forty = await settle(runCode("console.log(1)//" + 'x'.repeat(40 << 20)));
      out({ eight, forty: { exitCode: forty.exitCode, rejected: forty.rejected }, neighbour: await neighbour });`);
      expect(value).toEqual({
        eight: { stdout: '1\n', stderr: '', exitCode: 0 },
        // 40 MiB is the guest's own failure (EvalError past memoryLimit / 8, cause unverified:
        // backlog isolate-host-code-longer-than-memory-limit-eighth-evalerror), never a lost worker.
        forty: { exitCode: 1 },
        neighbour: { stdout: 'm\nn\n', stderr: '', exitCode: 0 },
      });
    },
    120_000,
  );
});

describe("attribution of a worker's RSS (ADR-0563 §5, §6)", () => {
  carrier(
    'a call alone on a shared worker is not blamed for its RSS: it reruns alone first',
    async () => {
      const { value } = await consumer(`
      const pids = new Set();
      const t = setInterval(() => { for (const p of children()) pids.add(p); }, 20);
      const r = await settle(runCode("const m = new WebAssembly.Memory({ initial: 1, maximum: 65536 }); let k = 0; const step = () => { if (k++ >= 400) return; m.grow(160); const u = new Uint8Array(m.buffer); for (let i = 0; i < u.length; i += 4096) u[i] = 1; setTimeout(step, 10) }; step()", { memoryLimitMb: 64, timeoutMs: 60000 }));
      clearInterval(t);
      out({ r, workers: pids.size });`);
      const v = value as { r: Record<string, unknown>; workers: number };
      expect(v.r).toEqual({ stdout: '', stderr: '', exitCode: null, termination: 'memory' });
      // Blame comes only from its solo: the shared worker it started on, then the solo.
      expect(v.workers).toBe(2);
    },
    120_000,
  );

  carrier(
    'the allowance resets when a worker goes idle: a big call does not lend its ceiling to the next',
    async () => {
      const { value } = await consumer(`
      await runCode('console.log(1)', { memoryLimitMb: 1024 });
      // Next call at once, on the same warm worker: its ceiling is its own 256 + 3 × 64 MiB.
      const r = await settle(runCode("const m = new WebAssembly.Memory({ initial: 1, maximum: 65536 }); let k = 0; const step = () => { if (k++ >= 70) return; m.grow(160); const u = new Uint8Array(m.buffer); for (let i = 0; i < u.length; i += 4096) u[i] = 1; setTimeout(step, 10) }; step(); setTimeout(() => console.log('grew'), 2000)", { memoryLimitMb: 64, timeoutMs: 60000 }));
      out({ r });`);
      expect(value).toEqual({
        r: { stdout: '', stderr: '', exitCode: null, termination: 'memory' },
      });
    },
    120_000,
  );
});

describe('a guest that never ends and churns host timers (ADR-0563 §7, §6)', () => {
  carrier(
    'intervals created and cleared in a loop: its own end (memory alone), neighbours exact',
    async () => {
      const v = await withNeighbours(
        'for (;;) { const t = []; for (let i = 0; i < 4096; i++) t.push(setInterval(() => {}, 1)); t.forEach(clearInterval) }',
        // Its memory grows slowly outside its heap: the shared worker is lost at its RSS
        // ceiling with no culprit, its solo rerun crosses its own and is `memory`. How late
        // the loss comes grows with the host's load, not with the pool; under F1 a rerun past
        // any finite deadline is LOST (compat ⚠️, pinned by the "rerun that cannot finish"
        // row), so no call here has one. Neighbours at 16 MiB keep the shared ceiling at
        // 256 + 3 × (64 + 3 × 16) = 592 MiB, not 1024: the same path, reached sooner.
        `{ memoryLimitMb: 64, timeoutMs: ${MAX_TIMEOUT_MS} }`,
        `{ memoryLimitMb: 16, timeoutMs: ${MAX_TIMEOUT_MS} }`,
        // A culprit that never ends reds at the harness bound, not at a deadline nobody
        // reaches. On the loaded stand (48 `yes`, load 4–320) the case took 28–85 s.
        { harnessMs: 240_000, sampleWorkers: true },
      );
      expect(v.culprit).toEqual({
        stdout: '',
        stderr: '',
        exitCode: null,
        termination: 'memory',
        ms: expect.any(Number),
      });
      // Its end came from a solo: the shared worker was lost, not the culprit blamed there.
      // (A neighbour still running at the loss reruns too, so more than 2 is possible.)
      expect(v.workers).toBeGreaterThanOrEqual(2);
      expect(v.shared).toBe(1);
      expect(v.neighbours).toEqual(NEIGHBOURS);
      expect(v.next).toEqual(NEXT);
    },
    250_000,
  );
});

describe('a mass loss costs at most a process per call (ADR-0563 §6)', () => {
  carrier(
    '8 calls on 2 workers, both killed: at most 8 rerun processes, every call exact',
    async () => {
      const { value } = await consumer(`
      ${PRINTED}
      const calls = Array.from({ length: 8 }, (_, i) => settle(runCode("console.log('a" + i + "'); setTimeout(() => console.log('b'), 3000)", { timeoutMs: 20000 })));
      const pair = children();
      await printed(8);
      const sampler = sampleChildren();
      for (const pid of pair) kill(pid);
      const results = await Promise.all(calls);
      out({ peak: sampler.stop(), results });`);
      const v = value as { peak: number; results: unknown[] };
      expect(v.results).toEqual(
        Array.from({ length: 8 }, (_, i) => ({ stdout: `a${i}\nb\n`, stderr: '', exitCode: 0 })),
      );
      expect(v.peak).toBeLessThanOrEqual(8);
    },
  );
});

describe('a failing spawn during a rerun never takes the consumer down (ADR-0563 §6)', () => {
  carrier(
    'spawn throws synchronously for the rerun: the call rejects LOST, the consumer lives',
    async () => {
      const { value, exitCode } = await consumer(`
      ${PRINTED}
      const call = settle(runCode("console.log('r'); setTimeout(() => console.log('y'), 3000)", { timeoutMs: 20000 }));
      const [first] = children();
      await printed(1);
      // A path with a NUL byte makes child_process.spawn throw synchronously (ERR_INVALID_ARG_VALUE).
      const execPath = process.execPath;
      process.execPath = execPath + '\\0';
      kill(first);
      const result = await call;
      process.execPath = execPath;
      out({ result, next: await settle(runCode('console.log(6 * 7)')) });`);
      expect(exitCode).toBe(0);
      const v = value as { result: { code?: string }; next: unknown };
      expect(v.result.code).toBe(LOST);
      expect(v.next).toEqual(NEXT);
    },
  );
  carrier('spawn fails asynchronously for the rerun (ENOENT): the call rejects LOST', async () => {
    const { value } = await consumer(`
      ${PRINTED}
      const call = settle(runCode("console.log('r'); setTimeout(() => console.log('y'), 3000)", { timeoutMs: 20000 }));
      const [first] = children();
      await printed(1);
      // A path that does not exist: spawn reports ENOENT through 'error', after it returned.
      const execPath = process.execPath;
      process.execPath = '/nonexistent/rifty-node';
      kill(first);
      const result = await call;
      process.execPath = execPath;
      out({ result });`);
    expect((value as { result: { code?: string } }).result.code).toBe(LOST);
  });
});

describe('slots and ceilings of a shared worker (ADR-0563 §1–2, §5)', () => {
  carrier(
    'a cancelled call still running keeps its slot: a 5th call starts another worker',
    async () => {
      const { value } = await consumer(`
      // 3 s: the array is built and the uninterruptible sort running at the deadline, even under load.
      const stuck = settle(runCode("const a = Array.from({ length: 3e6 }, Math.random); console.log('c'); for (;;) a.sort()", { timeoutMs: 3000 }));
      const three = [0, 1, 2].map(() => runCode("setTimeout(() => {}, 6000)", { timeoutMs: 20000 }));
      const culprit = await stuck;
      // Inside the 1 s grace: the stuck isolate is still on its worker.
      const before = children();
      const fifth = await runCode("console.log('5')");
      out({ culprit: culprit.stdout, before, during: children().length, fifth });
      await Promise.all(three);`);
      const v = value as { culprit: string; before: number[]; during: number; fifth: unknown };
      // Precondition: the sort had started, so its isolate is still running after the cancel.
      expect(v.culprit).toBe('c\n');
      expect(v.before).toHaveLength(1);
      expect(v.during).toBe(2);
      expect(v.fifth).toEqual({ stdout: '5\n', stderr: '', exitCode: 0 });
    },
  );

  carrier(
    'memory retained from finished calls never lands on the last call left on the worker',
    async () => {
      const { value } = await consumer(`
      ${manualTimers(6000, { tick: 25 })}
      // Three calls leave ~1.5 GiB of small-object heap resident when they end (macOS);
      // the fourth, at memoryLimitMb 64, is then alone on the worker with that RSS.
      const sampler = sampleChildren();
      const heavy = "const a = []; for (let i = 0; i < 8e6; i++) a.push({ i, s: 'k' + i }); console.log(a.length)";
      const calls = [0, 1, 2].map(() => settle(runCode(heavy, { memoryLimitMb: 1536, timeoutMs: 60000 })));
      // It waits on its own 6 s timer, held on this test's clock until the heavy calls ended.
      calls.push(settle(runCode("setTimeout(() => console.log('light'), 6000)", { memoryLimitMb: 64, timeoutMs: 60000 })));
      const [worker] = children();
      await Promise.all(calls.slice(0, 3));
      // Alone on the worker with what they left: its busy watchdog judges it, 8 samples (real RSS reads).
      const ticks = count('tick');
      await until(() => (count('tick') >= ticks + 8 ? true : undefined));
      const survived = children().includes(worker);
      await until(() => (count('armed') > 0 ? true : undefined));
      const armed = count('armed');
      fireTimers(worker);
      const results = await Promise.all(calls);
      out({ results, peak: sampler.stop(), survived, armed });`);
      expect(value).toEqual({
        results: [
          ...[0, 1, 2].map(() => ({ stdout: '8000000\n', stderr: '', exitCode: 0 })),
          { stdout: 'light\n', stderr: '', exitCode: 0 },
        ],
        peak: 1,
        survived: true,
        armed: 1,
      });
    },
    120_000,
  );

  carrier(
    'the RSS ceiling sums its calls: 4 calls each holding most of their own limit complete on their worker',
    async () => {
      const { value } = await consumer(`
      // 4 × 500 MiB resident at memoryLimitMb 600: over 256 + 3 × 600 (one call's
      // allowance), under 256 + 3 × 2400 (their sum). A ceiling of one call's
      // allowance would lose the worker and rerun all four alone.
      const sampler = sampleChildren();
      const code = "const b = new Uint8Array(500 << 20).fill(1); setTimeout(() => console.log(b[123]), 1500)";
      const results = await Promise.all([0, 1, 2, 3].map(() => settle(runCode(code, { memoryLimitMb: 600, timeoutMs: 30000 }))));
      out({ results, peak: sampler.stop() });`);
      expect(value).toEqual({
        results: [0, 1, 2, 3].map(() => ({ stdout: '1\n', stderr: '', exitCode: 0 })),
        peak: 1,
      });
    },
    120_000,
  );
});
