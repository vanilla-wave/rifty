/// <reference lib="webworker" />
import { dispatchNoCoiToolchainWorker } from './no-coi-toolchain-dispatch.ts';

declare const self: DedicatedWorkerGlobalScope;

dispatchNoCoiToolchainWorker(
  self.name,
  () => import('./no-coi-child-entry.ts'),
  () => import('./no-coi-toolchain-owner.ts'),
);
