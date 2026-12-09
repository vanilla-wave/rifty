/**
 * Linker — writes a resolved set of packages into `node_modules/`.
 *
 * Flat top level (npm v3+), first-seen-wins hoisting, nested placement for
 * conflicting versions (M11, 2026-05-27). Each `ResolvedPackage` carries its
 * `installPath` (hoisted `node_modules/<name>` or nested
 * `<parent>/.../node_modules/<name>`); the linker just writes the tarball
 * there. Placement is decided in `installer-walk.ts` (`walkAndPin`), not here.
 */

import { NotImplementedError } from '@riftydev/io';
import { builtinRecipeById } from '@riftydev/shadow-registry/internal';
import { type Vfs, joinPath, normalizePath } from '@riftydev/vfs';
import {
  type RegistryShadowEmbeddedSource,
  type ShadowSubstitutionLockfileTrace,
  type ShadowSubstitutionPlan,
  createShadowSubstitutionLockfileTrace,
  registryAcquisitionInstallPath,
} from './internal/shadow/planner.ts';
import { type NormalizedPackageBin, type PackageBin, normalizePackageBin } from './package-bin.ts';
import { matchesRange } from './semver.ts';

export { normalizePackageBin } from './package-bin.ts';

export interface ResolvedPackage {
  name: string;
  version: string;
  files: Record<string, Uint8Array>;
  /** File modes other than a fresh file's 0o644, by `files` key (ADR-0596). */
  modes?: Readonly<Record<string, number>>;
  /** Direct dependencies (already resolved transitively elsewhere). */
  dependencies: Record<string, string>;
  /** Raw npm package `bin` metadata. */
  bin?: PackageBin;
  /**
   * Project-root-relative write path (e.g. `node_modules/express` or
   * `node_modules/finalhandler/node_modules/ms`). Filled by `walkAndPin`
   * (M11 install nesting). Optional for pre-M11 callers — absent falls back
   * to flat `node_modules/<name>`.
   */
  installPath?: string;
}

export type NormalizedResolvedPackage = Omit<ResolvedPackage, 'bin'> & {
  bin?: NormalizedPackageBin;
};

export interface PreparedInstallPackage<TPackage extends ResolvedPackage = ResolvedPackage> {
  readonly package: TPackage;
  readonly relativePath: string;
  readonly nodeModulesDir: string;
}

export interface PackageBinSource {
  readonly package: Readonly<Pick<ResolvedPackage, 'name' | 'bin'>>;
  readonly nodeModulesDir: string;
}

export interface PackageBinClaim {
  readonly nodeModulesDir: string;
  readonly command: string;
  readonly owner: string;
  readonly target: string;
}

type PackageBinClaimSet = 'current' | 'prior';

type PackageBinCollision =
  | {
      readonly invariant: 'claim-uniqueness';
      readonly claimSet: PackageBinClaimSet;
      readonly nodeModulesDir: string;
      readonly command: string;
      readonly firstOwner: string;
      readonly secondOwner: string;
    }
  | {
      readonly invariant: 'prior-owner-continuity';
      readonly nodeModulesDir: string;
      readonly command: string;
      readonly priorOwner: string;
      readonly currentOwner: string | null;
    };

function packageBinCollisionError(input: PackageBinCollision): NotImplementedError {
  const detail =
    input.invariant === 'claim-uniqueness'
      ? `invariant=${input.invariant} claimSet=${input.claimSet} nodeModulesDir=${input.nodeModulesDir} command=${input.command} firstOwner=${input.firstOwner} secondOwner=${input.secondOwner}`
      : `invariant=${input.invariant} nodeModulesDir=${input.nodeModulesDir} command=${input.command} priorOwner=${input.priorOwner} currentOwner=${input.currentOwner ?? '<none>'}`;
  return new NotImplementedError('npm-client.bin-collision-reify', detail);
}

