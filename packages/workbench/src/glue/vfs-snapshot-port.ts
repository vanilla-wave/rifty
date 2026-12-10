import { openHostBroadcastChannel } from '@riftydev/io';
/**
 * Worker → Page VFS snapshot bridge (ADR-0076).
 *
 * Reverse of {@link ./vfs-write-port.ts}: that mailbox carries editor writes
 * page→worker; this carries the worker's *project tree* worker→page so the
 * {@link ../components/FileExplorer.tsx | FileExplorer} can show the real Vite
 * project (which lives only in the worker realm's `syncMirror()`). One-way and
 * display-only — the page renders read-only and never writes back, so the
 * bi-directional-sync locking hazard from `vfs-write-port.ts` does not apply.
 *
 * `node_modules` and other heavy/derived dirs are excluded — the worker stays
 * source-of-truth for them and the page never reads them. Small text files
 * inline their bytes (editor can open read-only); large/binary send size only.
 *
 * Playground-local, not `@riftydev/net`: same as the write port — the wire
 * format is a `Vfs`-shaped concern and `@riftydev/net` does not depend on
 * `@riftydev/vfs`. Only `channelNameFor` is borrowed.
 */

import { channelNameFor } from '@riftydev/net';
import type { VfsDirent } from '@riftydev/vfs';
import { joinPath } from '@riftydev/vfs';
import { type OwnerBridgeKey, ownerBridgeChannelUrl } from './owner-bridge-key.ts';
import type { OwnerVfsRevisionFrame, PathVersion } from './owner-vfs-protocol.ts';

/** Dirs never walked into a snapshot — heavy or derived, not user project source. */
export const SNAPSHOT_EXCLUDE_DIRS: readonly string[] = ['node_modules', '.git', 'dist'];

/** Files at/under this many bytes ship their content; larger send size only. */
export const SNAPSHOT_MAX_CONTENT_BYTES = 128 * 1024;

/** One node of the project tree. Dirs carry no content; files may carry bytes. */
export interface VfsSnapshotEntry {
  readonly path: string;
  readonly kind: 'file' | 'dir';
  readonly size: number;
  /** Opaque owner-issued identity; content/size are never used as identity. */
  readonly version: PathVersion;
  /** Present for files small enough to inline (see {@link SNAPSHOT_MAX_CONTENT_BYTES}). */
  readonly content?: Uint8Array;
  /** Only valid reason for an owner-certified file to omit its bytes. */
  readonly contentOmitted?: 'size-cap';
}

/** A full-tree replace frame. The receiver swaps its store wholesale per frame. */
export interface VfsSnapshotFrame extends OwnerVfsRevisionFrame {
  readonly type: 'snapshot';
  readonly root: string;
  readonly entries: readonly VfsSnapshotEntry[];
  /** True when an excluded `node_modules` exists under root (so the UI can hint it). */
  readonly nodeModulesPresent: boolean;
}

/**
 * Page→owner readiness handshake frame (ADR-0146). The owner can't know when
 * the page has subscribed (one-way BroadcastChannel, no buffer); historically it
 * blind-republished on a `[300,1200,3000]ms` retry-storm. Instead the page posts
 * this once on subscribe and the owner replies with a fresh snapshot — pull, not
 * spray. Shares the snapshot channel; {@link subscribeVfsSnapshot} ignores it.
 */
export interface VfsSnapshotRequestFrame {
  readonly type: 'snapshot-req';
}

/** The narrow sync-mirror slice {@link collectSnapshot} reads (keeps tests tiny). */
export interface SnapshotSource {
  readonly ownerEpoch: OwnerVfsRevisionFrame['ownerEpoch'];
  readonly treeRevision: OwnerVfsRevisionFrame['treeRevision'];
  readdirSync(path: string): readonly VfsDirent[];
  statSync(path: string): { isFile: boolean; isDirectory: boolean; size?: number };
  readFileBytesSync(path: string): Uint8Array;
  versionOf(path: string): PathVersion | null;
}

export interface CollectOptions {
  readonly exclude?: readonly string[];
  readonly maxContentBytes?: number;
}

