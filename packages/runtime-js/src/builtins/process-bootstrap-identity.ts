import { primordials } from '@riftydev/io';

interface NodeProcessBootstrapIdentity {
  readonly pid: number;
  readonly ppid: number;
}

export interface ActiveNodeProcessBootstrap {
  readonly process: object;
  readonly identity: NodeProcessBootstrapIdentity | null;
  readonly federated: boolean;
}

// The active-process lookup runs on guest-reachable paths (node:events' `process` binding,
// ADR-0580) after a guest may have replaced intrinsics: primordials only
// (`tools/checks/primordials-only.mjs`).
const { ObjectFreeze, SafeWeakMap } = primordials;
const identities = new SafeWeakMap<object, NodeProcessBootstrapIdentity>();
let activeProcess: object | null = null;
let activeProcessFederated = false;

export function attachNodeProcessBootstrapIdentity(
  process: object,
  identity: NodeProcessBootstrapIdentity,
): void {
  identities.set(process, ObjectFreeze({ pid: identity.pid, ppid: identity.ppid }));
}

export function readNodeProcessBootstrapIdentity(
  process: object,
): NodeProcessBootstrapIdentity | null {
  return identities.get(process) ?? null;
}

/** Runtime-owned realm binding; guest replacement of globalThis.process cannot replace it. */
export function setActiveNodeProcessBootstrap(process: object | null, federated = false): void {
  activeProcess = process;
  activeProcessFederated = process === null ? false : federated;
}

/** The active process alone: no intrinsic a guest can replace (`nextTick`'s `_exiting` read). */
export function readActiveNodeProcess(): object | null {
  return activeProcess;
}

export function readActiveNodeProcessBootstrap(): ActiveNodeProcessBootstrap | null {
  if (activeProcess === null) return null;
  return {
    process: activeProcess,
    identity: readNodeProcessBootstrapIdentity(activeProcess),
    federated: activeProcessFederated,
  };
}