export function normalizePackageBinSource(source: PackageBinSource): readonly PackageBinClaim[] {
  const pkg = source.package;
  const claims: PackageBinClaim[] = [];
  for (const [command, target] of Object.entries(normalizePackageBin(pkg.name, pkg.bin) ?? {})) {
    claims.push({
      nodeModulesDir: source.nodeModulesDir,
      command,
      owner: pkg.name,
      target,
    });
  }
  return claims;
}

export function normalizePackageBinSources(
  sources: readonly PackageBinSource[],
): readonly PackageBinClaim[] {
  const claims: PackageBinClaim[] = [];
  for (const source of sources) {
    for (const claim of normalizePackageBinSource(source)) claims.push(claim);
  }
  return claims;
}

export function preflightPackageBins(
  currentSources: readonly PackageBinSource[],
  priorSources: readonly PackageBinSource[] = [],
): readonly PackageBinClaim[] {
  const current = normalizePackageBinSources(currentSources);
  const prior = normalizePackageBinSources(priorSources);
  const currentByScope = indexPackageBinClaims(current, 'current');
  const priorByScope = indexPackageBinClaims(prior, 'prior');

  for (const [nodeModulesDir, priorCommands] of priorByScope) {
    const currentCommands = currentByScope.get(nodeModulesDir);
    for (const [command, priorClaim] of priorCommands) {
      const currentClaim = currentCommands?.get(command);
      if (!currentClaim || currentClaim.owner !== priorClaim.owner) {
        throw packageBinCollisionError({
          invariant: 'prior-owner-continuity',
          nodeModulesDir,
          command,
          priorOwner: priorClaim.owner,
          currentOwner: currentClaim?.owner ?? null,
        });
      }
    }
  }
  return current;
}

function indexPackageBinClaims(
  claims: readonly PackageBinClaim[],
  claimSet: PackageBinClaimSet,
): Map<string, Map<string, PackageBinClaim>> {
  const byScope = new Map<string, Map<string, PackageBinClaim>>();
  for (const claim of claims) {
    let byCommand = byScope.get(claim.nodeModulesDir);
    if (!byCommand) {
      byCommand = new Map();
      byScope.set(claim.nodeModulesDir, byCommand);
    }
    const firstClaim = byCommand.get(claim.command);
    if (firstClaim !== undefined) {
      throw packageBinCollisionError({
        invariant: 'claim-uniqueness',
        claimSet,
        nodeModulesDir: claim.nodeModulesDir,
        command: claim.command,
        firstOwner: firstClaim.owner,
        secondOwner: claim.owner,
      });
    }
    byCommand.set(claim.command, claim);
  }
  return byScope;
}

export function preflightPackageInstallPaths<TPackage extends ResolvedPackage>(
  packages: readonly TPackage[],
): readonly PreparedInstallPackage<TPackage>[] {
  const prepared: PreparedInstallPackage<TPackage>[] = [];
  for (const pkg of packages) {
    const rawPath = pkg.installPath;
    const relativePath = rawPath ?? `node_modules/${pkg.name}`;
    const suffix = `node_modules/${pkg.name}`;
    if (
      !relativePath.startsWith('node_modules/') ||
      normalizePath(relativePath) !== relativePath ||
      (relativePath !== suffix && !relativePath.endsWith(`/${suffix}`))
    ) {
      throw invalidPackageInstallPath(relativePath, pkg.name);
    }
    prepared.push({
      package: pkg,
      relativePath,
      nodeModulesDir: relativePath.slice(0, relativePath.length - pkg.name.length - 1),
    });
  }
  return prepared;
}

function invalidPackageInstallPath(path: string, packageName: string): Error {
  return Object.assign(new Error(`Invalid package installPath for ${packageName}: ${path}`), {
    code: 'EINVALIDPACKAGETAR' as const,
    path,
  });
}

export async function link(
  vfs: Vfs,
  root: string,
  packages: readonly ResolvedPackage[],
): Promise<void> {
  const prepared = preflightPackageInstallPaths(packages);
  await linkPreparedInstallTree(vfs, root, prepared, () => {});
}

