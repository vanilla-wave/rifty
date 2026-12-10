/**
 * Standalone kernel worker hook slots (ADR-0039, ADR-0152) — kept free of
 * `SabRing`/`SyncRpcClient`/worker-entry imports so realms without COI SAB
 * workers (such as no-COI) do not pull in COI worker bootstrap machinery.
 */
import type { WorkerSpawnSpec } from './worker-entry.ts';

export type KernelPreEntryHook = (spec: WorkerSpawnSpec) => void | Promise<void>;
export type KernelDrainHook = (spec: WorkerSpawnSpec) => Promise<void>;
export type KernelFatalStatusHook = () => number;

let preEntryHook: KernelPreEntryHook | null = null;
let drainHook: KernelDrainHook | null = null;
let fatalStatusHook: KernelFatalStatusHook | null = null;

export function setKernelPreEntryHook(hook: KernelPreEntryHook | null): void {
  preEntryHook = hook;
}

export function getKernelPreEntryHook(): KernelPreEntryHook | null {
  return preEntryHook;
}

export function setKernelDrainHook(hook: KernelDrainHook | null): void {
  drainHook = hook;
}

export function getKernelDrainHook(): KernelDrainHook | null {
  return drainHook;
}

export function setKernelFatalStatusHook(hook: KernelFatalStatusHook | null): void {
  fatalStatusHook = hook;
}

export function getKernelFatalStatusHook(): KernelFatalStatusHook | null {
  return fatalStatusHook;
}
