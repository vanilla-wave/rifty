/**
 * `..` after a link (ADR-0596), generated: path shapes × link kinds × the Workbench consumers of a
 * path that may cross a link — the page mirror's walk ({@link SnapshotFs}), package-claim routing
 * (`discoverPackageMutationTransitions`) and the terminal's guest→owner intent projection. Linux
 * takes such a `..` physically; the expected answer is the VFS link view's walk
 * (`LinkResolvingFsSync`) over the same tree. Probed on WSL Linux 2026-12-09 (coreutils 9.4):
 * `cat link/../f` reads `deep/f`; `cat dangling/../f` ENOENT; `cat loop/../f` ELOOP;
 * `cat f/../f` ENOTDIR; `cat nothere/../f` ENOENT.
 *
 *   W/f  W/deep/f  W/deep/sub/  dir -> deep/sub  chain -> dir  dangling -> nope  loop -> loop
 *   tofile -> f   (+ abs -> <W>/deep/sub where the consumer reads absolute targets)
 */
import { VfsError, type VfsMutationIntent } from '@riftydev/vfs';
import { LinkResolvingFsSync, MemoryFsSync, createMemoryFs } from '@riftydev/vfs/internal';
import { describe, expect, it } from 'vitest';
import { SnapshotFs } from '../workbench/internal/snapshot-fs.ts';
import { createGuestLayout } from '../workers/guest-layout.ts';
import { createProjectTerminalNamespace } from '../workers/project-terminal-namespace.ts';
import { installStampPath } from './install-stamp.ts';
import { discoverPackageMutationTransitions } from './package-mutation-executor.ts';
import { type SnapshotSource, collectSnapshot } from './vfs-snapshot-port.ts';

const enc = new TextEncoder();
const dec = new TextDecoder();
const RELATIVE = ['dir', 'chain', 'dangling', 'loop', 'tofile', 'nothere', 'f'] as const;
const LINKS = [...RELATIVE, 'abs'] as const;
/** `L` the link, `N` the name after its `..`. */
const SHAPES = ['L/../N', 'L/./../N', 'L//../N'] as const;
const at = (root: string, shape: string, link: string, name: string): string =>
  `${root}/${shape.replace('L', link).replace('N', name)}`;

function tree(fs: { mkdirSync: MemoryFsSync['mkdirSync'] } & MemoryFsSync, root: string): void {
  fs.mkdirSync(`${root}/deep/sub`, { recursive: true });
  fs.writeFileSync(`${root}/f`, enc.encode('top'));
  fs.writeFileSync(`${root}/deep/f`, enc.encode('deep'));
  fs.symlinkSync('deep/sub', `${root}/dir`);
  fs.symlinkSync('dir', `${root}/chain`);
  fs.symlinkSync(`${root}/deep/sub`, `${root}/abs`);
  fs.symlinkSync('nope', `${root}/dangling`);
  fs.symlinkSync('loop', `${root}/loop`);
  fs.symlinkSync('f', `${root}/tofile`);
}

/** The view's answer: a value, or the errno its walk fails with. */
function expected<T>(call: () => T): { value: T } | { code: string } {
  try {
    return { value: call() };
  } catch (error) {
    if (error instanceof VfsError) return { code: error.code };
    throw error;
  }
}

describe('page mirror (SnapshotFs) walks `..` after a link as Linux', () => {
  const ROOT = '/projects/p';
  const store = new MemoryFsSync();
  tree(store, ROOT);
  const view = new LinkResolvingFsSync(store);
  const source: SnapshotSource = {
    ownerEpoch: 'owner-a',
    treeRevision: 1,
    readdirSync: (path) => store.readdirSync(path),
    statSync: (path) => store.statSync(path),
    readFileBytesSync: (path) => store.readFileBytesSync(path),
    readlinkSync: (path) => store.readlinkSync(path),
    versionOf: (path) => `v:${path}`,
  };
  const page = new SnapshotFs(ROOT);
  page.bindOwner('owner-a');
  page.update(collectSnapshot(source, ROOT));

  for (const link of RELATIVE)
    for (const shape of SHAPES)
      it(`readFile / stat ${at('', shape, link, 'f')}`, () => {
        const path = at(ROOT, shape, link, 'f');
        const want = expected(() => dec.decode(view.readFileBytesSync(path)));
        if ('value' in want) {
          expect(dec.decode(page.readFileBytesSync(path))).toBe(want.value);
          expect(page.statSync(path).isFile).toBe(true);
        } else {
          for (const call of [() => page.readFileBytesSync(path), () => page.statSync(path)])
            expect(call).toThrow(expect.objectContaining({ code: want.code }));
        }
      });
});

