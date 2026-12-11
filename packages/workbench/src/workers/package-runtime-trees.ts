import {
  type ShadowSubstitutionPlan,
  planAppliedShadowSubstitutions,
  planShadowSubstitutionsFromLockfile,
} from '@riftydev/npm-client/internal';
import { normalizePath } from '@riftydev/vfs';
import type {
  PackageAcquisitionAdapter,
  PackageAcquisitionProject,
} from './package-acquisition-types.ts';

export type PublishedPackageTree = Readonly<{
  project: PackageAcquisitionProject;
  packageJsonText?: string;
  plan: ShadowSubstitutionPlan;
}>;

export type PublishedPackageTreeEntry = readonly [root: string, tree: PublishedPackageTree];

export async function composePackageTreeAncestry(
  ancestry: readonly PublishedPackageTreeEntry[],
): Promise<
  Readonly<{
    plan: ShadowSubstitutionPlan;
    runtimeBindings: readonly Readonly<{ adapterId: string; packagePath: string }>[];
  }>
> {
  const substitutions: ShadowSubstitutionPlan['substitutions'][number][] = [];
  const claimedInstallPaths = new Set<string>();
  const claimedAdapters = new Set<string>();
  const runtimeBindings: Array<Readonly<{ adapterId: string; packagePath: string }>> = [];
  for (const [root, published] of ancestry) {
    for (const binding of published.plan.bindings) {
      if (claimedAdapters.has(binding.adapterId)) continue;
      claimedAdapters.add(binding.adapterId);
      runtimeBindings.push(
        Object.freeze({
          adapterId: binding.adapterId,
          packagePath: normalizePath(`${root}/${binding.packagePath}`),
        }),
      );
    }
    for (const substitution of published.plan.substitutions) {
      const installPath = substitution.materialization.installPath;
      if (claimedInstallPaths.has(installPath)) continue;
      claimedInstallPaths.add(installPath);
      substitutions.push(substitution);
    }
  }

  const nearest = ancestry[0];
  if (nearest === undefined) throw new Error('package tree ancestry is empty');
  const exactPublished = ancestry.find(
    ([, published]) =>
      published.plan.substitutions.length === substitutions.length &&
      published.plan.substitutions.every(
        (substitution, index) => substitution === substitutions[index],
      ),
  )?.[1];
  const plan =
    exactPublished?.plan ??
    (substitutions.length === 0 ? nearest[1].plan : planAppliedShadowSubstitutions(substitutions));
  return Object.freeze({ plan, runtimeBindings: Object.freeze(runtimeBindings) });
}

export async function readTrustedPackageTree(
  project: PackageAcquisitionProject,
  adapter: PackageAcquisitionAdapter,
): Promise<PublishedPackageTree | null> {
  const readLock = adapter.readPackageLock;
  if (readLock === undefined) return null;
  try {
    const plan = planShadowSubstitutionsFromLockfile(await readLock(project));
    return Object.freeze({ project, plan });
  } catch {
    // Unusable lockfile metadata grants no bindings; child launch still proceeds.
    return null;
  }
}