/**
 * Installer-owned cancellable entry. Kept off `src/index.ts`: cancellation
 * enters the public package through `InstallOptions.signal` (ADR-0314).
 */
export async function linkInstallTree(
  vfs: Vfs,
  root: string,
  packages: readonly ResolvedPackage[],
  checkpoint: () => void,
): Promise<void> {
  try {
    checkpoint();
    const prepared = preflightPackageInstallPaths(packages);
    await linkPreparedInstallTree(vfs, root, prepared, checkpoint);
  } catch (error) {
    checkpoint();
    throw error;
  }
}

export async function linkPreparedInstallTree(
  vfs: Vfs,
  root: string,
  packages: readonly PreparedInstallPackage[],
  checkpoint: () => void,
  priorSources: readonly PackageBinSource[] = [],
): Promise<void> {
  checkpoint();
  const claims = preflightPackageBins(packages, priorSources);
  await linkInstallPackageFiles(vfs, root, packages, checkpoint);
  await linkInstallPackageBins(vfs, root, claims, checkpoint);
}

export async function linkInstallPackageFiles(
  vfs: Vfs,
  root: string,
  packages: readonly PreparedInstallPackage[],
  checkpoint: () => void,
): Promise<void> {
  const nodeModules = joinPath(root, 'node_modules');
  await vfs.mkdir(nodeModules, { recursive: true });
  checkpoint();
  for (const prepared of packages) {
    checkpoint();
    const pkg = prepared.package;
    const target = joinPath(root, prepared.relativePath);
    const entries = Object.entries(pkg.files);
    // #7 (perf-audit 2026-06-05): dedup distinct parent dirs into a Set (O(M*D)
    // per-file mkdir -> O(K) distinct mkdirs), then fan out the writes. Pre-create
    // ALL distinct dirs FIRST (serial) so no parallel write races a missing dir;
    // the writes are an independent write-only fan-out into already-created dirs,
    // so the settled write batch is order-independent and final state is identical.
    const dirs = new Set<string>([target]);
    const writes: Array<[string, Uint8Array]> = [];
    for (const [entryPath, data] of entries) {
      const fullPath = joinPath(target, entryPath);
      dirs.add(fullPath.slice(0, fullPath.lastIndexOf('/')));
      writes.push([fullPath, data]);
    }
    for (const dir of dirs) {
      await vfs.mkdir(dir, { recursive: true });
      checkpoint();
    }
    const failures: unknown[] = [];
    await Promise.allSettled(
      writes.map(async ([fullPath, data]) => {
        try {
          await vfs.writeFile(fullPath, data);
        } catch (error) {
          if (failures.length === 0) failures.push(error);
          throw error;
        }
      }),
    );
    checkpoint();
    if (failures.length > 0) throw failures[0];
    for (const [entryPath, mode] of Object.entries(pkg.modes ?? {})) {
      await vfs.chmod(joinPath(target, entryPath), mode);
      checkpoint();
    }
  }
}

/** bin-links `fixBin`: `0o777 & ~umask` on each linked bin's target. */
const EXEC_MODE = 0o755;

const shimEncoder = new TextEncoder();

export async function linkInstallPackageBins(
  vfs: Vfs,
  root: string,
  claims: readonly PackageBinClaim[],
  checkpoint: () => void,
): Promise<void> {
  for (const claim of claims) {
    checkpoint();
    const binDir = joinPath(root, claim.nodeModulesDir, '.bin');
    await vfs.mkdir(binDir, { recursive: true });
    checkpoint();
    // Existence check: a manifest pointing at a file the tarball lacks fails
    // loudly here rather than at first exec.
    const targetPath = joinPath(root, claim.nodeModulesDir, claim.owner, claim.target);
    await vfs.readFile(targetPath);
    checkpoint();
    await vfs.chmod(targetPath, EXEC_MODE);
    checkpoint();
    // Launcher shim, NOT a byte copy: a copy breaks the moment the bin does a relative
    // require/import (vite's bin/vite.js loads '../dist/...'). npm writes a link here; what
    // npm-client places stays as it was (ADR-0596). Dynamic import() loads CJS and ESM targets.
    const shim = `#!/usr/bin/env node\nimport('../${claim.owner}/${claim.target}');\n`;
    const shimPath = joinPath(binDir, claim.command);
    await vfs.writeFile(shimPath, shimEncoder.encode(shim));
    await vfs.chmod(shimPath, EXEC_MODE);
    checkpoint();
  }
}

