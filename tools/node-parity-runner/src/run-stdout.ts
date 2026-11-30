/**
 * What a run prints, handed to its caller as it is printed and whatever ends the run (a throw, the
 * drain cap, an abrupt Worker exit), beside the run's outcome and never on the thrown value:
 * `withRunStdout(onStdout, () => runInRifty(testCase))`.
 *
 * The run's writers call `tapStdout`/`tapStdoutText`. A run in the disposable Worker streams through
 * a port of its own (`runInRiftyWorker`, `tapWorkerStdout`), drained at the Worker's `'exit'`, which
 * precedes every settlement.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import {
  MessageChannel,
  type MessagePort,
  Worker,
  type WorkerOptions,
  receiveMessageOnPort,
} from 'node:worker_threads';

type OnStdout = (bytes: Uint8Array) => void;

const taps = new AsyncLocalStorage<OnStdout>();

export function withRunStdout<T>(onStdout: OnStdout, run: () => Promise<T>): Promise<T> {
  return taps.run(onStdout, run);
}

/** The bytes unchanged, after a copy of them went to the caller. */
export function tapStdout(bytes: Uint8Array): Uint8Array {
  taps.getStore()?.(bytes.slice());
  return bytes;
}

export function tapStdoutText(text: string): string {
  taps.getStore()?.(new TextEncoder().encode(text));
  return text;
}

/** The disposable Worker, its stdout streamed to the caller of `withRunStdout`, if there is one. */
export function runInRiftyWorker(url: URL, options: Pick<WorkerOptions, 'workerData'>): Worker {
  const execArgv = ['--import', 'tsx'];
  const onStdout = taps.getStore();
  if (onStdout === undefined) return new Worker(url, { ...options, execArgv });
  const { port1, port2 } = new MessageChannel();
  const worker = new Worker(url, {
    execArgv,
    workerData: { ...(options.workerData as object), stdoutPort: port2 },
    transferList: [port2],
  });
  const drain = (): void => {
    for (;;) {
      const frame = receiveMessageOnPort(port1);
      if (frame === undefined) return;
      onStdout(frame.message as Uint8Array);
    }
  };
  // First listener: before the runner's own, so before a settlement.
  worker.once('exit', () => {
    drain();
    port1.close();
  });
  return worker;
}

/** In the Worker: stream this realm's stdout through the port, if the caller asked for it. */
export function tapWorkerStdout(stdoutPort: MessagePort | undefined): void {
  if (stdoutPort === undefined) return;
  taps.enterWith((bytes) => stdoutPort.postMessage(bytes));
}
