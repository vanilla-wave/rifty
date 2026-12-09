import {
  type FsStat,
  type FsSync,
  VfsError,
  type VfsMutationIntent,
  dirname,
  normalizePath,
} from '@riftydev/vfs';
import { SnapshotApplicationConflictError } from '../workbench/errors.ts';
import type { DecodedWorkspaceArchive, WorkspaceArchiveFs } from './workspace-archive.ts';

export type WorkspaceOverlayFs = WorkspaceArchiveFs & Pick<FsSync, 'statSyncOrNull'>;

/** The entry itself (a link not followed), `null` when absent. */
function entryAt(fs: WorkspaceOverlayFs, path: string): FsStat | null {
  try {
    return fs.lstatSync(path);
  } catch (error) {
    if (error instanceof VfsError && (error.code === 'ENOENT' || error.code === 'ENOTDIR'))
      return null;
    throw error;
  }
}

const isDir = (stat: FsStat | null): boolean =>
  stat?.isDirectory === true && stat.isSymbolicLink !== true;

/** Verified entries overlay one target; preflight may inspect a still-unmigrated source. */
export function prepareWorkspaceArchiveOverlay(
  fs: WorkspaceOverlayFs,
  decoded: DecodedWorkspaceArchive,
  options: {
    readonly preflightRoot?: string;
    readonly conflict: 'error' | 'overwrite';
    readonly onProgress?: (written: number, total: number) => void;
  },
) {
  const root = decoded.root;
  const preflightRoot = normalizePath(options.preflightRoot ?? root);
  const directories = new Set(decoded.directories.map((entry) => entry.target));
  for (const entry of [...decoded.files, ...decoded.links]) {
    let parent = dirname(entry.target);
    while (parent !== root) {
      directories.add(parent);
      parent = dirname(parent);
    }
  }
  const orderedDirectories = [...directories].sort(
    (left, right) => left.length - right.length || (left < right ? -1 : 1),
  );
  const conflicts = new Set<string>();
  const blockedDirectories: string[] = [];
  const intents: VfsMutationIntent[] = [];
  let total = 0;
  const inspectionPath = (path: string) => `${preflightRoot}${path.slice(root.length)}`;
  const blocked = (path: string) =>
    blockedDirectories.some((parent) => path.startsWith(`${parent}/`));
  for (const path of orderedDirectories) {
    if (blocked(path)) {
      total++;
      continue;
    }
    const current = entryAt(fs, inspectionPath(path));
    if (!isDir(current)) total++;
    if (current !== null && !isDir(current)) {
      conflicts.add(path.slice(root.length));
      blockedDirectories.push(path);
      intents.push({ kind: 'replace', path });
    } else if (current === null) intents.push({ kind: 'mkdir', path });
  }
  const isFile = (stat: FsStat | null): boolean =>
    stat?.isFile === true && stat.isSymbolicLink !== true;
  const sameBytes = (left: Uint8Array, right: Uint8Array) =>
    left.byteLength === right.byteLength && left.every((byte, index) => byte === right[index]);
  for (const entry of decoded.files) {
    if (blocked(entry.target)) {
      total++;
      continue;
    }
    const path = inspectionPath(entry.target);
    const current = entryAt(fs, path);
    if (isFile(current) && sameBytes(fs.readFileBytesSync(path), entry.content)) continue;
    total++;
    if (current !== null) conflicts.add(entry.target.slice(root.length));
    intents.push({
      kind: current !== null && !isFile(current) ? 'replace' : 'write',
      path: entry.target,
    });
  }
  for (const entry of decoded.links) {
    if (blocked(entry.target)) {
      total++;
      continue;
    }
    const path = inspectionPath(entry.target);
    const current = entryAt(fs, path);
    if (current?.isSymbolicLink === true && fs.readlinkSync(path) === entry.link) continue;
    total++;
    if (current !== null) conflicts.add(entry.target.slice(root.length));
    intents.push({ kind: current === null ? 'symlink' : 'replace', path: entry.target });
  }
  // A kept entry whose mode differs is changed in place.
  for (const entry of [...decoded.files, ...decoded.directories]) {
    if (entry.mode === undefined || blocked(entry.target)) continue;
    const current = entryAt(fs, inspectionPath(entry.target));
    if (current !== null && current.isSymbolicLink !== true && current.mode !== entry.mode)
      intents.push({ kind: 'chmod', path: entry.target });
  }
  if (options.conflict === 'error' && conflicts.size > 0) {
    throw new SnapshotApplicationConflictError([...conflicts]);
  }
  return {
    intents: Object.freeze(intents),
    apply() {
      let written = 0;
      options.onProgress?.(written, total);
      for (const path of orderedDirectories) {
        const current = entryAt(fs, path);
        if (current !== null && !isDir(current)) fs.rmSync(path, { force: true });
        if (!isDir(current)) {
          fs.mkdirSync(path, { recursive: true });
          options.onProgress?.(++written, total);
        }
      }
      for (const entry of decoded.files) {
        const current = entryAt(fs, entry.target);
        if (isFile(current) && sameBytes(fs.readFileBytesSync(entry.target), entry.content))
          continue;
        if (current !== null && !isFile(current))
          fs.rmSync(entry.target, { recursive: true, force: true });
        fs.writeFileSync(entry.target, entry.content);
        options.onProgress?.(++written, total);
      }
      for (const entry of decoded.links) {
        const current = entryAt(fs, entry.target);
        if (current?.isSymbolicLink === true && fs.readlinkSync(entry.target) === entry.link)
          continue;
        if (current !== null) fs.rmSync(entry.target, { recursive: true, force: true });
        fs.symlinkSync(entry.link, entry.target);
        options.onProgress?.(++written, total);
      }
      // A v2 archive states each mode; a write keeps an existing file's own (open(2)).
      for (const entry of [...decoded.files, ...decoded.directories]) {
        if (entry.mode !== undefined && entryAt(fs, entry.target)?.mode !== entry.mode)
          fs.chmodSync(entry.target, entry.mode);
      }
    },
  };
}
