/**
 * A real worker (`dist/child.js`) driven over its wire (`src/protocol.ts`), as the pool spawns it,
 * its frames recorded in order (pool-admission, retire-after-dispose). With `os`, its RSS reads
 * cross a socket at fd 4 (`fixtures/os-rss`): the test sees each read and may supply what a run left.
 */
import { type ChildProcess, spawn } from 'node:child_process';
import type { Readable, Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { FRAME_CHANNEL_FD, FrameReader, KIND } from '../src/protocol.ts';

const WORKER_ENTRY = fileURLToPath(new URL('../dist/child.js', import.meta.url));
/** Preload: the worker's watchdog samples only on SIGUSR2, once per signal. */
export const MANUAL_CLOCK = fileURLToPath(
  new URL('./fixtures/watchdog-clock/manual.mjs', import.meta.url),
);
/** Preload: the worker's RSS reads go out on fd 4, a supplied amount comes in (`supply`). */
const OS_RSS = fileURLToPath(new URL('./fixtures/os-rss/os-rss.mjs', import.meta.url));
const OS_FD = 4;
export const MiB = 1 << 20;

export interface Frame {
  readonly kind: number;
  readonly call: number;
  readonly payload: Uint8Array;
}

/** A real worker spawned as the pool spawns it, its frames recorded in order. */
export class Wire {
  readonly frames: Frame[] = [];
  readonly child: ChildProcess;
  exit: { code: number | null; signal: string | null } | undefined;
  /** With `os`: every RSS read the worker took, in bytes, in order. */
  readonly reads: number[] = [];
  /** With `stdout`: what the worker process printed (V8's traces). */
  stdout = '';
  #supplied = 0;
  /** With `os`: per watchdog sample signalled, the index in `reads` of its read (its first after it). */
  readonly #samples: number[] = [];
  readonly #wake = new Set<() => void>();
  constructor(flags: readonly string[] = [], { os = false, stdout = false } = {}) {
    const preload = os ? ['--import', OS_RSS] : [];
    this.child = spawn(
      process.execPath,
      ['--no-node-snapshot', ...preload, ...flags, WORKER_ENTRY],
      {
        env: {},
        stdio: [
          'pipe',
          stdout ? 'pipe' : 'ignore',
          'ignore',
          'pipe',
          ...(os ? (['pipe'] as const) : []),
        ],
      },
    );
    this.child.stdout?.setEncoding('utf8').on('data', (chunk: string) => {
      this.stdout += chunk;
      for (const wake of this.#wake) wake();
    });
    if (os) {
      let text = '';
      (this.child.stdio[OS_FD] as Readable).setEncoding('utf8').on('data', (chunk: string) => {
        text += chunk;
        const lines = text.split('\n');
        text = lines.pop() ?? '';
        for (const line of lines) {
          const [what, n] = line.split(' ');
          if (what === 'rss') this.reads.push(Number(n));
          else if (what === 'sample') this.#samples.push(this.reads.length);
          else this.#supplied++;
        }
        for (const wake of this.#wake) wake();
      });
    }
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
  /** With `stdout`: the worker printed `text`, or ended. */
  printed(text: string): Promise<void> {
    return this.#when(() => this.stdout.includes(text));
  }
  /** The worker ended (its stdio closed). */
  ended(): Promise<void> {
    return this.#when(() => false);
  }
  /** A frame of `kind` for `call`, or the worker's end. */
  until(kind: number, call: number): Promise<void> {
    return this.#when(() => this.frames.some((f) => f.kind === kind && f.call === call));
  }
  /** `done()` holds, or the worker ended. */
  #when(done: () => boolean): Promise<void> {
    return new Promise((resolve) => {
      const check = (): void => {
        if (this.exit !== undefined || done()) {
          this.#wake.delete(check);
          resolve();
        }
      };
      this.#wake.add(check);
      check();
    });
  }
  /** With `os`: every later RSS read of the worker is `mib` MiB over the OS's, from when this resolves. */
  supply(mib: number): Promise<void> {
    return this.#supply(`${mib}`);
  }
  /** With `os`: every later RSS read of the worker is exactly `bytes`, until the next `supply…`. */
  supplyExact(bytes: number): Promise<void> {
    return this.#supply(`=${bytes}`);
  }
  #supply(line: string): Promise<void> {
    const before = this.#supplied;
    (this.child.stdio[OS_FD] as Writable).write(`${line}\n`);
    return this.#when(() => this.#supplied > before);
  }
  /**
   * With `os` and `MANUAL_CLOCK`: one watchdog sample (SIGUSR2) — its RSS read (the first after
   * its `sample` mark, never an earlier read still in flight), or `undefined` if the worker ended first.
   */
  async sample(): Promise<number | undefined> {
    const k = this.#samples.length;
    process.kill(this.child.pid as number, 'SIGUSR2');
    const at = (): number | undefined => this.#samples[k];
    await this.#when(() => {
      const i = at();
      return i !== undefined && this.reads.length > i;
    });
    const i = at();
    return i === undefined ? undefined : this.reads[i];
  }
  /** With `os`: the worker has taken at least `n` RSS reads, or ended. */
  read(n: number): Promise<void> {
    return this.#when(() => this.reads.length >= n);
  }
  /** Frames stop being read: what the worker writes stays queued in it (a consumer not reading). */
  holdFrames(): void {
    (this.child.stdio[FRAME_CHANNEL_FD] as Readable).pause();
  }
  releaseFrames(): void {
    (this.child.stdio[FRAME_CHANNEL_FD] as Readable).resume();
  }
  /** Everything written so far is in the worker's stdin pipe: it has read all but what the pipe holds. */
  flushed(): Promise<void> {
    return new Promise((resolve) => {
      (this.child.stdin as Writable).write(new Uint8Array(0), () => resolve());
    });
  }
  /**
   * `kind:call` per call frame, with an exit's status and output's text. `retire` (call 0) is
   * left out: when it comes follows the worker's RSS sampling (a big request still arriving at
   * an idle worker retires it too).
   */
  trace(keep: (f: Frame) => boolean = () => true): string[] {
    return this.frames
      .filter((f) => f.kind !== KIND.retire && keep(f))
      .map((f) => {
        if (f.kind === KIND.exit) return `exit:${f.call}=${f.payload[0]}`;
        if (f.kind === KIND.output)
          return `output:${f.call}=${Buffer.from(f.payload.subarray(2)).toString()}`;
        const name = Object.entries(KIND).find(([, k]) => k === f.kind)?.[0] ?? String(f.kind);
        return `${name}:${f.call}`;
      });
  }
}