/** Lockfile shape — npm-compatible "v3"-ish subset. */
export interface Lockfile {
  name: string;
  version: string;
  lockfileVersion: 3;
  requires: true;
  packages: Record<string, LockfileEntry>;
  readonly rifty?: Readonly<{
    shadowSubstitutions: ShadowSubstitutionLockfileTrace;
  }>;
}

export interface LockfileEntry {
  /** Registry package name when the dependency key is an npm alias. */
  name?: string;
  version: string;
  resolved?: string;
  integrity?: string;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  cpu?: string[];
  os?: string[];
  bundleDependencies?: string[];
  inBundle?: boolean;
  bin?: NormalizedPackageBin;
  /**
   * Persisted so the fast path can run the post-install missing-peer warn
   * pass without re-fetching every packument. npm stores `peerDependencies`
   * on lockfile v3 entries since v7, so this stays compatible with their
   * tooling (readers ignore unknown fields).
   */
  peerDependencies?: Record<string, string>;
  /** Exact built-in recipe attested by `lockfile.rifty.shadowSubstitutions`. */
  riftyShadowRecipe?: string;
}

type LockfilePackage = ResolvedPackage & {
  registryName?: string;
  resolved?: string;
  integrity?: string;
  peerDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  cpu?: string[];
  os?: string[];
};

export interface RootLockfileDependencyMaps {
  readonly dependencies: Readonly<Record<string, string>>;
  readonly devDependencies: Readonly<Record<string, string>>;
  readonly optionalDependencies: Readonly<Record<string, string>>;
}

/**
 * Build a v3 lockfile from the resolved package set. Each non-root entry
 * carries `resolved` (tarball URL) and `integrity` so subsequent installs
 * hit the tarball cache (ADR-0023) without re-resolving. `peerDependencies`
 * is persisted so the lockfile fast path runs the same missing-peer warn
 * pass as the live-resolve path (closes D-F drift, 2026-05-26).
 */
export function buildLockfile(
  rootName: string,
  rootVersion: string,
  packages: readonly (ResolvedPackage & {
    resolved?: string;
    integrity?: string;
    peerDependencies?: Record<string, string>;
  })[],
): Lockfile {
  return buildPreparedLockfile(rootName, rootVersion, preflightPackageInstallPaths(packages));
}

function buildPreparedLockfile(
  rootName: string,
  rootVersion: string,
  packages: readonly PreparedInstallPackage<LockfilePackage>[],
  rootDependencyMaps?: RootLockfileDependencyMaps,
): Lockfile {
  // Standalone callers have only placement facts; install() supplies the
  // root's declared maps so hoisting never manufactures root authority.
  const flatTopLevel: Record<string, string> = {};
  for (const { package: p, relativePath } of packages) {
    if (relativePath === `node_modules/${p.name}`) {
      flatTopLevel[p.name] = p.version;
    }
  }
  const rootDependencies = rootDependencyMaps?.dependencies ?? flatTopLevel;
  const rootEntry: LockfileEntry = {
    version: rootVersion,
    ...(rootDependencyMaps === undefined || Object.keys(rootDependencies).length > 0
      ? { dependencies: { ...rootDependencies } }
      : {}),
  };
  if (rootDependencyMaps && Object.keys(rootDependencyMaps.devDependencies).length > 0) {
    rootEntry.devDependencies = { ...rootDependencyMaps.devDependencies };
  }
  if (rootDependencyMaps && Object.keys(rootDependencyMaps.optionalDependencies).length > 0) {
    rootEntry.optionalDependencies = { ...rootDependencyMaps.optionalDependencies };
  }
  const lf: Lockfile = {
    name: rootName,
    version: rootVersion,
    lockfileVersion: 3,
    requires: true,
    packages: {
      '': rootEntry,
    },
  };
  for (const { package: p, relativePath } of packages) {
    const entry: LockfileEntry = {
      version: p.version,
      dependencies: p.dependencies,
    };
    if (p.registryName) entry.name = p.registryName;
    if (p.resolved) entry.resolved = p.resolved;
    if (p.integrity) entry.integrity = p.integrity;
    const bin = normalizePackageBin(p.name, p.bin);
    if (bin) entry.bin = bin;
    if (p.optionalDependencies && Object.keys(p.optionalDependencies).length > 0) {
      entry.optionalDependencies = p.optionalDependencies;
    }
    if (p.peerDependencies && Object.keys(p.peerDependencies).length > 0) {
      entry.peerDependencies = p.peerDependencies;
    }
    if (p.cpu !== undefined) entry.cpu = p.cpu;
    if (p.os !== undefined) entry.os = p.os;
    // Key by installPath so npm's resolver (and the lockfile fast-path)
    // can distinguish a nested copy from its flat counterpart.
    lf.packages[relativePath] = entry;
  }
  return lf;
}

