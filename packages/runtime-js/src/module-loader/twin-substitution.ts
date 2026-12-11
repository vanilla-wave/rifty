import { NotImplementedError } from '@riftydev/io';
import { type FsSync, joinPath } from '@riftydev/vfs';

export interface TwinRedirectRule {
  readonly packageName: string;
  readonly admittedRange: string;
  readonly redirects: Readonly<Record<string, string>>;
  readonly twin: {
    readonly packageName: string;
    readonly version: 'same-as-trigger';
  };
}

export type EnsureTwinFn = (packageName: string, version: string) => string | null | undefined;

export interface TwinRedirectEvent {
  readonly from: string;
  readonly to: string;
  readonly packageName: string;
  readonly version: string;
  readonly twinPackageName: string;
  readonly twinVersion: string;
}

export interface TwinSubstitutionOptions {
  readonly catalogue: readonly TwinRedirectRule[];
  readonly ensureTwin: EnsureTwinFn;
  readonly onRedirect?: (event: TwinRedirectEvent) => void;
}

export interface TwinSubstitutionHook {
  redirect(
    realPath: string,
    readPackageManifest: (manifestPath: string) => { readonly version?: string } | null,
  ): string | undefined;
  clearCaches(): void;
}

interface PackageOwner {
  readonly packageName: string;
  readonly packageDir: string;
  readonly subpath: string;
}

const NODE_MODULES_SEGMENT = '/node_modules/';

/**
 * Extract the owning package of a canonical real path by locating the last
 * `/node_modules/<pkg>/` segment (matches both flat npm and `.pnpm` trees).
 */
export function resolvePackageOwner(realPath: string): PackageOwner | null {
  const marker = realPath.lastIndexOf(NODE_MODULES_SEGMENT);
  if (marker === -1) return null;
  const after = realPath.slice(marker + NODE_MODULES_SEGMENT.length);
  const firstSlash = after.indexOf('/');
  if (firstSlash <= 0) return null;
  let packageName: string;
  let subpath: string;
  if (after.charCodeAt(0) === 0x40 /* @ */) {
    const secondSlash = after.indexOf('/', firstSlash + 1);
    if (secondSlash <= firstSlash + 1) return null;
    packageName = after.slice(0, secondSlash);
    subpath = after.slice(secondSlash + 1);
  } else {
    packageName = after.slice(0, firstSlash);
    subpath = after.slice(firstSlash + 1);
  }
  if (subpath.length === 0) return null;
  const packageDir = `${realPath.slice(0, marker + NODE_MODULES_SEGMENT.length)}${packageName}`;
  return { packageName, packageDir, subpath };
}

interface Semver {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
  readonly pre: string;
}

function parseSemver(input: string): Semver | null {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(input.trim());
  if (m === null) return null;
  return {
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
    pre: m[4] ?? '',
  };
}

function comparePre(a: string, b: string): number {
  const as = a.split('.');
  const bs = b.split('.');
  const len = Math.min(as.length, bs.length);
  for (let i = 0; i < len; i += 1) {
    const ai = as[i] as string;
    const bi = bs[i] as string;
    if (ai === bi) continue;
    const aNum = /^\d+$/.test(ai);
    const bNum = /^\d+$/.test(bi);
    if (aNum && bNum) return Number(ai) - Number(bi);
    if (aNum) return -1;
    if (bNum) return 1;
    return ai < bi ? -1 : 1;
  }
  return as.length - bs.length;
}

function compareSemver(a: Semver, b: Semver): number {
  if (a.major !== b.major) return a.major - b.major;
  if (a.minor !== b.minor) return a.minor - b.minor;
  if (a.patch !== b.patch) return a.patch - b.patch;
  if (a.pre === b.pre) return 0;
  if (a.pre === '') return 1;
  if (b.pre === '') return -1;
  return comparePre(a.pre, b.pre);
}

