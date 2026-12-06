/**
 * ADR-0563 §5 admission: a worker's RSS ceiling counts from what it holds when it goes from
 * idle to busy, so a call is never killed (and rerun) for RSS a finished run left resident.
 * The case: the consumer places a call in a slot freed while the worker still ran another;
 * its request reaches the worker only after that run ended (at template scale a ~160 MB request
 * line is still in the pipe), so the worker admits it idle, holding the finished run's garbage.
 * Here the real worker (`dist/child.js`) is driven over its wire (`src/protocol.ts`) to fix
 * that order: the second request is written once the first run has left. What a run left resident
 * is supplied at the OS boundary (`fixtures/os-rss`); bytes the worker holds (a request or state
 * arriving) are real. Its watchdog samples on SIGUSR2 only, each read seen as the worker took it.
 */
import type { Writable } from 'node:stream';
import { afterEach, describe, expect, it } from 'vitest';
import { createSandbox } from '../src/index.ts';
import { KIND, rssCeilingBytes } from '../src/protocol.ts';
import { consumer, rssKb } from './support.ts';
import { MANUAL_CLOCK, MiB, Wire } from './wire.ts';

/** `mib` MiB of `x` into the request line being written. */
function writeMiB(wire: Wire, mib: number): void {
  const piece = 'x'.repeat(MiB);
  for (let i = 0; i < mib; i++) wire.write(piece);
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const rssBytes = (wire: Wire): number => (rssKb(wire.child.pid as number) ?? 0) * 1024;

const wires: Wire[] = [];
afterEach(() => {
  for (const w of wires.splice(0)) w.child.kill('SIGKILL');
});

/** A real worker whose RSS reads cross `fixtures/os-rss`, its watchdog sampling only on SIGUSR2. */
function osWorker(): Wire {
  const wire = new Wire(['--import', MANUAL_CLOCK], { os: true });
  wires.push(wire);
  return wire;
}
/** A call that prints `a`, then waits until cancelled. */
const WAITS = "console.log('a'); setTimeout(() => {}, 2 ** 30)";
const cancel = (wire: Wire, call: number): void =>
  wire.write(`${JSON.stringify({ type: 'cancel', call })}\n`);

/**
 * Call 1 (`memoryLimitMb` 1024) runs and ends with its worker reading 1 GiB over the OS's (supplied
 * before it starts: its end settles, then samples idle, on that read): what a
 * run can leave resident (a 96 MiB request's garbage measured ≥ 400 MiB RSS on linux-x64, for
 * seconds or less as GC goes). Supplied at the OS boundary (`fixtures/os-rss`): the worker's
 * judgement, not when its garbage goes, decides. Resolves once call 1 has left.
 */
async function afterALeftover(): Promise<Wire> {
  const wire = osWorker();
  await wire.supply(1024);
  wire.run(1, 'console.log(1)', 1024);
  await wire.left(1);
  return wire;
}

describe('the RSS ceiling counts from what the worker holds when it goes busy (ADR-0563 §5)', () => {
  it('a call admitted after the earlier run ended is not killed for the RSS that run left resident', async () => {
    const wire = await afterALeftover();
    expect(wire.trace()).toEqual(['output:1=1\n', 'exit:1=0', 'gone:1']);
    wire.run(2, WAITS, 64);
    await wire.until(KIND.output, 2);
    // The watchdog's read while call 2 runs is over call 2's own ceiling (256 + 3 × 64 MiB) by far.
    expect(await wire.sample()).toBeGreaterThan(2 * rssCeilingBytes([64]));
    cancel(wire, 2);
    await wire.left(2);
    expect({ trace: wire.trace().slice(3), exit: wire.exit }).toEqual({
      trace: ['output:2=a\n', 'exit:2=1', 'gone:2'],
      exit: undefined,
    });
  }, 60_000);

  it('on the real reading: output its consumer has not read, held by the worker as call 1 ends, does not kill the next call', async () => {
    const wire = osWorker();
    // The consumer stops reading frames: what call 1 prints stays queued in the worker, live until
    // read. Call 1 prints 768 MiB, 8 MiB a turn.
    const held = 768;
    wire.holdFrames();
    wire.write(
      `${JSON.stringify({ type: 'run', call: 1, code: `const s = new Uint8Array(${8 * MiB}).fill(120); let i = 0; const step = () => { if (i++ < ${held / 8}) { process.stdout.write(s); setImmediate(step) } }; step()`, memoryLimitMb: 1024, maxOutputBytes: (held + 1) * MiB })}\n`,
    );
    // Its end: the worker's first read (no sample before). Over 256 MiB it settles, stdin paused,
    // then samples idle; call 2's request is read after.
    await wire.read(1);
    wire.run(2, WAITS, 32);
    // Then call 3's line, all but its end: 16 MiB, past any socket buffer, so once the worker holds
    // all of it but what the pipe holds, call 2 was read whole and joined.
    wire.write('{"type":"run","call":3,"code":"console.log(3)//');
    writeMiB(wire, 16);
    await wire.flushed();
    // The watchdog's read while call 2 runs, those bytes still queued (≥ 768 + the worker's own):
    // over call 2's own ceiling (256 + 3 × 32 MiB) by 2 ×.
    expect(await wire.sample()).toBeGreaterThan(2 * rssCeilingBytes([32]));
    wire.write(`","memoryLimitMb":256,"maxOutputBytes":${MiB}}\n`);
    wire.releaseFrames();
    await wire.until(KIND.output, 2);
    cancel(wire, 2);
    await wire.left(2);
    await wire.left(3);
    const printed = wire.frames
      .filter((f) => f.kind === KIND.output && f.call === 1)
      .reduce((n, f) => n + f.payload.byteLength - 2, 0);
    expect({
      printed,
      trace: wire.trace((f) => !(f.kind === KIND.output && f.call === 1)).sort(),
      exit: wire.exit,
    }).toEqual({
      printed: held * MiB,
      trace: [
        'exit:1=0',
        'exit:2=1',
        'exit:3=0',
        'gone:1',
        'gone:2',
        'gone:3',
        'output:2=a\n',
        'output:3=3\n',
      ],
      exit: undefined,
    });
  }, 60_000);

  it('on that worker a call growing past its own allowance still loses the worker', async () => {
    const wire = await afterALeftover();
    expect(wire.trace()).toEqual(['output:1=1\n', 'exit:1=0', 'gone:1']);
    // 700 MiB of wasm pages, really touched, at memoryLimitMb 64: 3.6 × its allowance of 3 × 64 MiB.
    wire.run(
      2,
      "const m = new WebAssembly.Memory({ initial: 1, maximum: 65536 }); for (let k = 0; k < 70; k++) { m.grow(160); const u = new Uint8Array(m.buffer); for (let i = 0; i < u.length; i += 4096) u[i] = 1 } console.log('grew'); setTimeout(() => {}, 2 ** 30)",
      64,
    );
    await wire.until(KIND.output, 2);
    await wire.sample();
    await wire.left(2);
    // A shared worker blames nobody: no terminal frame, the worker killed itself.
    expect({ trace: wire.trace().slice(3), exit: wire.exit }).toEqual({
      trace: ['output:2=grew\n'],
      exit: { code: null, signal: 'SIGKILL' },
    });
  }, 60_000);
});

describe('a call pays for its own request, and only for it (ADR-0563 §5)', () => {
  it('a fresh worker is lost when a call’s own request alone passes that call’s ceiling', async () => {
    const wire = new Wire();
    wires.push(wire);
    // 384 MiB in a field the worker parses and keeps with the request (a `code` that size would
    // need an isolate of > 8 × it): the bytes are this call's, over its ceiling at memoryLimitMb
    // 32 (352 MiB). Counted from the RSS at its admission (request included) it would survive.
    wire.write('{"type":"run","call":1,"code":"setTimeout(() => console.log(1), 2000)","pad":"');
    writeMiB(wire, 384);
    wire.write(`","memoryLimitMb":32,"maxOutputBytes":${MiB}}\n`);
    await wire.left(1);
    expect({ trace: wire.trace(), exit: wire.exit }).toEqual({
      trace: [],
      exit: { code: null, signal: 'SIGKILL' },
    });
  }, 60_000);

  it('a request still arriving is no call’s: it does not lose its busy neighbour’s worker', async () => {
    const wire = osWorker();
    wire.run(1, WAITS, 16);
    await wire.until(KIND.output, 1);
    // Call 2's line, all but its end: 320 MiB of `code` held by the worker as a partial line.
    wire.write('{"type":"run","call":2,"code":"console.log(2)//');
    writeMiB(wire, 320);
    await wire.flushed();
    // The watchdog's read, with those bytes: over call 1's ceiling (256 + 3 × 16 MiB).
    expect(await wire.sample()).toBeGreaterThan(rssCeilingBytes([16]) + 64 * MiB);
    wire.write(`","memoryLimitMb":4096,"maxOutputBytes":${MiB}}\n`);
    await wire.left(2);
    cancel(wire, 1);
    await wire.left(1);
    expect({ trace: wire.trace(), exit: wire.exit }).toEqual({
      trace: ['output:1=a\n', 'output:2=2\n', 'exit:2=0', 'gone:2', 'exit:1=1', 'gone:1'],
      exit: undefined,
    });
  }, 90_000);
});

describe("a sandbox run's state still arriving is no call's (ADR-0563 §5)", () => {
  it('its bytes, held as read, do not lose its busy neighbour’s worker; whole, they are its own call’s', async () => {
    const wire = osWorker();
    wire.run(1, WAITS, 16);
    await wire.until(KIND.output, 1);
    // A 336 MiB state; all but its last MiB arrive and are held.
    const state = 336;
    const request = wire.sandbox(2, 4096, state * MiB);
    wire.write(request.bytes);
    const piece = new Uint8Array(MiB).fill(7);
    for (let i = 0; i < state - 1; i++) wire.write(piece);
    await wire.flushed();
    // The watchdog's read, with those bytes: over call 1's ceiling (256 + 3 × 16 MiB).
    const held = (await wire.sample()) ?? 0;
    expect(held).toBeGreaterThan(rssCeilingBytes([16]) + 64 * MiB);
    // The operator's bound (README §API): a live call at 16 (S ≈ 0: it waits) and Q, the bytes of
    // the request arriving. Without them its text would say 304 MiB here.
    expect(held).toBeLessThan(rssCeilingBytes([16]) + state * MiB);
    wire.write(piece);
    wire.write(request.line);
    await wire.left(2);
    cancel(wire, 1);
    await wire.left(1);
    // Not a snapshot: its restore is refused (no guest code ran); call 1 ran until cancelled.
    expect({ trace: wire.trace(), exit: wire.exit }).toEqual({
      trace: ['output:1=a\n', 'refused:2', 'exit:2=1', 'gone:2', 'exit:1=1', 'gone:1'],
      exit: undefined,
    });
  }, 90_000);

  it('a fresh worker is lost when a call’s own state alone passes that call’s ceiling', async () => {
    // The watchdog samples only on SIGUSR2: one in the idle wait, while 384 MiB of state are pending
    // (its base must not be them), one while the bundle still compiles, before any restore.
    const wire = new Wire(['--import', MANUAL_CLOCK]);
    wires.push(wire);
    const sample = (): void => {
      process.kill(wire.child.pid as number, 'SIGUSR2');
    };
    const state = 384;
    const request = wire.sandbox(1, 32, state * MiB);
    wire.write(request.bytes);
    const piece = new Uint8Array(MiB).fill(7);
    for (let i = 0; i < state; i++) wire.write(piece);
    const end = Date.now() + 20_000;
    while (rssBytes(wire) < state * MiB && Date.now() < end) await sleep(20);
    sample();
    await sleep(100);
    wire.write(request.line);
    await sleep(40);
    sample();
    await wire.left(1);
    // Its ceiling is 256 + 3 × 32 MiB, its state 384; a base of what was pending would let it run on
    // to a refused restore.
    expect({ trace: wire.trace(), exit: wire.exit }).toEqual({
      trace: [],
      exit: { code: null, signal: 'SIGKILL' },
    });
  }, 60_000);
});

describe('what a worker holds of a state still arriving is its bytes and nothing else (ADR-0563 §5)', () => {
  it('300 MiB of a state held by an idle worker: its RSS is those bytes over what it held before, not the read buffers they came in', async () => {
    const wire = new Wire();
    wires.push(wire);
    await sleep(1500);
    const before = rssBytes(wire);
    const state = 301;
    wire.write(wire.sandbox(1, 1024, state * MiB).bytes);
    const piece = new Uint8Array(MiB).fill(7);
    for (let i = 0; i < state - 1; i++) wire.write(piece);
    const end = Date.now() + 20_000;
    while (rssBytes(wire) < before + (state - 1) * MiB && Date.now() < end) await sleep(20);
    await sleep(500);
    // Only its bytes are pending (they are no call's): a byte beside them counts against whoever runs here.
    const beside = rssBytes(wire) - before - (state - 1) * MiB;
    expect(beside).toBeGreaterThan(-8 * MiB);
    expect(beside).toBeLessThan(24 * MiB);
  }, 60_000);
});

describe('what one request line costs its worker while it is parsed (README §API, Q)', () => {
  /** A `cancel` line of `mib` MiB: parsed, then nothing runs. The worker's peak RSS over what it held before, per line byte. */
  async function cost(pad: string): Promise<number> {
    const wire = new Wire();
    wires.push(wire);
    await sleep(1200);
    const base = rssBytes(wire);
    const line = `${JSON.stringify({ type: 'cancel', call: 99, pad })}\n`;
    wire.write(line);
    let peak = base;
    const end = Date.now() + 6000;
    while (Date.now() < end) {
      peak = Math.max(peak, rssBytes(wire));
      await sleep(1);
    }
    return (peak - base) / Buffer.byteLength(line);
  }

  it('a line with one character above U+00FF is decoded at two bytes a character: more than 5 ×, an ASCII one less', async () => {
    const mib = 48;
    expect(await cost(`${'x'.repeat(mib * MiB)}中`)).toBeGreaterThan(5);
    expect(await cost('x'.repeat(mib * MiB))).toBeLessThan(5);
  }, 60_000);
});

describe('a request cut by the end of stdin (its consumer gone)', () => {
  it("a sandbox run whose state's bytes stop midway never runs: no frame, the worker ends", async () => {
    const sb = await createSandbox();
    await sb.writeFile('a.js', "console.log('ran')");
    const state = await sb.snapshot();
    await sb.destroy();
    const request = new Wire();
    wires.push(request);
    const { bytes, line } = request.sandbox(1, 128, state.byteLength);
    // Whole, the same request runs: the cut alone is what stops it.
    const whole = request;
    whole.write(bytes);
    whole.write(state);
    whole.write(line);
    await whole.left(1);
    expect(whole.trace()).toEqual([
      'output:1=ran\n',
      expect.stringMatching(/^state:1$/),
      'exit:1=0',
      'gone:1',
    ]);
    const cut = new Wire();
    wires.push(cut);
    cut.write(bytes);
    cut.write(state.subarray(0, state.byteLength - 1));
    await sleep(500);
    (cut.child.stdin as Writable).end();
    await cut.left(1);
    expect({ trace: cut.trace(), exit: cut.exit }).toEqual({
      trace: [],
      exit: { code: null, signal: 'SIGKILL' },
    });
  });
});

describe('the allowance counts a call as it joins (ADR-0563 §5)', () => {
  it('a call that starts and ends between two watchdog samples still raised it', async () => {
    const wire = osWorker();
    wire.run(1, WAITS, 16);
    await wire.until(KIND.output, 1);
    await wire.sample();
    // Call 2 joins and leaves with no sample in between.
    wire.run(2, 'console.log(2)', 1024);
    await wire.left(2);
    // What call 2 left resident, as the OS shows it: the read is over call 1's own ceiling
    // (256 + 3 × 16 MiB) by far, under the allowance with call 2 (256 + 3 × 1040 MiB) by far.
    await wire.supply(1024);
    const read = (await wire.sample()) ?? 0;
    expect(read).toBeGreaterThan(2 * rssCeilingBytes([16]));
    expect(2 * read).toBeLessThan(rssCeilingBytes([16, 1024]));
    cancel(wire, 1);
    await wire.left(1);
    expect({ trace: wire.trace(), exit: wire.exit }).toEqual({
      trace: ['output:1=a\n', 'output:2=2\n', 'exit:2=0', 'gone:2', 'exit:1=1', 'gone:1'],
      exit: undefined,
    });
  }, 60_000);

  it('on the real reading: call 1 holding 700 MiB, call 2 joined and left before the sample', async () => {
    const wire = osWorker();
    // Call 1 at 16 MiB holds 700 MiB of wasm pages, really touched, live while it runs; no sample yet.
    wire.run(
      1,
      "const m = new WebAssembly.Memory({ initial: 1, maximum: 65536 }); for (let k = 0; k < 70; k++) { m.grow(160); const u = new Uint8Array(m.buffer); for (let i = 0; i < u.length; i += 4096) u[i] = 1 } console.log('grew'); setTimeout(() => m, 2 ** 30)",
      16,
    );
    await wire.until(KIND.output, 1);
    wire.run(2, 'console.log(2)', 1024);
    await wire.left(2);
    // The watchdog's read, those pages held: over call 1's own ceiling (256 + 3 × 16 MiB) by 2 ×,
    // under the allowance with call 2 (256 + 3 × 1040 MiB) by 2 ×.
    const read = (await wire.sample()) ?? 0;
    expect(read).toBeGreaterThan(2 * rssCeilingBytes([16]));
    expect(2 * read).toBeLessThan(rssCeilingBytes([16, 1024]));
    cancel(wire, 1);
    await wire.left(1);
    expect({ trace: wire.trace(), exit: wire.exit }).toEqual({
      trace: ['output:1=grew\n', 'output:2=2\n', 'exit:2=0', 'gone:2', 'exit:1=1', 'gone:1'],
      exit: undefined,
    });
  }, 60_000);
});

describe('through the pool: a call already on its way to a worker that goes idle (ADR-0563 §5)', () => {
  it('runs there once, not rerun; the worker retired: the next call goes elsewhere, it ends', async () => {
    // The pool places call 2 next to call 1; its request is held in this consumer's socket until
    // call 1 has ended, as a large request still in the pipe would be.
    const { value } = await consumer(`
      const { Socket } = await import('node:net');
      const write = Socket.prototype.write;
      let held;
      Socket.prototype.write = function (chunk, ...rest) {
        // The pool writes bytes (PR #489): judge a request by its head.
        const head = typeof chunk === 'string' ? chunk : Buffer.isBuffer(chunk) ? chunk.toString('latin1', 0, 128) : '';
        if (held === undefined && head.startsWith('{"type":"run"') && head.includes('"call":2,')) {
          held = () => write.call(this, chunk, ...rest);
          return true;
        }
        return write.call(this, chunk, ...rest);
      };
      const first = settle(runCode("console.log('first')//" + 'x'.repeat(96 * 2 ** 20), { memoryLimitMb: 1024, timeoutMs: 30000 }));
      const second = settle(runCode("setTimeout(() => console.log('second'), 2000)", { memoryLimitMb: 16, timeoutMs: 30000 }));
      Socket.prototype.write = write;
      const worker = await waitFor(() => children()[0], 5000);
      const firstResult = await first;
      await sleep(300);
      const third = await runCode("console.log('third')");
      const thirdElsewhere = children().some((p) => p !== worker);
      const wasHeld = held !== undefined;
      held();
      await sleep(500);
      const rssMb = Number(execFileSync('ps', ['-o', 'rss=', '-p', String(worker)], { encoding: 'utf8' }).trim()) / 1024;
      const secondResult = await second;
      const ended = await waitFor(() => (children().includes(worker) ? undefined : true), 5000).catch(() => false);
      out({ wasHeld, firstResult, third, thirdElsewhere, secondResult, ended, reruns: poolReruns(), rssMb });`);
    // The README bound for a retired worker, 256 + 3 × (A + R): A is that of the busy period that
    // ended with its retirement (call 1, 1024), R the call on its way (16) — not A of call 2's own
    // busy period, which the leftover is over.
    const { rssMb, ...rest } = value as { rssMb: number };
    expect(rssMb).toBeGreaterThan(256 + 3 * (16 + 16));
    expect(rssMb).toBeLessThan(256 + 3 * (1024 + 16));
    expect(rest).toEqual({
      wasHeld: true,
      firstResult: { stdout: 'first\n', stderr: '', exitCode: 0 },
      third: { stdout: 'third\n', stderr: '', exitCode: 0 },
      thirdElsewhere: true,
      secondResult: { stdout: 'second\n', stderr: '', exitCode: 0 },
      ended: true,
      reruns: 0,
    });
  }, 90_000);
});

describe('a call with large args over a state (ADR-0563 §5)', () => {
  it('its request, parsed and whole only with its state, does not lose its neighbour’s worker', async () => {
    const { value } = await consumer(
      `
      const sb = await createSandbox({ maxFsBytes: 256 << 20 });
      await sb.writeFile('a.js', 'console.log(process.argv[2].length)');
      const big = 30 << 20;
      await sb.writeFile('big', Buffer.alloc(big, 7));
      const rounds = [];
      for (let i = 0; i < 3; i++) {
        const before = poolReruns();
        const neighbour = settle(runCode("setTimeout(() => console.log('n'), 2000)", { memoryLimitMb: 16, timeoutMs: 60000 }));
        await sleep(300);
        const exec = settle(sb.exec('a.js', { args: ['y'.repeat(120 << 20)], memoryLimitMb: 1500, timeoutMs: 60000 }));
        const [n, e] = [await neighbour, await exec];
        rounds.push({ n: n.stdout, e: e.stdout, exit: [n.exitCode, e.exitCode], reruns: poolReruns() - before });
      }
      out(rounds);`,
      { timeoutMs: 110_000 },
    );
    expect(value).toEqual(
      Array(3).fill({ n: 'n\n', e: `${120 << 20}\n`, exit: [0, 0], reruns: 0 }),
    );
  }, 120_000);
});

describe('poolReruns (ADR-0563 §6)', () => {
  it('counts each call rerun after its worker was lost, none otherwise', async () => {
    const { value } = await consumer(`
      const before = poolReruns();
      const plain = await runCode('console.log(1)');
      const quiet = poolReruns();
      const calls = [0, 1].map((i) => settle(runCode("setTimeout(() => console.log('y" + i + "'), 3000)", { timeoutMs: 20000 })));
      const worker = await waitFor(() => children()[0], 5000);
      await sleep(500);
      kill(worker);
      const results = await Promise.all(calls);
      out({ before, plain, quiet, results, after: poolReruns() });`);
    expect(value).toEqual({
      before: 0,
      plain: { stdout: '1\n', stderr: '', exitCode: 0 },
      quiet: 0,
      results: [0, 1].map((i) => ({ stdout: `y${i}\n`, stderr: '', exitCode: 0 })),
      after: 2,
    });
  });

  it('does not count a rerun whose worker could not start: that call ran once', async () => {
    const { value } = await consumer(`
      const call = settle(runCode("setTimeout(() => console.log('y'), 3000)", { timeoutMs: 20000 }));
      const first = await waitFor(() => children()[0], 5000);
      await sleep(500);
      process.execPath = '/nonexistent/rifty-node';
      kill(first);
      const result = await call;
      out({ code: result.code, reruns: poolReruns() });`);
    expect(value).toEqual({ code: 'ERR_ISOLATE_HOST_WORKER_LOST', reruns: 0 });
  });
});
