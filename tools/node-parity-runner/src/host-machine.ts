/**
 * What this harness host gives a guest beyond the VFS (ADR-0595): its `/bin/sh` is the rifty
 * shell, and as a Node host its engine's heap reading is `node:v8`'s (AGENTS §Fidelity, OS
 * readings). Returns the undo.
 */
import { getHeapStatistics } from 'node:v8';
import {
  installChildCommandExecutor,
  installEngineHeapStatistics,
  installRuntimeJsFsHandlers,
} from '@riftydev/runtime-js';
import { syncMirror } from '@riftydev/vfs';
import { getKernelDispatcher } from '../../../packages/kernel/src/index.ts';
import { createShellChildCommands } from '../../../packages/shell/src/child-commands.ts';

export function installHarnessHostMachine(): () => void {
  installChildCommandExecutor(createShellChildCommands());
  installEngineHeapStatistics(() => ({ ...getHeapStatistics() }));
  return () => {
    installEngineHeapStatistics(null);
    installChildCommandExecutor(null);
  };
}

/** As the Workbench owner: a `node -e` child's launch is remote-FS, reading this realm's store over sync RPC. */
export function serveStoreToEvalChildren(): void {
  installRuntimeJsFsHandlers(getKernelDispatcher(), syncMirror);
}

/** A physical Worker's launch kind per case kind; a child_process child is `node <file>` or `node -e/-p`. */
export function isExpectedLaunch(
  caseKind: string | undefined,
  launch: Record<string, unknown> | undefined,
): launch is Record<string, unknown> {
  const kinds =
    caseKind === 'child-worker'
      ? ['program', 'eval']
      : caseKind === 'node-cli-eval'
        ? ['eval']
        : ['worker-thread'];
  return launch !== undefined && kinds.includes(String(launch.kind));
}
