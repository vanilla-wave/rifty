import {
  type FsStat,
  type FsSync,
  type PersistFailureReport,
  type Vfs,
  type VfsDirent,
  VfsError,
  type VfsStat,
  asyncVfs,
  dirname,
  normalizePath,
} from '@riftydev/vfs';
import { setSyncMirror, syncStore } from '@riftydev/vfs/internal';

function workspaceSlug(workspaceId: string): string {
  const slug = workspaceId.replace(/[^A-Za-z0-9._-]/g, '_');
  return slug || 'default';
}

export function workspaceVfsPrefix(workspaceId: string): string {
  return `/workspaces/${workspaceSlug(workspaceId)}`;
}

function scopePath(prefix: string, path: string): string {
  const normalized = normalizePath(path);
  // Profile-wide owner metadata; project trees stay workspace-scoped.
  if (normalized === '/.rifty' || normalized.startsWith('/.rifty/')) return normalized;
  return normalized === '/' ? prefix : normalizePath(`${prefix}${normalized}`);
}

function unscopePath(prefix: string, path: string): string {
  const normalized = normalizePath(path);
  if (normalized === prefix) return '/';
  if (normalized.startsWith(`${prefix}/`)) return normalizePath(normalized.slice(prefix.length));
  return normalized;
}

/** A store over a store (ADR-0596): a link met is `ELINK` naming its scoped path. */
export class ScopedFsSync implements FsSync {
  constructor(
    private readonly inner: FsSync & {
      flush?: () => Promise<PersistFailureReport | undefined>;
      loadFixture?: (files: Readonly<Record<string, string>>) => void;
    },
    private readonly prefix: string,
  ) {}

  private map(path: string): string {
    return scopePath(this.prefix, path);
  }

  existsSync(path: string): boolean {
    return this.run(() => this.inner.existsSync(this.map(path)));
  }
  readFileBytesSync(path: string): Uint8Array {
    return this.run(() => this.inner.readFileBytesSync(this.map(path)));
  }
  readFileRangeSync(path: string, position: number, length: number): Uint8Array {
    return this.run(() => this.inner.readFileRangeSync(this.map(path), position, length));
  }
  writeFileSync(path: string, data: Uint8Array, mode?: number): void {
    this.run(() => this.inner.writeFileSync(this.map(path), data, mode));
  }
  writeFileRangeSync(path: string, data: Uint8Array, position: number | null): number {
    return this.inner.writeFileRangeSync(this.map(path), data, position);
  }
  syncFile(path: string): Promise<void> | undefined {
    return this.inner.syncFile(this.map(path));
  }
  readdirSync(path: string): readonly VfsDirent[] {
    return this.run(() => this.inner.readdirSync(this.map(path)));
  }
  mkdirSync(path: string, options: { recursive?: boolean; mode?: number }): void {
    this.run(() => this.inner.mkdirSync(this.map(path), options));
  }
  rmSync(path: string, options: { recursive?: boolean; force?: boolean }): void {
    this.run(() => this.inner.rmSync(this.map(path), options));
  }
  statSync(path: string): FsStat {
    return this.run(() => this.inner.statSync(this.map(path)));
  }
  statSyncOrNull(path: string): FsStat | null {
    return this.run(() => this.inner.statSyncOrNull(this.map(path)));
  }
  utimes(path: string, atimeMs: number, mtimeMs: number): void {
    this.run(() => this.inner.utimes(this.map(path), atimeMs, mtimeMs));
  }
  copyFileSync(src: string, dst: string): void {
    this.run(() => this.inner.copyFileSync(this.map(src), this.map(dst)));
  }
  cpSync(src: string, dst: string, options?: { recursive?: boolean }): void {
    this.run(() => this.inner.cpSync(this.map(src), this.map(dst), options));
  }
  renameSync(src: string, dst: string): void {
    this.run(() => this.inner.renameSync(this.map(src), this.map(dst)));
  }
  lstatSync(path: string): FsStat {
    return this.run(() => this.inner.lstatSync(this.map(path)));
  }
  readlinkSync(path: string): string {
    return this.run(() => this.inner.readlinkSync(this.map(path)));
  }
  symlinkSync(target: string, path: string): void {
    this.run(() => this.inner.symlinkSync(target, this.map(path)));
  }
  chmodSync(path: string, mode: number): void {
    this.run(() => this.inner.chmodSync(this.map(path), mode));
  }
  lutimesSync(path: string, atimeMs: number, mtimeMs: number): void {
    this.run(() => this.inner.lutimesSync(this.map(path), atimeMs, mtimeMs));
  }
  realpathSync(path: string): string {
    return this.run(() => unscopePath(this.prefix, this.inner.realpathSync(this.map(path))));
  }
  private run<T>(call: () => T): T {
    try {
      return call();
    } catch (error) {
      if (error instanceof VfsError && error.code === 'ELINK')
        throw new VfsError('ELINK', unscopePath(this.prefix, error.path), undefined, {
          cause: error,
        });
      throw error;
    }
  }
  loadFixture(files: Readonly<Record<string, string>>): void {
    const mapped: Record<string, string> = {};
    for (const [path, content] of Object.entries(files)) mapped[this.map(path)] = content;
    if (this.inner.loadFixture) {
      this.inner.loadFixture(mapped);
      return;
    }
    const enc = new TextEncoder();
    for (const [path, content] of Object.entries(mapped)) {
      this.inner.mkdirSync(dirname(path), { recursive: true });
      this.inner.writeFileSync(path, enc.encode(content));
    }
  }
  async flush(): Promise<PersistFailureReport | undefined> {
    const report = await this.inner.flush?.();
    if (!report) return undefined;
    const failures = report.failures.map((failure) => ({
      ...failure,
      path: unscopePath(this.prefix, failure.path),
    }));
    return {
      failures,
      total: report.total,
      anyFailure: (predicate) => {
        const mappedPredicate = (path: string): boolean =>
          predicate(unscopePath(this.prefix, path));
        if (report.anyFailure) return report.anyFailure(mappedPredicate);
        return report.failures.some((failure) => mappedPredicate(failure.path));
      },
    };
  }
}