/** Installer-only writer: root trace and per-entry markers form one replay fact. */
export function buildInstallLockfile(
  rootName: string,
  rootVersion: string,
  packages: Parameters<typeof buildLockfile>[2],
  planValue: ShadowSubstitutionPlan,
  embeddedSources: readonly RegistryShadowEmbeddedSource[] = [],
  rootDependencyMaps?: RootLockfileDependencyMaps,
): Lockfile {
  const prepared = preflightPackageInstallPaths(packages);
  return buildPreparedInstallLockfile(
    rootName,
    rootVersion,
    prepared,
    planValue,
    embeddedSources,
    rootDependencyMaps,
  );
}

export function buildPreparedInstallLockfile(
  rootName: string,
  rootVersion: string,
  packages: readonly PreparedInstallPackage<LockfilePackage>[],
  planValue: ShadowSubstitutionPlan,
  embeddedSources: readonly RegistryShadowEmbeddedSource[] = [],
  rootDependencyMaps?: RootLockfileDependencyMaps,
): Lockfile {
  const plan = planValue;
  if (!Object.isFrozen(plan) || !Object.isFrozen(plan.substitutions)) {
    throw new TypeError('trusted installer shadow plan invariant failed');
  }
  const lockfile = buildPreparedLockfile(rootName, rootVersion, packages, rootDependencyMaps);
  appendRegistryShadowEmbeddedSources(lockfile, plan, embeddedSources);
  return recordShadowSubstitutionPlan(lockfile, plan);
}

/** One receipt writer for installs and current-catalog tier projection. */
export function recordShadowSubstitutionPlan(
  lockfile: Lockfile,
  plan: ShadowSubstitutionPlan,
): Lockfile {
  if (!Object.isFrozen(plan) || !Object.isFrozen(plan.substitutions)) {
    throw new TypeError('trusted installer shadow plan invariant failed');
  }
  for (const substitution of plan.substitutions) {
    const recipe = builtinRecipeById(substitution.substitutionId, substitution.trigger.version);
    if (!recipe) {
      throw new NotImplementedError(
        `shadow-registry.substitutionRecipe.${substitution.substitutionId}`,
      );
    }
    let entry = lockfile.packages[substitution.materialization.installPath];
    if (!entry) {
      entry = { version: substitution.materialization.version };
      lockfile.packages[substitution.materialization.installPath] = entry;
    } else if (entry.version !== substitution.materialization.version) {
      throw new TypeError(`shadow substitution ${substitution.substitutionId} entry drifted`);
    }
    if (Object.keys(recipe.materialization.bin).length === 0) Reflect.deleteProperty(entry, 'bin');
    else entry.bin = { ...recipe.materialization.bin };
    entry.riftyShadowRecipe = substitution.substitutionId;
  }
  if (plan.substitutions.length === 0) return lockfile;
  return {
    ...lockfile,
    rifty: {
      shadowSubstitutions: createShadowSubstitutionLockfileTrace(plan, lockfile),
    },
  };
}

