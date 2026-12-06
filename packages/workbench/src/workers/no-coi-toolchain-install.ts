import { type InstallResult, install } from '@riftydev/npm-client';
import {
  planShadowSubstitutionsFromLockfile,
  shadowSubstitutionPlanForInstallResult,
} from '@riftydev/npm-client/internal';
import type { ToolchainInstallRequest } from '@riftydev/runtime-js/internal';
import type { PackageRuntimeBinding as WorkbenchRuntimeBinding } from '@riftydev/shadow-registry/runtime';
import type { CommandContext } from '@riftydev/shell';
import { type Vfs, normalizePath, syncMirror } from '@riftydev/vfs';
import {
  type ParsedNpmInstallRequest,
  executeNpmInstallOperation,
} from '../glue/npm-shell-command.ts';
import { createProxiedRegistryClient } from '../glue/registry-fetch.ts';
import { finalizePackageInstallFiles } from './package-install-finalizer.ts';

/** Saved files remain accessible; invalid lock grants no adapter capability. */
export async function prepareSavedToolchain(cwd: string) {
  let bindings: readonly WorkbenchRuntimeBinding[] = [];
  try {
    const plan = planShadowSubstitutionsFromLockfile(
      JSON.parse(
        new TextDecoder().decode(syncMirror().readFileBytesSync(`${cwd}/package-lock.json`)),
      ),
    );
    bindings = Object.freeze(
      plan.bindings.map((binding) =>
        Object.freeze({
          adapterId: binding.adapterId,
          packagePath: `${cwd}/${binding.packagePath}`,
        }),
      ),
    );
  } catch {
    // A missing/invalid lock is not installation admission (ADR-0417).
  }
  return bindings;
}

/** First-use package acquisition and activation; worker owns admission and snapshots. */
export async function installToolchainPackages(
  input: ToolchainInstallRequest,
  vfs: Vfs,
  npm?: { readonly request: ParsedNpmInstallRequest; readonly context: CommandContext },
): Promise<{
  readonly bindings: readonly WorkbenchRuntimeBinding[];
  readonly packages: number;
  readonly packageJsonText?: string;
}> {
  // Tarball URLs in packuments and locks name the upstream host: route them through the configured registry, as the COI install does.
  const registry = createProxiedRegistryClient({ proxyPrefix: input.registryUrl });
  let result: InstallResult;
  let packageJsonText: string | undefined;
  if (npm === undefined)
    result = await install({ vfs, cwd: input.cwd, registry, runtimeTier: 'no-coi' });
  else {
    const installed = await executeNpmInstallOperation(npm.request, npm.context, {
      vfs,
      registry,
      runtimeTier: 'no-coi',
    });
    if ('status' in installed || installed.packageJsonText === null)
      throw new Error('Toolchain installation requires a project package.json');
    result = installed.result;
    packageJsonText = installed.packageJsonText;
  }
  await finalizePackageInstallFiles({ root: input.cwd });
  const bindings: readonly WorkbenchRuntimeBinding[] = Object.freeze(
    shadowSubstitutionPlanForInstallResult(result).bindings.map((binding) =>
      Object.freeze({
        adapterId: binding.adapterId,
        packagePath: normalizePath(`${input.cwd}/${binding.packagePath}`),
      }),
    ),
  );
  return {
    bindings,
    packages: result.packages.length,
    ...(packageJsonText === undefined ? {} : { packageJsonText }),
  };
}
