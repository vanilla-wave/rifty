/**
 * Links in the IDE's view of the project (ADR-0596): owner walk → wire validation → page mirror →
 * public entries. A link is an entry with its target, never followed (a dir link may loop).
 * Linux (`find .` on this tree, WSL): lists `./src/lib`, `./loop`, `./dangling` once each and never
 * descends into them; `stat -c %s src/lib` = 6 = bytes of `../lib`.
 */
import { MemoryFsSync } from '@riftydev/vfs/internal';
import { describe, expect, it } from 'vitest';
import { SnapshotFs } from '../workbench/internal/snapshot-fs.ts';
import {
  createProjectFileVersionBoundary,
  toProjectFileEntry,
} from '../workbench/project-file-boundary.ts';
import { inspectOwnerProjectVfsFrame } from '../workbench/project-vfs-protocol.ts';
import { type SnapshotSource, collectSnapshot } from './vfs-snapshot-port.ts';

const enc = new TextEncoder();
const ROOT = '/projects/p';

function linkedTree(): MemoryFsSync {
  const fs = new MemoryFsSync();
  fs.mkdirSync(`${ROOT}/lib`, { recursive: true });
  fs.mkdirSync(`${ROOT}/src`, { recursive: true });
  fs.mkdirSync(`${ROOT}/node_modules/x`, { recursive: true });
  fs.mkdirSync(`${ROOT}/node_modules/.bin`, { recursive: true });
  fs.writeFileSync(`${ROOT}/lib/a.js`, enc.encode('a'));
  fs.writeFileSync(`${ROOT}/node_modules/x/cli.js`, enc.encode('#!/usr/bin/env node'));
  fs.symlinkSync('../x/cli.js', `${ROOT}/node_modules/.bin/x`);
  fs.symlinkSync('../lib', `${ROOT}/src/lib`);
  fs.symlinkSync('.', `${ROOT}/loop`);
  fs.symlinkSync('../ghost', `${ROOT}/dangling`);
  fs.symlinkSync('/home/project/lib', `${ROOT}/abs`);
  return fs;
}

/** The raw store (never follows) with owner identity; versions are the authority's concern. */
function source(fs: MemoryFsSync): SnapshotSource {
  return {
    ownerEpoch: 'owner-a',
    treeRevision: 3,
    readdirSync: (path) => fs.readdirSync(path),
    statSync: (path) => fs.statSync(path),
    readFileBytesSync: (path) => fs.readFileBytesSync(path),
    readlinkSync: (path) => fs.readlinkSync(path),
    versionOf: (path) => `v:${path}`,
  };
}

describe('project snapshot with links', () => {
  it('publishes each link as an entry with its target and never walks into one', () => {
    const frame = collectSnapshot(source(linkedTree()), ROOT);
    const links = frame.entries.filter((entry) => entry.kind === 'link');
    const link = (name: string, target: string) => ({
      path: `${ROOT}/${name}`,
      kind: 'link',
      size: enc.encode(target).byteLength,
      target,
      version: `v:${ROOT}/${name}`,
    });
    // Walk order: directories (recursively) first, then a directory's other entries.
    expect(links).toEqual([
      link('src/lib', '../lib'),
      link('abs', '/home/project/lib'),
      link('dangling', '../ghost'),
      link('loop', '.'),
    ]);
    expect(links.find((entry) => entry.path.endsWith('/src/lib'))?.size).toBe(6);
    expect(frame.entries.some((entry) => entry.path.startsWith(`${ROOT}/loop/`))).toBe(false);
    expect(frame.entries.some((entry) => entry.path.startsWith(`${ROOT}/src/lib/`))).toBe(false);
    expect(frame.nodeModulesPresent).toBe(true);
  });

  it('a link named node_modules is a link entry, not the excluded directory', () => {
    const fs = new MemoryFsSync();
    fs.mkdirSync(`${ROOT}/store`, { recursive: true });
    fs.symlinkSync('store', `${ROOT}/node_modules`);
    const frame = collectSnapshot(source(fs), ROOT);
    expect(frame.nodeModulesPresent).toBe(false);
    expect(frame.entries.find((entry) => entry.path === `${ROOT}/node_modules`)?.kind).toBe('link');
  });

  it('crosses the wire, renders on the page and reaches the public entries as links', () => {
    const frame = collectSnapshot(source(linkedTree()), ROOT);
    inspectOwnerProjectVfsFrame({ type: 'workbench:project-vfs-snapshot', frame });
    const page = new SnapshotFs(ROOT);
    page.bindOwner('owner-a');
    page.update(frame);

    expect(page.readdirSync(`${ROOT}/src`)).toEqual([
      { name: 'lib', isFile: false, isDirectory: false, isSymbolicLink: true },
    ]);
    expect(page.readlinkSync(`${ROOT}/src/lib`)).toBe('../lib');
    expect(new TextDecoder().decode(page.readFileBytesSync(`${ROOT}/src/lib/a.js`))).toBe('a');
    expect(() => page.readFileBytesSync(`${ROOT}/abs/a.js`)).toThrow(/outside the published/);
    expect(() => page.readdirSync(`${ROOT}/loop`)).toThrow(/is a link/);
    expect(() => page.statSync(`${ROOT}/loop/loop/loop`)).not.toThrow();
    const cycle = new SnapshotFs(ROOT);
    cycle.bindOwner('owner-a');
    cycle.update({
      ...frame,
      entries: [{ path: `${ROOT}/a`, kind: 'link', size: 1, target: 'a', version: 'v' }],
    });
    expect(() => cycle.readFileBytesSync(`${ROOT}/a`)).toThrow(
      expect.objectContaining({ code: 'ELOOP' }),
    );
    expect(page.lstatSync(`${ROOT}/loop`).isSymbolicLink).toBe(true);

    const versions = createProjectFileVersionBoundary('session');
    const entries = page.entries().map((entry) => toProjectFileEntry(ROOT, entry, versions));
    expect(entries.find((entry) => entry.path === '/src/lib')).toMatchObject({
      kind: 'link',
      size: 6,
      target: '../lib',
    });
    expect(entries.find((entry) => entry.path === '/lib/a.js')).not.toHaveProperty('target');
  });

  it('refuses a malformed link entry loudly on the wire and on the page', () => {
    const frame = collectSnapshot(source(linkedTree()), ROOT);
    const bad = (patch: Record<string, unknown>) => ({
      ...frame,
      entries: frame.entries.map((entry) =>
        entry.path === `${ROOT}/src/lib` ? { ...entry, ...patch } : entry,
      ),
    });
    for (const patch of [{ size: 5 }, { target: '' }, { content: enc.encode('x') }]) {
      expect(() =>
        inspectOwnerProjectVfsFrame({ type: 'workbench:project-vfs-snapshot', frame: bad(patch) }),
      ).toThrow(TypeError);
      const page = new SnapshotFs(ROOT);
      page.bindOwner('owner-a');
      expect(() => page.update(bad(patch) as typeof frame)).toThrow();
    }
    const nested = {
      ...frame,
      entries: [
        ...frame.entries,
        {
          path: `${ROOT}/src/lib/a.js`,
          kind: 'file' as const,
          size: 1,
          version: 'v',
          content: enc.encode('a'),
        },
      ],
    };
    const page = new SnapshotFs(ROOT);
    page.bindOwner('owner-a');
    expect(() => page.update(nested)).toThrow(/parent missing/);
  });
});
