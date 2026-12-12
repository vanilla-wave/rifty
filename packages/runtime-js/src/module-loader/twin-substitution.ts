import { NotImplementedError } from '@riftydev/io';
import { type FsSync, joinPath } from '@riftydev/vfs';
import satisfies from 'semver/functions/satisfies.js';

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

interface PackageScope {
  readonly dir: string;
  readonly pkg: { readonly name?: string; readonly version?: string };
}

export interface TwinSubstitutionHook {
  redirect(realPath: string, owner: PackageScope | null): string | undefined;
  clearCaches(): void;
}

const utf8 = new TextDecoder();

function matchesTwin(vfs: FsSync, root: string, name: string, version: string): boolean {
  const path = joinPath(root, 'package.json');
  if (!vfs.statSyncOrNull(path)?.isFile) return false;
  const bytes = vfs.readFileBytesSync(path);
  try {
    const manifest = JSON.parse(utf8.decode(bytes)) as PackageScope['pkg'] | null;
    return manifest?.name === name && manifest.version === version;
  } catch {
    return false;
  }
}

export function createTwinSubstitutionHook(
  vfs: FsSync,
  options: TwinSubstitutionOptions,
): TwinSubstitutionHook {
  const rules = new Map(options.catalogue.map((rule) => [rule.packageName, rule]));
  const roots = new Map<string, string>();

  return {
    clearCaches: () => roots.clear(),
    redirect(realPath, owner) {
      // The resolver already found the real file's scope, including links and npm aliases.
      if (!owner || typeof owner.pkg.name !== 'string') return;
      const packageName = owner.pkg.name;
      const rule = rules.get(packageName);
      if (!rule) return;
      const subpath = realPath.slice(owner.dir === '/' ? 1 : owner.dir.length + 1);
      if (!Object.hasOwn(rule.redirects, subpath)) return;
      const version = typeof owner.pkg.version === 'string' ? owner.pkg.version.trim() : '';
      const feature = `twin-catalogue.${packageName}@${version || 'unknown'}`;
      if (!satisfies(version, rule.admittedRange)) {
        throw new NotImplementedError(
          `${feature}.range`,
          `outside admitted range ${rule.admittedRange}`,
        );
      }

      const twin = rule.twin.packageName;
      const key = `${twin}@${version}`;
      // A materialized root may be replaced independently of the loader's manifest cache.
      const root = roots.get(key) ?? options.ensureTwin(twin, version);
      if (!root || !matchesTwin(vfs, root, twin, version)) {
        roots.delete(key);
        throw new NotImplementedError(`${feature}.missing-twin`, `expected ${key} on the VFS`);
      }
      const target = joinPath(vfs.realpathSync(root), rule.redirects[subpath] as string);
      if (!vfs.statSyncOrNull(target)?.isFile || vfs.realpathSync(target) !== target) {
        roots.delete(key);
        throw new NotImplementedError(
          `${feature}.entry-drift`,
          `${key} lacks expected file ${target}`,
        );
      }
      roots.set(key, root);
      options.onRedirect?.({
        from: realPath,
        to: target,
        packageName,
        version,
        twinPackageName: twin,
        twinVersion: version,
      });
      return target;
    },
  };
}
