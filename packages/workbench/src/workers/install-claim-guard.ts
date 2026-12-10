import { type FsSync, VfsError, isAbsolute, joinPath, normalizePath } from '@riftydev/vfs';
import { isInstallStampPath } from '../glue/install-stamp.ts';
import { lstatOrNull } from '../glue/vfs-entries.ts';

/** One `cp -r` step; a link is copied as a link, never walked (ADR-0596). */
export type InstallClaimCopyEntry =
  | { readonly source: string; readonly target: string; readonly kind: 'file' | 'link' }
  | {
      readonly source: string;
      readonly target: string;
      readonly kind: 'dir';
      readonly mode?: number;
    };

/** Apply one plan entry through `fs` (Node `cpSync`: a link as a link, a directory with its mode). */
export function applyCopyEntry(fs: FsSync, entry: InstallClaimCopyEntry): void {
  if (entry.kind === 'dir') fs.mkdirSync(entry.target, { recursive: true, mode: entry.mode });
  else if (entry.kind === 'file') fs.copyFileSync(entry.source, entry.target);
  else {
    const existing = lstatOrNull(fs, entry.target);
    if (existing?.isDirectory) throw new VfsError('EISDIR', entry.target);
    if (existing !== null) fs.rmSync(entry.target, {});
    fs.symlinkSync(fs.readlinkSync(entry.source), entry.target);
  }
}

export function reservedInstallClaimError(path: string): VfsError {
  return new VfsError('EPERM', path, `EPERM: reserved install-stamp authority claim path: ${path}`);
}

export function canonicalClaimGuardPath(path: string): string {
  if (!isAbsolute(path)) throw new Error(`VFS path must be absolute (ADR-0199); got: '${path}'`);
  return normalizePath(path);
}

/** Shared claim ingress policy; no revision, journal, or dependency-byte tracking. */
export class InstallClaimGuard {
  constructor(private readonly fs: FsSync) {}

  assertPaths(paths: readonly string[]): void {
    const reserved = paths.map(canonicalClaimGuardPath).find(isInstallStampPath);
    if (reserved) throw reservedInstallClaimError(reserved);
  }

  copyPlan(source: string, target: string): readonly InstallClaimCopyEntry[] {
    const plan: InstallClaimCopyEntry[] = [];
    const visit = (currentSource: string, currentTarget: string): void => {
      if (isInstallStampPath(currentSource)) return;
      if (isInstallStampPath(currentTarget)) throw reservedInstallClaimError(currentTarget);
      const stat = this.fs.lstatSync(currentSource);
      if (!stat.isDirectory) {
        const kind = stat.isSymbolicLink === true ? 'link' : 'file';
        plan.push({ source: currentSource, target: currentTarget, kind });
        return;
      }
      plan.push({ source: currentSource, target: currentTarget, kind: 'dir', mode: stat.mode });
      for (const child of this.children(currentSource)) {
        visit(joinPath(currentSource, child.name), joinPath(currentTarget, child.name));
      }
    };
    visit(source, target);
    return plan;
  }

  firstInSubtree(root: string): string | null {
    if (isInstallStampPath(root)) return root;
    if (!lstatOrNull(this.fs, root)?.isDirectory) return null;
    for (const child of this.children(root)) {
      const found = this.firstInSubtree(joinPath(root, child.name));
      if (found) return found;
    }
    return null;
  }

  firstInTransfer(source: string, target: string): string | null {
    if (isInstallStampPath(source)) return source;
    if (isInstallStampPath(target)) return target;
    if (!this.fs.lstatSync(source).isDirectory) return null;
    for (const child of this.children(source)) {
      const found = this.firstInTransfer(
        joinPath(source, child.name),
        joinPath(target, child.name),
      );
      if (found) return found;
    }
    return null;
  }

  private children(path: string) {
    return [...this.fs.readdirSync(path)].sort((left, right) =>
      left.name.localeCompare(right.name),
    );
  }
}
