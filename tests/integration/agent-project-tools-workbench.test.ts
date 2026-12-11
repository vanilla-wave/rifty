import { describe, expect, it } from 'vitest';
import { applyPatch } from '../../packages/agent/src/project-tools/index.ts';
import { standardTools, wrapTool } from '../../packages/agent/src/tools.ts';
import { createWorkbenchAgentHost } from '../../packages/agent/src/workbench-host.ts';
import { MemoryFsSync } from '../../packages/vfs/src/internal/index.ts';
import { createVfsCommitCoordinator } from '../../packages/workbench/src/glue/vfs-commit-coordinator.ts';
import { collectSnapshot } from '../../packages/workbench/src/glue/vfs-snapshot-port.ts';
import { SnapshotFs } from '../../packages/workbench/src/workbench/internal/snapshot-fs.ts';
import { createProjectContentController } from '../../packages/workbench/src/workbench/project-content.ts';
import { createOwnerVfsAuthority } from '../../packages/workbench/src/workers/owner-vfs-authority.ts';

// PR #522 review round 2 (S1): a Workbench write that fails at the durability boundary after the
// owner applied it. The real chain: MemoryFsSync → owner authority → commit coordinator →
// ProjectContentController → createWorkbenchAgentHost.
const ROOT = '/project';
const EPOCH = 'agent-project-tools-fault';

function workbench() {
  const authority = createOwnerVfsAuthority(new MemoryFsSync(), { ownerEpoch: EPOCH });
  authority.mkdirSync(ROOT, { recursive: true });
  authority.writeFileSync(`${ROOT}/x.txt`, new TextEncoder().encode('old\n'));
  const snapshots = new SnapshotFs(ROOT);
  snapshots.bindOwner(EPOCH, ROOT);
  snapshots.update(collectSnapshot(authority, ROOT));
  const operations: string[] = [];
  const coordinator = createVfsCommitCoordinator({
    captureOwner: () => ({
      ownerEpoch: EPOCH,
      isAlive: () => true,
      closed: new Promise<never>(() => {}),
      applyHostCommit: async (request) => {
        operations.push(request.kind);
        const ack = await authority.applyHostCommit(request);
        snapshots.update(collectSnapshot(authority, ROOT));
        return ack;
      },
      durabilityBarrier: async () => {
        throw new Error('injected durability boundary failure');
      },
    }),
    subscribeSnapshots: (listener) => snapshots.subscribeRevisions(listener),
    timeoutMs: 1000,
  });
  const controller = createProjectContentController({
    projectRoot: ROOT,
    snapshots,
    committer: coordinator,
    readVersionedFile: async (path) => {
      const entry = authority.snapshot().entries.find((candidate) => candidate.path === path);
      if (!entry) throw new Error(`absent: ${path}`);
      return { ...entry, ownerEpoch: EPOCH, treeRevision: authority.treeRevision };
    },
    readVersionedDirectory: async (path) =>
      authority
        .snapshot()
        .entries.filter((entry) => entry.path.slice(0, entry.path.lastIndexOf('/')) === path)
        .map((entry) => ({
          path: entry.path,
          kind: entry.kind,
          size: entry.size,
          version: entry.version,
        })),
  });
  const host = createWorkbenchAgentHost({
    session: { files: controller.files } as never,
    terminal: {} as never,
  });
  const files = host.capabilities().files;
  if (!files) throw new Error('no files capability');
  const onDisk = () =>
    Object.fromEntries(
      authority
        .snapshot()
        .entries.filter((entry) => entry.path.startsWith(`${ROOT}/`))
        .map((entry) => [
          entry.path.slice(ROOT.length + 1),
          entry.kind === 'file' ? new TextDecoder().decode(entry.content) : entry.kind,
        ]),
    );
  return { files, operations, onDisk, close: () => controller.close() };
}

const cases = [
  {
    name: 'the target write',
    patch: '--- a/x.txt\n+++ b/x.txt\n@@ -1 +1 @@\n-old\n+NEW\n',
    path: 'x.txt',
    operations: ['write'],
    disk: { 'x.txt': 'NEW\n' },
  },
  {
    name: 'the parent mkdir',
    patch: '--- /dev/null\n+++ b/new-dir/x.txt\n@@ -0,0 +1 @@\n+NEW\n',
    path: 'new-dir/x.txt',
    operations: ['mkdir'],
    disk: { 'new-dir': 'dir', 'x.txt': 'old\n' },
  },
] as const;

describe('applyPatch over a real Workbench host failing at the durability boundary', () => {
  it.each(cases)('$name: written unknown, host error kept', async (row) => {
    const subject = workbench();
    try {
      const outcome = await applyPatch({ files: subject.files, root: '/' }, row.patch);
      expect(outcome).toMatchObject({ ok: false, applied: [], path: row.path, written: 'unknown' });
      if (outcome.ok) throw new Error('unreachable');
      expect(outcome.error).toMatchObject({
        name: 'ProjectFileOperationError',
        mutationOutcome: 'applied',
      });
      expect(subject.operations).toEqual(row.operations);
      expect(subject.onDisk()).toEqual(row.disk);
    } finally {
      await subject.close();
    }
  });

  it.each(cases)('$name: apply_patch tool text as on main', async (row) => {
    const subject = workbench();
    try {
      const tool = standardTools('/', { files: subject.files }, () => {}).find(
        (candidate) => candidate.name === 'apply_patch',
      );
      if (!tool) throw new Error('no apply_patch tool');
      const value = await wrapTool(tool).execute('id', { patch: row.patch });
      const text = value.content.map((block) => (block.type === 'text' ? block.text : '')).join('');
      const error = (value.details as { error?: unknown }).error;
      expect(error).toMatchObject({
        name: 'ProjectFileOperationError',
        mutationOutcome: 'applied',
      });
      // main: `Patch failed after ${applied.length} file changes: ${JSON.stringify(hostError(error))}`,
      // details.error = hostError(error).
      expect(text).toBe(`Patch failed after 0 file changes: ${JSON.stringify(error)}`);
    } finally {
      await subject.close();
    }
  });
});
