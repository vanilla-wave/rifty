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
import { FRAME_CHANNEL_FD, FrameReader, KIND, rssCeilingBytes } from '../src/protocol.ts';
import { consumer, rssKb } from './support.ts';

const WORKER_ENTRY = fileURLToPath(new URL('../dist/child.js', import.meta.url));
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
  constructor() {
    this.child = spawn(process.execPath, ['--no-node-snapshot', WORKER_ENTRY], {
      env: {},
      stdio: ['pipe', 'ignore', 'ignore', 'pipe'],
    });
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
  write(text: string): void {
    (this.child.stdin as Writable).write(text);
  }
  run(call: number, code: string, memoryLimitMb: number): void {
    this.write(
      `${JSON.stringify({ type: 'run', call, code, memoryLimitMb, maxOutputBytes: MiB })}\n`,
    );
  }
  /** The call's `gone` frame (it left the worker), or the worker's end. */
  left(call: number): Promise<void> {
    return new Promise((resolve) => {
      const check = (): void => {
        if (
          this.exit !== undefined ||
          this.frames.some((f) => f.kind === KIND.gone && f.call === call)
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
  const piece = 'x'.repeat(MiB);
  for (let i = 0; i < 96; i++) wire.write(piece);
  wire.write(`","memoryLimitMb":1024,"maxOutputBytes":${MiB}}\n`);
  await wire.left(1);
  // Its isolate is disposed just after `gone`: read what stays.
  await new Promise((resolve) => setTimeout(resolve, 300));
  const kb = rssKb(wire.child.pid as number);
  return { wire, rssBytes: (kb ?? 0) * 1024 };
}

describe('the RSS ceiling counts from what the worker holds when it goes busy (ADR-0563 §5)', () => {
  it('a call admitted after the earlier run ended is not killed for the RSS that run left resident', async () => {
    const { wire, rssBytes } = await afterABigRequest();
    // Preconditions: the first run ended and left, and what it left resident is over the next
    // call's own ceiling (256 + 3 × 16 MiB) with room to spare.
    expect(wire.trace()).toEqual(['output:1=1\n', 'exit:1=0', 'gone:1']);
    expect(rssBytes).toBeGreaterThan(rssCeilingBytes([16]) + 64 * MiB);
    wire.run(2, "setTimeout(() => console.log('b'), 300)", 16);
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
});