/**
 * Walk `root` into a flat {@link VfsSnapshotFrame}, depth-first, dirs before
 * files (matching the explorer's own sort). Excluded directories are recorded
 * (as a dir entry) but never descended into. Pure — no DOM, no channels.
 */
export function collectSnapshot(
  fs: SnapshotSource,
  root: string,
  options: CollectOptions = {},
): VfsSnapshotFrame {
  const ownerEpoch = fs.ownerEpoch;
  const treeRevision = fs.treeRevision;
  if (typeof ownerEpoch !== 'string' || ownerEpoch.length === 0) {
    throw new Error('owner snapshot epoch must be non-empty');
  }
  if (!Number.isSafeInteger(treeRevision) || treeRevision < 0) {
    throw new Error(`invalid owner tree revision ${String(treeRevision)}`);
  }
  const exclude = new Set(options.exclude ?? SNAPSHOT_EXCLUDE_DIRS);
  const maxContent = options.maxContentBytes ?? SNAPSHOT_MAX_CONTENT_BYTES;
  const entries: VfsSnapshotEntry[] = [];
  let nodeModulesPresent = false;

  const walk = (dir: string): void => {
    const children = fs.readdirSync(dir);
    const sorted = [...children].sort((a, b) => {
      if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
      const an = a.name.toLowerCase();
      const bn = b.name.toLowerCase();
      return an < bn ? -1 : an > bn ? 1 : 0;
    });
    for (const child of sorted) {
      const path = joinPath(dir, child.name);
      if (child.isDirectory) {
        if (exclude.has(child.name)) {
          if (child.name === 'node_modules') nodeModulesPresent = true;
          continue; // record presence, don't descend
        }
        entries.push({ path, kind: 'dir', size: 0, version: requiredVersion(fs, path) });
        walk(path);
      } else {
        entries.push(fileEntry(fs, path, maxContent));
      }
    }
  };

  walk(root);
  if (fs.ownerEpoch !== ownerEpoch || fs.treeRevision !== treeRevision) {
    throw new Error(
      `owner identity changed during snapshot collection from ${ownerEpoch}@${String(treeRevision)}`,
    );
  }
  return {
    type: 'snapshot',
    root,
    ownerEpoch,
    treeRevision,
    entries,
    nodeModulesPresent,
  };
}

function compareDirents(a: VfsDirent, b: VfsDirent): number {
  if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
  const an = a.name.toLowerCase();
  const bn = b.name.toLowerCase();
  return an < bn ? -1 : an > bn ? 1 : 0;
}

export interface IncrementalSnapshotCollector {
  collect(): VfsSnapshotFrame;
  readonly lastRootVersion: PathVersion | null;
}

interface CachedDirSnapshot {
  readonly version: PathVersion;
  readonly entries: readonly VfsSnapshotEntry[];
  readonly nodeModulesPresent: boolean;
  readonly childDirs: readonly string[];
  readonly childFiles: readonly string[];
}

interface CachedFileSnapshot {
  readonly version: PathVersion;
  readonly entry: VfsSnapshotEntry;
}

/**
 * Directory-version-keyed incremental snapshot collector: produces byte-identical
 * {@link VfsSnapshotFrame}s to {@link collectSnapshot} while skipping unchanged
 * subtrees and files whenever `fs.versionOf(path)` matches the cached version.
 */