function matchComparator(v: Semver, cmp: string): boolean {
  if (cmp.startsWith('^')) {
    const base = parseSemver(cmp.slice(1));
    if (base === null) return false;
    const upper: Semver =
      base.major > 0
        ? { major: base.major + 1, minor: 0, patch: 0, pre: '' }
        : base.minor > 0
          ? { major: 0, minor: base.minor + 1, patch: 0, pre: '' }
          : { major: 0, minor: 0, patch: base.patch + 1, pre: '' };
    return compareSemver(v, base) >= 0 && compareSemver(v, upper) < 0;
  }
  if (cmp.startsWith('~')) {
    const base = parseSemver(cmp.slice(1));
    if (base === null) return false;
    const upper: Semver = { major: base.major, minor: base.minor + 1, patch: 0, pre: '' };
    return compareSemver(v, base) >= 0 && compareSemver(v, upper) < 0;
  }
  const m = /^(>=|<=|>|<|=)?(.+)$/.exec(cmp);
  if (m === null) return false;
  const op = m[1] ?? '=';
  const base = parseSemver(m[2] as string);
  if (base === null) return false;
  const diff = compareSemver(v, base);
  if (op === '>=') return diff >= 0;
  if (op === '<=') return diff <= 0;
  if (op === '>') return diff > 0;
  if (op === '<') return diff < 0;
  return diff === 0;
}

/** Check whether a full semver string satisfies an npm range (`^`, `~`, comparators, `||`). */
export function satisfiesTwinRange(version: string, range: string): boolean {
  const v = parseSemver(version);
  if (v === null) return false;
  for (const rawBranch of range.split('||')) {
    const branch = rawBranch.trim().replace(/([<>=^~])\s+/g, '$1');
    if (branch.length === 0) continue;
    const comparators = branch.split(/\s+/);
    if (!comparators.every((cmp) => matchComparator(v, cmp))) continue;
    if (v.pre !== '') {
      const preAllowed = comparators.some((cmp) => {
        const base = parseSemver(cmp.replace(/^(>=|<=|>|<|=|\^|~)/, ''));
        return (
          base !== null &&
          base.pre !== '' &&
          base.major === v.major &&
          base.minor === v.minor &&
          base.patch === v.patch
        );
      });
      if (!preAllowed) continue;
    }
    return true;
  }
  return false;
}

export function createTwinSubstitutionHook(
  vfs: FsSync,
  options: TwinSubstitutionOptions,
): TwinSubstitutionHook {
  const rulesByPackage = new Map<string, TwinRedirectRule>();
  for (const rule of options.catalogue) {
    rulesByPackage.set(rule.packageName, rule);
  }
  const ensuredRoots = new Map<string, string>();

  return {
    clearCaches() {
      ensuredRoots.clear();
    },
    redirect(realPath, readPackageManifest) {
      const owner = resolvePackageOwner(realPath);
      if (owner === null) return undefined;
      const rule = rulesByPackage.get(owner.packageName);
      if (rule === undefined) return undefined;
      if (!Object.prototype.hasOwnProperty.call(rule.redirects, owner.subpath)) return undefined;
      const twinSubpath = rule.redirects[owner.subpath] as string;

      const manifest = readPackageManifest(joinPath(owner.packageDir, 'package.json'));
      const version = typeof manifest?.version === 'string' ? manifest.version.trim() : '';
      if (!satisfiesTwinRange(version, rule.admittedRange)) {
        const label = version.length > 0 ? version : 'unknown';
        throw new NotImplementedError(
          `twin-catalogue.${owner.packageName}@${label}.range`,
          `installed ${owner.packageName}@${label} is outside admitted twin range ${rule.admittedRange}`,
        );
      }

      const twinPackageName = rule.twin.packageName;
      const twinVersion = version;
      const cacheKey = `${twinPackageName}@${twinVersion}`;
      let twinRoot = ensuredRoots.get(cacheKey);
      if (twinRoot === undefined) {
        const resolved = options.ensureTwin(twinPackageName, twinVersion);
        if (
          typeof resolved !== 'string' ||
          resolved.length === 0 ||
          vfs.statSyncOrNull(resolved)?.isDirectory !== true
        ) {
          throw new NotImplementedError(
            `twin-catalogue.${owner.packageName}@${version}.missing-twin`,
            `twin package ${twinPackageName}@${twinVersion} is absent from the VFS`,
          );
        }
        twinRoot = resolved;
        ensuredRoots.set(cacheKey, twinRoot);
      }

      const targetPath = joinPath(twinRoot, twinSubpath);
      if (vfs.statSyncOrNull(targetPath)?.isFile !== true) {
        throw new NotImplementedError(
          `twin-catalogue.${owner.packageName}@${version}.entry-drift`,
          `twin ${twinPackageName}@${twinVersion} at ${twinRoot} lacks expected entry ${twinSubpath}`,
        );
      }

      options.onRedirect?.({
        from: realPath,
        to: targetPath,
        packageName: owner.packageName,
        version,
        twinPackageName,
        twinVersion,
      });
      return targetPath;
    },
  };
}
