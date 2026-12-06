/**
 * A real worker (`dist/child.js`) driven over its wire (`src/protocol.ts`), as the pool spawns it,
 * its frames recorded in order (pool-admission, retire-after-dispose).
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