function appendRegistryShadowEmbeddedSources(
  lockfile: Lockfile,
  plan: ShadowSubstitutionPlan,
  embeddedSources: readonly RegistryShadowEmbeddedSource[],
): void {
  const remainingSources = [...embeddedSources];
  for (const substitution of plan.substitutions) {
    if (substitution.acquisition.kind !== 'registry') continue;
    const recipe = builtinRecipeById(substitution.substitutionId, substitution.trigger.version);
    if (!recipe) {
      throw new NotImplementedError(
        `shadow-registry.substitutionRecipe.${substitution.substitutionId}`,
      );
    }
    if (recipe.acquisition.kind !== 'registry') {
      throw new TypeError(`shadow substitution ${substitution.substitutionId} acquisition drifted`);
    }
    if (recipe.acquisition.dependencyProjection?.bundledDependencies.length === 0) continue;

    const acquisitionInstallPath = registryAcquisitionInstallPath(substitution);
    const matchingIndexes = remainingSources.flatMap((source, index) =>
      source.acquisitionInstallPath === acquisitionInstallPath ? [index] : [],
    );
    if (matchingIndexes.length !== 1) {
      throw new TypeError(
        `shadow substitution ${substitution.substitutionId} embedded source count drifted`,
      );
    }
    const sourceIndex = matchingIndexes[0];
    if (sourceIndex === undefined) {
      throw new TypeError(
        `shadow substitution ${substitution.substitutionId} embedded source count drifted`,
      );
    }
    const source = remainingSources[sourceIndex];
    if (source === undefined) {
      throw new TypeError(
        `shadow substitution ${substitution.substitutionId} embedded source count drifted`,
      );
    }
    remainingSources.splice(sourceIndex, 1);
    const projection = recipe.acquisition.dependencyProjection ?? source.projection;
    if (!projection) throw new TypeError('range recipe metadata is missing');
    const bundledNames = projection.bundledDependencies;

    const dependenciesByName = new Map(
      source.dependencies.map((dependency) => [dependency.name, dependency]),
    );
    if (
      dependenciesByName.size !== source.dependencies.length ||
      dependenciesByName.size !== bundledNames.length
    ) {
      throw new TypeError(
        `shadow substitution ${substitution.substitutionId} embedded dependencies drifted`,
      );
    }
    const parentEntry = lockfile.packages[acquisitionInstallPath];
    if (!parentEntry || parentEntry.version !== substitution.acquisition.version) {
      throw new TypeError(
        `shadow substitution ${substitution.substitutionId} acquisition entry drifted`,
      );
    }

    for (const name of bundledNames) {
      const range = projection.dependencies[name] ?? projection.optionalDependencies[name];
      const dependency = dependenciesByName.get(name);
      const installPath = `${acquisitionInstallPath}/node_modules/${name}`;
      if (
        range === undefined ||
        dependency?.range !== range ||
        dependency.installPath !== installPath ||
        !matchesRange(dependency.version, range) ||
        (parentEntry.dependencies?.[name] ?? parentEntry.optionalDependencies?.[name]) !== range ||
        Object.hasOwn(lockfile.packages, installPath)
      ) {
        throw new TypeError(
          `shadow substitution ${substitution.substitutionId} embedded dependency ${name} drifted`,
        );
      }
    }

    if (bundledNames.length > 0) parentEntry.bundleDependencies = [...bundledNames];
    for (const name of bundledNames) {
      const dependency = dependenciesByName.get(name);
      if (!dependency) {
        throw new TypeError(
          `shadow substitution ${substitution.substitutionId} embedded dependency ${name} drifted`,
        );
      }
      lockfile.packages[dependency.installPath] = { version: dependency.version, inBundle: true };
    }
  }
  if (remainingSources.length > 0) {
    throw new TypeError('shadow embedded source facts do not match the installer plan');
  }
}
