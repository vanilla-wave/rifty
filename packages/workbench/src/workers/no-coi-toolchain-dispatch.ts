export const NO_COI_CHILD_WORKER_NAME = 'rifty-no-coi-node-child/v1';

/**
 * Dispatch owner vs child before importing either subgraph so owner boot skips
 * child-only setup and child workers skip OPFS/Workbench owner machinery.
 * Failed dynamic imports rethrow on a macrotask so Workers surface them as
 * parent `error` events instead of silent `unhandledrejection` hangs.
 */
export function dispatchNoCoiToolchainWorker(
  workerName: string,
  loadChild: () => Promise<{ startNoCoiChildWorker(): void }>,
  loadOwner: () => Promise<{ startNoCoiToolchainOwner(): void }>,
  scheduleFatal: (fn: () => void) => unknown = (fn) => setTimeout(fn, 0),
): void {
  const reportFatal = (error: unknown): void => {
    scheduleFatal(() => {
      throw error;
    });
  };
  if (workerName === NO_COI_CHILD_WORKER_NAME) {
    void loadChild().then((entry) => entry.startNoCoiChildWorker(), reportFatal);
  } else {
    void loadOwner().then((entry) => entry.startNoCoiToolchainOwner(), reportFatal);
  }
}
