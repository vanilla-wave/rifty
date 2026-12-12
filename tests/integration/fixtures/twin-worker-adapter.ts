import { Worker as HostWorker } from 'node:worker_threads';
import type { WorkerLike } from '../../../packages/kernel/src/spawn-worker.ts';

// Node host for the kernel Worker transport, including children spawned by the guest.
export function nodeWorker(workerSelfUrl: URL): WorkerLike {
  const w = new HostWorker(workerSelfUrl, {
    execArgv: [],
    env: { ...process.env, NODE_OPTIONS: '' },
  });
  const map = new Map<unknown, { type: string; fn: (...a: unknown[]) => void }>();
  return {
    postMessage(msg, transfer = []) {
      w.postMessage(msg, transfer as never);
    },
    terminate() {
      void w.terminate();
    },
    addEventListener(type, listener) {
      const fn =
        type === 'message'
          ? (v: unknown) => listener({ data: v } as MessageEvent)
          : (e: unknown) =>
              listener({
                data: undefined,
                message: String(e),
                error: e,
              } as unknown as MessageEvent);
      map.set(listener, { type, fn });
      w.on(type, fn);
    },
    removeEventListener(type, listener) {
      const e = map.get(listener);
      if (e) {
        map.delete(listener);
        w.off(e.type, e.fn);
      }
    },
  };
}
