/**
 * ADR-0563 §5 admission: a worker's RSS ceiling counts from what it holds when it goes from
 * idle to busy, so a call is never killed (and rerun) for RSS a finished run left resident.
 * The case: the consumer places a call in a slot freed while the worker still ran another;
 * its request reaches the worker only after that run ended (at template scale a ~160 MB request
 * line is still in the pipe), so the worker admits it idle, holding the finished run's garbage.
 * Here the real worker (`dist/child.js`) is driven over its wire (`src/protocol.ts`) to fix
 * that order: the second request is written once the first run has left.
 */
import { type ChildProcess, spawn } from 'node:child_process';
import type { Readable, Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { createSandbox } from '../src/index.ts';
import { FRAME_CHANNEL_FD, FrameReader, KIND, rssCeilingBytes } from '../src/protocol.ts';
import { consumer, rssKb } from './support.ts';

const WORKER_ENTRY = fileURLToPath(new URL('../dist/child.js', import.meta.url));
/** Preload: the worker's watchdog samples only on SIGUSR2, once per signal. */
const MANUAL_CLOCK = fileURLToPath(
  new URL('./fixtures/watchdog-clock/manual.mjs', import.meta.url),
);
const MiB = 1 << 20;

interface Frame {
  readonly kind: number;
  readonly call: number;
  readonly payload: Uint8Array;
}

/** A real worker spawned as the pool spawns it, its frames recorded in order. */
class Wire {
  readonly frames: Frame[] = [];
  readonly child: ChildProcess;
  exit: { code: number | null; signal: string | null } | undefined;
  readonly #wake = new Set<() => void>();
  constructor(flags: readonly string[] = []) {
    this.child = spawn(process.execPath, ['--no-node-snapshot', ...flags, WORKER_ENTRY], {
      env: {},
      stdio: ['pipe', 'ignore', 'ignore', 'pipe'],
    });
    // A worker that died meanwhile surfaces through 'close', not an EPIPE (as in the pool).
    (this.child.stdin as Writable).on('error', () => {});
    const reader = new FrameReader(() => 2 ** 31);
    (this.child.stdio[FRAME_CHANNEL_FD] as Readable).on('data', (chunk: Buffer) => {
      reader.push(chunk, (kind, call, payload) => {
        this.frames.push({ kind, call, payload });
        return undefined;
      });
      for (const wake of this.#wake) wake();
    });
    this.child.on('close', (code, signal) => {
      this.exit = { code, signal };
      for (const wake of this.#wake) wake();
    });
  }
  write(data: string | Uint8Array): void {
    (this.child.stdin as Writable).write(data);
  }
  run(call: number, code: string, memoryLimitMb: number): void {
    this.write(
      `${JSON.stringify({ type: 'run', call, code, memoryLimitMb, maxOutputBytes: MiB })}\n`,
    );
  }
  /** The wire of a sandbox run: its state's `bytes` line, and the line that ends the request. */
  sandbox(
    call: number,
    memoryLimitMb: number,
    stateBytes: number,
  ): { bytes: string; line: string } {
    const run = {
      type: 'run',
      call,
      code: '',
      memoryLimitMb,
      maxOutputBytes: MiB,
      sandbox: { path: '/workspace/a.js', args: [], maxFsBytes: 2 * stateBytes + MiB },
    };
    return {
      bytes: `${JSON.stringify({ type: 'bytes', bytes: stateBytes })}\n`,
      line: `${JSON.stringify(run)}\n`,
    };
  }
  /** The call's `gone` frame (it left the worker), or the worker's end. */
  left(call: number): Promise<void> {
    return this.until(KIND.gone, call);
  }
  /** A frame of `kind` for `call`, or the worker's end. */
  until(kind: number, call: number): Promise<void> {
    return new Promise((resolve) => {
      const check = (): void => {
        if (
          this.exit !== undefined ||
          this.frames.some((f) => f.kind === kind && f.call === call)
        ) {
          this.#wake.delete(check);
          resolve();
        }
      };
      this.#wake.add(check);
      check();
    });
  }
  /**
   * `kind:call` per call frame, with an exit's status and output's text. `retire` (call 0) is
   * left out: when it comes follows the worker's RSS sampling (a big request still arriving at
   * an idle worker retires it too).
   */
  trace(): string[] {
    return this.frames
      .filter((f) => f.kind !== KIND.retire)
      .map((f) => {
        if (f.kind === KIND.exit) return `exit:${f.call}=${f.payload[0]}`;
        if (f.kind === KIND.output)
          return `output:${f.call}=${Buffer.from(f.payload.subarray(2)).toString()}`;
        const name = Object.entries(KIND).find(([, k]) => k === f.kind)?.[0] ?? String(f.kind);
        return `${name}:${f.call}`;
      });
  }
}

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

/**
 * Call 1 carries a 96 MiB `code` (a comment): its request leaves the worker's own heap holding
 * garbage after the run (measured ≥ 400 MiB RSS on linux-x64, steady for seconds). Resolves once
 * it has left, with the worker's RSS then.
 */
async function afterABigRequest(): Promise<{ wire: Wire; rssBytes: number }> {
  const wire = new Wire();
  wires.push(wire);
  wire.write('{"type":"run","call":1,"code":"console.log(1)//');
  writeMiB(wire, 96);
  wire.write(`","memoryLimitMb":1024,"maxOutputBytes":${MiB}}\n`);
  await wire.left(1);
  // Its isolate is disposed just after `gone`: read what stays.
  await sleep(300);
  return { wire, rssBytes: rssBytes(wire) };
}

describe('the RSS ceiling counts from what the worker holds when it goes busy (ADR-0563 §5)', () => {
  it('a call admitted after the earlier run ended is not killed for the RSS that run left resident', async () => {
    const { wire, rssBytes } = await afterABigRequest();
    // Preconditions: the first run ended and left, and what it left resident is over the next
    // call's own ceiling (256 + 3 × 16 MiB) with room to spare.
    expect(wire.trace()).toEqual(['output:1=1\n', 'exit:1=0', 'gone:1']);
    expect(rssBytes).toBeGreaterThan(rssCeilingBytes([16]) + 64 * MiB);
    // It lives 2 s: a watchdog that skipped the first moments of a busy period would still see it.
    wire.run(2, "setTimeout(() => console.log('b'), 2000)", 16);
    await wire.left(2);
    expect({ trace: wire.trace().slice(3), exit: wire.exit }).toEqual({
      trace: ['output:2=b\n', 'exit:2=0', 'gone:2'],
      exit: undefined,
    });
  }, 60_000);

  it('on that worker a call growing past its own allowance still loses the worker', async () => {
    const { wire, rssBytes } = await afterABigRequest();
    expect(wire.trace()).toEqual(['output:1=1\n', 'exit:1=0', 'gone:1']);
    expect(rssBytes).toBeGreaterThan(rssCeilingBytes([16]) + 64 * MiB);
    // 700 MiB of wasm pages at memoryLimitMb 64: over the RSS it was admitted at + 3 × 64 MiB.
    wire.run(
      2,
      "const m = new WebAssembly.Memory({ initial: 1, maximum: 65536 }); let k = 0; const step = () => { if (k++ >= 70) return; m.grow(160); const u = new Uint8Array(m.buffer); for (let i = 0; i < u.length; i += 4096) u[i] = 1; setTimeout(step, 10) }; step(); setTimeout(() => console.log('grew'), 2000)",
      64,
    );
    await wire.left(2);
    // A shared worker blames nobody: no terminal frame, the worker killed itself.
    expect({ trace: wire.trace().slice(3), exit: wire.exit }).toEqual({
      trace: [],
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
    const wire = new Wire();
    wires.push(wire);
    wire.run(1, "setTimeout(() => console.log('x'), 3000)", 16);
    await sleep(300);
    // Call 2's line, all but its end: 320 MiB of `code` held by the worker as a partial line.
    wire.write('{"type":"run","call":2,"code":"console.log(2)//');
    writeMiB(wire, 320);
    // Precondition: those bytes alone put the worker over call 1's ceiling (256 + 3 × 16 MiB).
    const end = Date.now() + 20_000;
    while (
      wire.exit === undefined &&
      rssBytes(wire) < rssCeilingBytes([16]) + 64 * MiB &&
      Date.now() < end
    )
      await sleep(20);
    await sleep(300);
    expect(wire.exit).toBeUndefined();
    expect(rssBytes(wire)).toBeGreaterThan(rssCeilingBytes([16]) + 64 * MiB);
    wire.write(`","memoryLimitMb":4096,"maxOutputBytes":${MiB}}\n`);
    await wire.left(1);
    await wire.left(2);
    expect({ trace: wire.trace().sort(), exit: wire.exit }).toEqual({
      trace: ['exit:1=0', 'exit:2=0', 'gone:1', 'gone:2', 'output:1=x\n', 'output:2=2\n'],
      exit: undefined,
    });
  }, 90_000);
});

describe("a sandbox run's state still arriving is no call's (ADR-0563 §5)", () => {
  it('its bytes, held as read, do not lose its busy neighbour’s worker; whole, they are its own call’s', async () => {
    const wire = new Wire();
    wires.push(wire);
    wire.run(1, "setTimeout(() => console.log('x'), 3000)", 16);
    await sleep(300);
    // A 336 MiB state; all but its last MiB arrive and are held.
    const state = 336;
    const request = wire.sandbox(2, 4096, state * MiB);
    wire.write(request.bytes);
    const piece = new Uint8Array(MiB).fill(7);
    for (let i = 0; i < state - 1; i++) wire.write(piece);
    // Precondition: those bytes alone put the worker over call 1's ceiling (256 + 3 × 16 MiB).
    const end = Date.now() + 20_000;
    while (
      wire.exit === undefined &&
      rssBytes(wire) < rssCeilingBytes([16]) + 64 * MiB &&
      Date.now() < end
    )
      await sleep(20);
    await sleep(300);
    expect(wire.exit).toBeUndefined();
    const held = rssBytes(wire);
    expect(held).toBeGreaterThan(rssCeilingBytes([16]) + 64 * MiB);
    // The operator's bound (README §API): a live call at 16 (S ≈ 0: it sleeps) and Q, the bytes of
    // the request arriving. Without them its text would say 304 MiB here.
    expect(held).toBeLessThan(rssCeilingBytes([16]) + state * MiB);
    wire.write(piece);
    wire.write(request.line);
    await wire.left(1);
    await wire.left(2);
    // Not a snapshot: its restore is refused (no guest code ran); call 1 ran to its end.
    expect({ trace: wire.trace().sort(), exit: wire.exit }).toEqual({
      trace: ['exit:1=0', 'exit:2=1', 'gone:1', 'gone:2', 'output:1=x\n', 'refused:2'],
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
    const wire = new Wire(['--import', MANUAL_CLOCK]);
    wires.push(wire);
    const sample = async (): Promise<void> => {
      process.kill(wire.child.pid as number, 'SIGUSR2');
      await sleep(200);
    };
    wire.run(1, "console.log('x'); setTimeout(() => console.log('end'), 30000)", 16);
    await wire.until(KIND.output, 1);
    await sample();
    // Call 2 joins and leaves with no sample in between: its 96 MiB request stays as garbage.
    wire.write('{"type":"run","call":2,"code":"console.log(2)//');
    writeMiB(wire, 96);
    wire.write(`","memoryLimitMb":1024,"maxOutputBytes":${MiB}}\n`);
    await wire.left(2);
    // Precondition: what call 2 left is over call 1's own ceiling (256 + 3 × 16 MiB).
    expect(wire.exit).toBeUndefined();
    expect(rssBytes(wire)).toBeGreaterThan(rssCeilingBytes([16]) + 64 * MiB);
    await sample();
    expect({ trace: wire.trace(), exit: wire.exit }).toEqual({
      trace: ['output:1=x\n', 'output:2=2\n', 'exit:2=0', 'gone:2'],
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
