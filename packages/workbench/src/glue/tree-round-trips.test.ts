/**
 * Tree consumers carry every entry kind (ADR-0596), generated: entry kinds × consumers. Each
 * consumer takes a tree out of one store and puts it into a fresh one; the copy must have each
 * entry's kind, link target and permission bits, the root's own mode included — as `cp -a` /
 * `tar -cpf | tar -xpf` keep them (GNU, WSL 2026-12-09).
 */
import { TARBALL_CACHE_ROOT } from '@riftydev/npm-client';
import { MemoryFsSync } from '@riftydev/vfs/internal';
import { describe, expect, it } from 'vitest';
import { createOwnerVfsAuthorityComposition } from '../workers/owner-vfs-authority.ts';
import { applyTree, captureTree } from '../workers/playground-catalog-tree.ts';
import { decodeDepSnapshotTar, encodeDepSnapshotTar } from './dep-snapshot-tar.ts';
import type { DepSnapshot } from './dep-snapshot.ts';
import { installArtifactIdentity } from './install-artifact-identity.ts';
import {
  type WorkspaceArchive,
  buildWorkspaceArchive,
  prepareWorkspaceArchiveImport,
} from './workspace-archive.ts';

const enc = new TextEncoder();
const SRC = '/src/tree';
const DST = '/dst/tree';

/** Entry kinds: name → how it is made under the tree root. */
const KINDS: Record<string, (fs: MemoryFsSync, at: string) => void> = {
  'file-644': (fs, at) => fs.writeFileSync(at, enc.encode('a'), 0o644),
  'file-755': (fs, at) => fs.writeFileSync(at, enc.encode('b'), 0o755),
  'file-600': (fs, at) => fs.writeFileSync(at, enc.encode('c'), 0o600),
  'dir-700': (fs, at) => {
    fs.mkdirSync(at, { mode: 0o700 });
    fs.writeFileSync(`${at}/inner`, enc.encode('d'));
  },
  'link-to-file': (fs, at) => fs.symlinkSync('file-644', at),
  'link-to-dir': (fs, at) => fs.symlinkSync('dir-700', at),
  dangling: (fs, at) => fs.symlinkSync('nope', at),
};

function source(): MemoryFsSync {
  const fs = new MemoryFsSync();
  fs.mkdirSync('/src', {});
  fs.mkdirSync(SRC, { mode: 0o700 });
  for (const [name, make] of Object.entries(KINDS)) make(fs, `${SRC}/${name}`);
  return fs;
}

/** What the copy must keep of one entry (`''` = the root): kind, target, permission bits. */
function entry(fs: MemoryFsSync, at: string): string {
  const stat = fs.lstatSync(at);
  const kind = stat.isSymbolicLink ? 'link' : stat.isDirectory ? 'dir' : 'file';
  const target = stat.isSymbolicLink ? ` -> ${fs.readlinkSync(at)}` : '';
  return `${kind} ${((stat.mode ?? 0) & 0o7777).toString(8)}${target}`;
}

const archiveOf = (fs: MemoryFsSync): WorkspaceArchive =>
  buildWorkspaceArchive(fs, SRC, { exclude: [], includeDirectories: true });

const snapshot = (nodeModules: WorkspaceArchive): DepSnapshot => ({
  version: 3,
  templateId: 't',
  packageJsonText: '{"name":"t","dependencies":{}}',
  installArtifactIdentity,
  deps: {},
  packages: 0,
  lockfile: '',
  tarballCache: { version: 1, root: TARBALL_CACHE_ROOT, files: [] },
  nodeModules,
});

/** Consumers: copy `SRC` of `from` to `DST` of a fresh store. */
const CONSUMERS: Record<string, (from: MemoryFsSync) => MemoryFsSync> = {
  'workspace archive': (from) => {
    const to = new MemoryFsSync();
    prepareWorkspaceArchiveImport(to, JSON.parse(JSON.stringify(archiveOf(from))), {
      root: DST,
      rebase: true,
    }).apply();
    return to;
  },
  'dependency snapshot tar': (from) => {
    const decoded = decodeDepSnapshotTar(encodeDepSnapshotTar(snapshot(archiveOf(from)))) as {
      readonly nodeModules: WorkspaceArchive;
    };
    const to = new MemoryFsSync();
    prepareWorkspaceArchiveImport(to, decoded.nodeModules, { root: DST, rebase: true }).apply();
    return to;
  },
  'catalog tree image': (from) => {
    const source = createOwnerVfsAuthorityComposition(from).authority;
    const image = captureTree(source, SRC);
    const to = new MemoryFsSync();
    const { authority, installStampClaims } = createOwnerVfsAuthorityComposition(to);
    applyTree(authority, installStampClaims, DST, image);
    return to;
  },
};

describe('tree consumers keep kind, link target and mode', () => {
  for (const [consumer, copy] of Object.entries(CONSUMERS))
    for (const name of ['', ...Object.keys(KINDS)])
      it(`${consumer}: ${name === '' ? 'root (0o700)' : name}`, () => {
        const from = source();
        const to = copy(from);
        const at = (root: string) => (name === '' ? root : `${root}/${name}`);
        expect(entry(to, at(DST))).toBe(entry(from, at(SRC)));
      });
});
