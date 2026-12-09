/**
 * Atomic page reads over a tree with links (ADR-0596). Listing shows a link as a link (Linux
 * `ls -l src` on WSL: `lib -> ../lib`); reading through one is a named gap: an absolute target is a
 * guest path the owner-rooted read cannot place.
 */
import { NotImplementedError } from '@riftydev/io';
import { MemoryFsSync } from '@riftydev/vfs/internal';
import { describe, expect, it } from 'vitest';
import { inspectOwnerProjectVfsFrame } from '../workbench/project-vfs-protocol.ts';
import { createOwnerVfsAuthority } from './owner-vfs-authority.ts';
import { atomicDirectory, atomicFile } from './workbench-project-vfs-reads.ts';

const ROOT = '/projects/p';

function authority() {
  const fs = new MemoryFsSync();
  fs.mkdirSync(`${ROOT}/lib`, { recursive: true });
  fs.mkdirSync(`${ROOT}/src`, { recursive: true });
  fs.writeFileSync(`${ROOT}/lib/a.js`, new TextEncoder().encode('a'));
  fs.writeFileSync(`${ROOT}/src/main.js`, new TextEncoder().encode('m'));
  fs.symlinkSync('../lib', `${ROOT}/src/lib`);
  return createOwnerVfsAuthority(fs);
}

describe('atomic project reads with links', () => {
  it('lists a link as a link entry with its target and own version', () => {
    const owner = authority();
    const entries = atomicDirectory(owner, `${ROOT}/src`);
    expect(entries).toEqual([
      {
        path: `${ROOT}/src/lib`,
        kind: 'link',
        size: 6,
        target: '../lib',
        version: owner.versionOf(`${ROOT}/src/lib`),
      },
      { path: `${ROOT}/src/main.js`, kind: 'file', size: 1, version: expect.any(String) },
    ]);
    expect(() =>
      inspectOwnerProjectVfsFrame({
        type: 'workbench:project-vfs-read-directory-result',
        requestId: 'r',
        ok: true,
        ownerEpoch: owner.ownerEpoch,
        treeRevision: owner.treeRevision,
        entries,
      }),
    ).not.toThrow();
  });

  it('refuses reading through a link by name', () => {
    const owner = authority();
    const gap = (read: () => unknown, feature: string): void => {
      try {
        read();
      } catch (error) {
        expect(error).toBeInstanceOf(NotImplementedError);
        expect((error as NotImplementedError).feature).toBe(feature);
        return;
      }
      throw new Error('expected a named refusal');
    };
    gap(() => atomicFile(owner, `${ROOT}/src/lib`), 'workbench.files.readFile(symlink)');
    gap(() => atomicFile(owner, `${ROOT}/src/lib/a.js`), 'workbench.files.readFile(symlink)');
    gap(() => atomicDirectory(owner, `${ROOT}/src/lib`), 'workbench.files.readdir(symlink)');
    expect(atomicFile(owner, `${ROOT}/lib/a.js`).content).toEqual(new TextEncoder().encode('a'));
  });
});
