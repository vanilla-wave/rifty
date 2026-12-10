import { SNAPSHOT_EXCLUDE_DIRS } from '../glue/vfs-snapshot-port.ts';
import type { ProjectVfsAppliedMutation } from '../workbench/project-vfs-protocol.ts';
import type {
  OwnerVfsAppliedMutation,
  OwnerVfsAppliedRevision,
} from './owner-vfs-applied-journal.ts';

export function containsPath(root: string, path: string): boolean {
  return path === root || path.startsWith(`${root}/`);
}

function intersectsPath(left: string, right: string): boolean {
  return containsPath(left, right) || containsPath(right, left);
}

function projectMutation(
  projectRoot: string,
  treeRevision: number,
  mutation: OwnerVfsAppliedMutation,
): ProjectVfsAppliedMutation | null {
  switch (mutation.kind) {
    case 'rename':
      if (
        containsPath(projectRoot, mutation.sourcePath) &&
        containsPath(projectRoot, mutation.targetPath)
      ) {
        return Object.freeze({ treeRevision, ...mutation });
      }
      return intersectsPath(projectRoot, mutation.sourcePath) ||
        intersectsPath(projectRoot, mutation.targetPath)
        ? Object.freeze({ kind: 'reset', treeRevision, rootPath: projectRoot })
        : null;
    case 'remove':
      if (containsPath(projectRoot, mutation.path)) {
        return Object.freeze({ treeRevision, ...mutation });
      }
      return containsPath(mutation.path, projectRoot)
        ? Object.freeze({ kind: 'reset', treeRevision, rootPath: projectRoot })
        : null;
    case 'reset':
      if (containsPath(projectRoot, mutation.rootPath)) {
        return Object.freeze({ treeRevision, ...mutation });
      }
      return containsPath(mutation.rootPath, projectRoot)
        ? Object.freeze({ kind: 'reset', treeRevision, rootPath: projectRoot })
        : null;
  }
}

export function projectMutations(
  projectRoot: string,
  records: readonly OwnerVfsAppliedRevision[],
): readonly ProjectVfsAppliedMutation[] {
  const mutations: ProjectVfsAppliedMutation[] = [];
  for (const record of records) {
    for (const mutation of record.mutations) {
      const mapped = projectMutation(projectRoot, record.treeRevision, mutation);
      if (mapped !== null) mutations.push(mapped);
    }
  }
  return Object.freeze(mutations);
}

const EXCLUDED = new Set(SNAPSHOT_EXCLUDE_DIRS);

/** `collectSnapshot` reads the subtree at `path`: the root or an ancestor of it, or a path inside
 * not below a top-level excluded directory (a nested one still bumps its ancestors' versions). */
function snapshotReads(projectRoot: string, path: string): boolean {
  if (containsPath(path, projectRoot)) return true;
  if (!containsPath(projectRoot, path)) return false;
  const segments = path.slice(projectRoot.length + 1).split('/');
  return segments.length === 1 || !EXCLUDED.has(segments[0] as string);
}

/** Whether `records` can change the published project frame: a project fact, an unbounded
 * reach, or a changed path the snapshot reads. Otherwise the frame would be byte-identical. */
export function changesProjectFrame(
  projectRoot: string,
  records: readonly OwnerVfsAppliedRevision[],
): boolean {
  if (projectMutations(projectRoot, records).length > 0) return true;
  return records.some(
    (record) =>
      record.paths === null || record.paths.some((path) => snapshotReads(projectRoot, path)),
  );
}