export class ScopedVfs implements Vfs {
  constructor(
    private readonly inner: Vfs,
    private readonly prefix: string,
  ) {}

  private map(path: string): string {
    return scopePath(this.prefix, path);
  }

  readFile(path: string): Promise<Uint8Array> {
    return this.inner.readFile(this.map(path));
  }
  readFileText(path: string, encoding?: 'utf8'): Promise<string> {
    return this.inner.readFileText(this.map(path), encoding);
  }
  writeFile(path: string, data: Uint8Array | string): Promise<void> {
    return this.inner.writeFile(this.map(path), data);
  }
  readdir(path: string): Promise<readonly VfsDirent[]> {
    return this.inner.readdir(this.map(path));
  }
  mkdir(path: string, options?: { recursive?: boolean }): Promise<void> {
    return this.inner.mkdir(this.map(path), options);
  }
  rm(path: string, options?: { recursive?: boolean; force?: boolean }): Promise<void> {
    return this.inner.rm(this.map(path), options);
  }
  stat(path: string): Promise<VfsStat> {
    return this.inner.stat(this.map(path));
  }
  exists(path: string): Promise<boolean> {
    return this.inner.exists(this.map(path));
  }
  utimes(path: string, atimeMs: number, mtimeMs: number): Promise<void> {
    return this.inner.utimes(this.map(path), atimeMs, mtimeMs);
  }
  chmod(path: string, mode: number): Promise<void> {
    return this.inner.chmod(this.map(path), mode);
  }
  openReadable(
    path: string,
    opts?: { chunkSize?: number; start?: number; end?: number },
  ): Promise<ReadableStream<Uint8Array>> {
    return this.inner.openReadable(this.map(path), opts);
  }
}

export function scopeActiveVfsToWorkspace(workspaceId: string): string {
  const prefix = workspaceVfsPrefix(workspaceId);
  const scopedSync = new ScopedFsSync(syncStore(), prefix);
  const activeAsync = asyncVfs();
  const scopedAsync = activeAsync ? new ScopedVfs(activeAsync, prefix) : undefined;
  setSyncMirror(scopedSync, scopedAsync ? { async: scopedAsync } : {});
  scopedSync.mkdirSync('/', { recursive: true });
  return prefix;
}