export function createIncrementalSnapshotCollector(
  fs: SnapshotSource,
  root: string,
  options: CollectOptions = {},
): IncrementalSnapshotCollector {
  const exclude = new Set(options.exclude ?? SNAPSHOT_EXCLUDE_DIRS);
  const maxContent = options.maxContentBytes ?? SNAPSHOT_MAX_CONTENT_BYTES;
  const dirCache = new Map<string, CachedDirSnapshot>();
  const fileCache = new Map<string, CachedFileSnapshot>();
  let cachedEpoch: string | null = null;
  let cachedRootVersion: PathVersion | null = null;
  let cachedEntries: readonly VfsSnapshotEntry[] | null = null;
  let cachedNodeModulesPresent = false;

  const pruneDir = (dir: string): void => {
    const prev = dirCache.get(dir);
    if (prev === undefined) return;
    dirCache.delete(dir);
    for (const f of prev.childFiles) fileCache.delete(f);
    for (const d of prev.childDirs) pruneDir(d);
  };

  const walkDir = (dir: string, dirVersion: PathVersion | null): CachedDirSnapshot => {
    const children = fs.readdirSync(dir);
    const sorted = children.length > 1 ? [...children].sort(compareDirents) : children;
    const prefix = dir === '/' ? '/' : `${dir}/`;
    const entries: VfsSnapshotEntry[] = [];
    const childDirs: string[] = [];
    const childFiles: string[] = [];
    let nodeModulesPresent = false;

    for (let ci = 0; ci < sorted.length; ci++) {
      const child = sorted[ci]!;
      const path = `${prefix}${child.name}`;
      if (child.isDirectory) {
        if (exclude.has(child.name)) {
          if (child.name === 'node_modules') nodeModulesPresent = true;
          continue;
        }
        const version = requiredVersion(fs, path);
        childDirs.push(path);
        entries.push({ path, kind: 'dir', size: 0, version });
        const hit = dirCache.get(path);
        if (hit !== undefined && hit.version === version) {
          for (let i = 0; i < hit.entries.length; i++) entries.push(hit.entries[i]!);
          if (hit.nodeModulesPresent) nodeModulesPresent = true;
        } else {
          const sub = walkDir(path, version);
          for (let i = 0; i < sub.entries.length; i++) entries.push(sub.entries[i]!);
          if (sub.nodeModulesPresent) nodeModulesPresent = true;
        }
      } else {
        const version = requiredVersion(fs, path);
        childFiles.push(path);
        const hit = fileCache.get(path);
        if (hit !== undefined && hit.version === version) {
          entries.push(hit.entry);
        } else {
          const entry = fileEntry(fs, path, maxContent);
          fileCache.set(path, { version, entry });
          entries.push(entry);
        }
      }
    }

    const prev = dirCache.get(dir);
    if (prev !== undefined) {
      if (prev.childFiles.length > 0) {
        const currentFiles = new Set(childFiles);
        for (const oldFile of prev.childFiles) {
          if (!currentFiles.has(oldFile)) fileCache.delete(oldFile);
        }
      }
      if (prev.childDirs.length > 0) {
        const currentDirs = new Set(childDirs);
        for (const oldDir of prev.childDirs) {
          if (!currentDirs.has(oldDir)) pruneDir(oldDir);
        }
      }
    }

    const result: CachedDirSnapshot = {
      version: dirVersion ?? '',
      entries,
      nodeModulesPresent,
      childDirs,
      childFiles,
    };
    if (dirVersion !== null) dirCache.set(dir, result);
    return result;
  };

  return {
    get lastRootVersion() {
      return cachedRootVersion;
    },
    collect(): VfsSnapshotFrame {
      const ownerEpoch = fs.ownerEpoch;
      const treeRevision = fs.treeRevision;
      if (typeof ownerEpoch !== 'string' || ownerEpoch.length === 0) {
        throw new Error('owner snapshot epoch must be non-empty');
      }
      if (!Number.isSafeInteger(treeRevision) || treeRevision < 0) {
        throw new Error(`invalid owner tree revision ${String(treeRevision)}`);
      }
      if (cachedEpoch !== ownerEpoch) {
        dirCache.clear();
        fileCache.clear();
        cachedEntries = null;
        cachedRootVersion = null;
        cachedEpoch = ownerEpoch;
      }
      const rootVersion = fs.versionOf(root);
      if (cachedEntries !== null && rootVersion !== null && rootVersion === cachedRootVersion) {
        if (fs.ownerEpoch !== ownerEpoch || fs.treeRevision !== treeRevision) {
          throw new Error(
            `owner identity changed during snapshot collection from ${ownerEpoch}@${String(treeRevision)}`,
          );
        }
        return {
          type: 'snapshot',
          root,
          ownerEpoch,
          treeRevision,
          entries: cachedEntries,
          nodeModulesPresent: cachedNodeModulesPresent,
        };
      }
      const collected = walkDir(root, rootVersion);
      if (fs.ownerEpoch !== ownerEpoch || fs.treeRevision !== treeRevision) {
        throw new Error(
          `owner identity changed during snapshot collection from ${ownerEpoch}@${String(treeRevision)}`,
        );
      }
      cachedRootVersion = rootVersion;
      cachedEntries = collected.entries;
      cachedNodeModulesPresent = collected.nodeModulesPresent;
      return {
        type: 'snapshot',
        root,
        ownerEpoch,
        treeRevision,
        entries: collected.entries,
        nodeModulesPresent: collected.nodeModulesPresent,
      };
    },
  };
}

