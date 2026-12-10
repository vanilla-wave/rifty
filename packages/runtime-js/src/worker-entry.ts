/// <reference lib="webworker" />
/**
 * Worker-side entry point for the generic JS runtime (ADR-0072).
 *
 * Delegates to {@link startRuntimeWorker} at module load.
 */
import { startRuntimeWorker } from './worker-bootstrap.ts';

const { runtimeWorkerBackend, runtimeWorkerStorage } = startRuntimeWorker();

/** Selected backend after the runtime Worker has one authoritative VFS. */
export { runtimeWorkerBackend, runtimeWorkerStorage };