describe('package-claim routing resolves `..` after a link where the bytes live', () => {
  const W = '/w';
  /** Both `W` and `W/deep` carry an untrusted claim: the one an intent reaches is revoked. */
  function claimed() {
    const { fsSync } = createMemoryFs();
    tree(fsSync as MemoryFsSync, W);
    for (const root of [W, `${W}/deep`]) {
      fsSync.mkdirSync(`${root}/node_modules`, { recursive: true });
      fsSync.writeFileSync(`${root}/package.json`, enc.encode('{"name":"p"}\n'));
      fsSync.writeFileSync(installStampPath(root), enc.encode('{'));
    }
    return fsSync;
  }
  for (const link of LINKS)
    for (const shape of SHAPES)
      for (const [kind, name] of [
        ['rm', 'node_modules'],
        ['write', 'package.json'],
      ] as const)
        it(`${kind} ${at('', shape, link, name)}`, () => {
          const fs = claimed();
          const path = at(W, shape, link, name);
          const want = expected(() => new LinkResolvingFsSync(fs).canonical(path, false));
          const got = discoverPackageMutationTransitions(fs, [], [{ kind, path }]);
          if ('value' in want) {
            const root = want.value.slice(0, want.value.lastIndexOf('/'));
            expect(got).toEqual([{ mode: 'revoke', root }]);
          } else {
            // The walk fails: the call meets the same errno and changes nothing to route.
            expect(got).toEqual([]);
          }
        });

  it('a write through a final link reaches its target (write(2) follows it); rm, the link', () => {
    const fs = claimed();
    fs.symlinkSync('deep/package.json', `${W}/manifest`);
    const route = (kind: 'write' | 'rm') =>
      discoverPackageMutationTransitions(fs, [], [{ kind, path: `${W}/manifest` }]);
    expect(route('write')).toEqual([{ mode: 'revoke', root: `${W}/deep` }]);
    // The link is an ordinary entry of `W`: removing it touches no package state.
    expect(route('rm')).toEqual([]);
  });
});

describe('terminal intent projection takes `..` after a link in the guest namespace', () => {
  const owner = '/.rifty/workbench/v2/projects/dots/tree';
  const GUEST = '/home/project';
  for (const link of [...LINKS, 'tmp'] as const)
    for (const shape of SHAPES)
      it(`rm ${at('', shape, link, 'f')}`, () => {
        const store = new MemoryFsSync();
        tree(store, owner);
        // Absolute targets are guest paths (ADR-0596 §2): re-point `abs`, add one across mounts.
        store.rmSync(`${owner}/abs`, {});
        store.symlinkSync(`${GUEST}/deep/sub`, `${owner}/abs`);
        store.symlinkSync('/tmp/area/sub', `${owner}/tmp`);
        const seen: VfsMutationIntent[] = [];
        const namespace = createProjectTerminalNamespace({
          layout: createGuestLayout(GUEST, owner),
          fileSystem: store,
          mutationGuard: (intents, apply) => {
            seen.push(...intents);
            return apply();
          },
        });
        namespace.fileSystem.mkdirSync('/tmp/area/sub', { recursive: true });
        const path = at(GUEST, shape, link, 'f');
        const guest = namespace.fileSystem as LinkResolvingFsSync;
        const want = expected(() => guest.canonical(path, false));
        namespace.mutationGuard?.([{ kind: 'rm', path }], () => undefined);
        if ('value' in want && want.value.startsWith(`${GUEST}/`))
          expect(seen).toEqual([{ kind: 'rm', path: namespace.toOwnerPath(want.value) }]);
        // A private area, or a walk that fails (the call fails the same): nothing to publish.
        else expect(seen).toEqual([]);
      });
});