function fileEntry(fs: SnapshotSource, path: string, maxContent: number): VfsSnapshotEntry {
  const size = fs.statSync(path).size ?? 0;
  const version = requiredVersion(fs, path);
  if (size > maxContent) {
    return { path, kind: 'file', size, version, contentOmitted: 'size-cap' };
  }
  const content = fs.readFileBytesSync(path);
  return { path, kind: 'file', size: content.byteLength, content, version };
}

function requiredVersion(fs: SnapshotSource, path: string): PathVersion {
  const version = fs.versionOf(path);
  if (version === null) throw new Error(`owner VFS version missing for snapshot path ${path}`);
  return version;
}

/** Synthetic channel URL keyed by the owner bridge key (mirrors the write port's). */
function snapshotChannelUrl(key: OwnerBridgeKey): string {
  return ownerBridgeChannelUrl('vfs-snapshot', key);
}

/**
 * Worker-side publisher. Posts a full-tree frame, received asynchronously.
 * Per-call open/close keeps it stateless — published on discrete events (seed,
 * install done, each watcher change), not a hot loop.
 */
export function publishVfsSnapshot(key: OwnerBridgeKey, frame: VfsSnapshotFrame): void {
  const channel = openHostBroadcastChannel(channelNameFor(snapshotChannelUrl(key)));
  channel.postMessage(frame);
  // Microtask close: BroadcastChannel delivery is async, a sync close cancels the send.
  queueMicrotask(() => channel.close());
}

/**
 * Page-side subscriber. Invokes `onFrame` for every snapshot the worker
 * publishes on `port`. Returns a teardown that closes the channel.
 */
export function subscribeVfsSnapshot(
  key: OwnerBridgeKey,
  onFrame: (frame: VfsSnapshotFrame) => void,
): () => void {
  const channel = openHostBroadcastChannel(channelNameFor(snapshotChannelUrl(key)));
  const onMessage = (event: MessageEvent): void => {
    const frame = event.data as VfsSnapshotFrame;
    if (frame && frame.type === 'snapshot') onFrame(frame);
  };
  channel.addEventListener('message', onMessage as unknown as EventListener);
  let torn = false;
  return (): void => {
    if (torn) return;
    torn = true;
    channel.removeEventListener('message', onMessage as unknown as EventListener);
    channel.close();
  };
}

/**
 * Page side. Ask the owner to (re)publish its snapshot now — the readiness
 * handshake (ADR-0146). Posted once when the page subscribes; pairs with the
 * owner's startup publish so the initial sync is deterministic whichever side
 * comes up first, without the old blind-retry timers.
 */
export function requestVfsSnapshot(key: OwnerBridgeKey): void {
  const channel = openHostBroadcastChannel(channelNameFor(snapshotChannelUrl(key)));
  channel.postMessage({ type: 'snapshot-req' } satisfies VfsSnapshotRequestFrame);
  queueMicrotask(() => channel.close());
}

/**
 * Owner side. Run `publish` on every page `snapshot-req`. The owner's startup
 * publish covers a page that subscribed first; this covers a page that
 * subscribes (or reloads) after the owner is already serving. Returns a
 * teardown that closes the channel.
 */
export function serveSnapshotRequests(key: OwnerBridgeKey, publish: () => void): () => void {
  const channel = openHostBroadcastChannel(channelNameFor(snapshotChannelUrl(key)));
  const onMessage = (event: MessageEvent): void => {
    const frame = event.data as { readonly type?: unknown };
    if (frame && frame.type === 'snapshot-req') publish();
  };
  channel.addEventListener('message', onMessage as unknown as EventListener);
  let torn = false;
  return (): void => {
    if (torn) return;
    torn = true;
    channel.removeEventListener('message', onMessage as unknown as EventListener);
    channel.close();
  };
}
