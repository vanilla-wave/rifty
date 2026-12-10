/// <reference lib="webworker" />
declare const self: DedicatedWorkerGlobalScope;

// Dispatch owner vs child before importing either subgraph: owner boot skips
// child-only setup and child workers skip OPFS/Workbench owner machinery.
if (self.name === 'rifty-no-coi-node-child/v1') {
  void import('./no-coi-child-entry.ts').then((entry) => entry.startNoCoiChildWorker());
} else {
  void import('./no-coi-toolchain-owner.ts').then((entry) => entry.startNoCoiToolchainOwner());
}

export {};
