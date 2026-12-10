import { NotImplementedError } from '@riftydev/io';
import { VfsError } from '@riftydev/vfs';
import { LinkResolvingFsSync, MemoryFsSync, linkView } from '@riftydev/vfs/internal';
import { describe, expect, it } from 'vitest';
import type { HostCommitRequest } from '../glue/owner-vfs-protocol.ts';
import { createGuestLayout } from './guest-layout.ts';
import { ownerLinkRealm } from './owner-link-realm.ts';
import { followingOwnerAuthority } from './owner-vfs-authority-view.ts';
import { createOwnerVfsAuthority } from './owner-vfs-authority.ts';

const root = '/p';
const enc = new TextEncoder();
const dec = new TextDecoder();

/** npm `.bin` shim link + pnpm directory link, as the installers leave them. */
function installed(): MemoryFsSync {
  const store = new MemoryFsSync();
  store.mkdirSync(`${root}/node_modules/x`, { recursive: true });
  store.writeFileSync(`${root}/node_modules/x/cli.js`, enc.encode('cli'), 0o755);
  store.mkdirSync(`${root}/node_modules/.bin`, { recursive: true });
  store.symlinkSync('../x/cli.js', `${root}/node_modules/.bin/x`);
  store.mkdirSync(`${root}/node_modules/.pnpm/foo@1.0.0/node_modules/foo`, { recursive: true });
  store.writeFileSync(
    `${root}/node_modules/.pnpm/foo@1.0.0/node_modules/foo/package.json`,
    enc.encode('{}'),
  );
  store.symlinkSync('.pnpm/foo@1.0.0/node_modules/foo', `${root}/node_modules/foo`);
  return store;
}

const authorityOver = (store: MemoryFsSync) =>
  createOwnerVfsAuthority(store, { ownerEpoch: 'epoch' });

describe('owner VFS authority links and modes (ADR-0596)', () => {
  it('tracks a link as a link: snapshot carries its target, never what it points at', () => {
    const authority = authorityOver(installed());
    const entries = authority.snapshot().entries;
    expect(entries.find((entry) => entry.path === `${root}/node_modules/.bin/x`)).toEqual({
      path: `${root}/node_modules/.bin/x`,
      kind: 'link',
      size: 11,
      target: '../x/cli.js',
      version: authority.versionOf(`${root}/node_modules/.bin/x`),
    });
    expect(entries.find((entry) => entry.path === `${root}/node_modules/foo`)).toMatchObject({
      kind: 'link',
      target: '.pnpm/foo@1.0.0/node_modules/foo',
    });
    expect(entries.some((entry) => entry.path.startsWith(`${root}/node_modules/foo/`))).toBe(false);
  });

  it('records link creation and chmod as revisions; rm of a link keeps its target', () => {
    const store = installed();
    const authority = authorityOver(store);
    const before = authority.treeRevision;
    authority.symlinkSync('/home/project/lib', `${root}/lib`);
    expect(authority.treeRevision).toBe(before + 1);
    expect(store.readlinkSync(`${root}/lib`)).toBe('/home/project/lib');
    const cliVersion = authority.versionOf(`${root}/node_modules/x/cli.js`);
    authority.chmodSync(`${root}/node_modules/x/cli.js`, 0o700);
    expect(store.statSync(`${root}/node_modules/x/cli.js`).mode).toBe(0o700);
    expect(authority.versionOf(`${root}/node_modules/x/cli.js`)).not.toBe(cliVersion);

    authority.rmSync(`${root}/node_modules/foo`, { recursive: true });
    authority.rmSync(`${root}/node_modules/.bin/x`, {});
    expect(authority.versionOf(`${root}/node_modules/foo`)).toBeNull();
    expect(store.existsSync(`${root}/node_modules/x/cli.js`)).toBe(true);
    expect(
      authority.versionOf(`${root}/node_modules/.pnpm/foo@1.0.0/node_modules/foo/package.json`),
    ).not.toBeNull();
  });

  it('copies a tree like Node cpSync: links as links, directories and files with their modes', () => {
    const store = installed();
    store.chmodSync(`${root}/node_modules/x`, 0o700);
    const authority = authorityOver(store);
    authority.cpSync(`${root}/node_modules`, `${root}/copy`, { recursive: true });
    expect(store.readlinkSync(`${root}/copy/.bin/x`)).toBe('../x/cli.js');
    expect(store.readlinkSync(`${root}/copy/foo`)).toBe('.pnpm/foo@1.0.0/node_modules/foo');
    expect(store.statSync(`${root}/copy/x`).mode).toBe(0o700);
    expect(store.statSync(`${root}/copy/x/cli.js`).mode).toBe(0o755);
    expect(authority.snapshot().entries.find((e) => e.path === `${root}/copy/foo`)?.kind).toBe(
      'link',
    );
    authority.cpSync(`${root}/node_modules/.bin/x`, `${root}/x-link`);
    expect(store.readlinkSync(`${root}/x-link`)).toBe('../x/cli.js');
  });

  it('leaves following to the owner view: the authority names the link, the view reads through it', () => {
    const authority = authorityOver(installed());
    expect(() => authority.readFileBytesSync(`${root}/node_modules/foo/package.json`)).toThrow(
      expect.objectContaining({ code: 'ELINK', path: `${root}/node_modules/foo` }),
    );
    const owner = followingOwnerAuthority(authority, linkView(authority));
    expect(dec.decode(owner.readFileBytesSync(`${root}/node_modules/.bin/x`))).toBe('cli');
    owner.writeFileSync(`${root}/node_modules/foo/index.js`, enc.encode('x'));
    const real = `${root}/node_modules/.pnpm/foo@1.0.0/node_modules/foo/index.js`;
    expect(owner.versionOf(real)).not.toBeNull();
    expect(owner.versionOf(`${root}/node_modules/foo/index.js`)).toBeNull();
    expect(owner.realpathSync(`${root}/node_modules/foo`)).toBe(
      `${root}/node_modules/.pnpm/foo@1.0.0/node_modules/foo`,
    );
    expect(() => owner.statSync(`${root}/node_modules/.bin`)).not.toThrow(VfsError);
  });

  it('reads a guest-written target in the guest namespace, mapped through the layout (ADR-0531)', () => {
    // Owner: project /c/tree, guest areas /c/guest/{tmp,home}; guest: /home/project, /home/rifty.
    const store = new MemoryFsSync();
    store.mkdirSync('/c/tree/src', { recursive: true });
    store.writeFileSync('/c/tree/src/main.js', enc.encode('MAIN'));
    store.mkdirSync('/c/guest/home/store', { recursive: true });
    store.writeFileSync('/c/guest/home/store/pkg.js', enc.encode('MOUNT-RIGHT'));
    // An owner entry at the literal guest path: never what the guest link names.
    store.mkdirSync('/home/rifty/store', { recursive: true });
    store.writeFileSync('/home/rifty/store/pkg.js', enc.encode('MOUNT-WRONG'));
    store.symlinkSync('/home/rifty/store', '/c/tree/abs'); // guest absolute, another mount
    store.symlinkSync('../rifty/store/pkg.js', '/c/tree/rel'); // relative, out of the mount
    store.symlinkSync('/home/project/src', '/c/tree/self'); // guest absolute, same mount
    store.symlinkSync('/home/project/../project/src', '/c/tree/dotdot');
    store.symlinkSync('/etc/passwd', '/c/tree/absent');
    store.symlinkSync('/home', '/c/tree/virtual');
    store.symlinkSync('/../home/project/src', '/c/tree/rootdotdot'); // `..` at `/` stays at `/`
    // The project's `.rifty` is not in the guest namespace (guest: `Invalid project path`).
    store.mkdirSync('/c/tree/.rifty', { recursive: true });
    store.writeFileSync('/c/tree/.rifty/key', enc.encode('OWNER'));
    store.symlinkSync('/home/project/.rifty/key', '/c/tree/exposed');
    store.symlinkSync('.rifty', '/c/tree/exposed-rel');
    store.symlinkSync('/home/project', '/c/tree/root'); // the project root: its `.rifty` stays hidden
    store.mkdirSync('/c/tree/sub', { recursive: true });
    store.mkdirSync('/c/guest/home/.pnpm/projects', { recursive: true });
    store.symlinkSync('/home/project', '/c/guest/home/.pnpm/projects/h'); // pnpm's back-reference
    const authority = authorityOver(store);
    const layout = createGuestLayout('/home/project', '/c/tree');
    const view = new LinkResolvingFsSync(authority, { realm: ownerLinkRealm(() => layout) });
    const owner = followingOwnerAuthority(authority, view);
    expect(dec.decode(owner.readFileBytesSync('/c/tree/abs/pkg.js'))).toBe('MOUNT-RIGHT');
    expect(dec.decode(owner.readFileBytesSync('/c/tree/rel'))).toBe('MOUNT-RIGHT');
    expect(dec.decode(owner.readFileBytesSync('/c/tree/self/main.js'))).toBe('MAIN');
    expect(dec.decode(owner.readFileBytesSync('/c/guest/home/.pnpm/projects/h/src/main.js'))).toBe(
      'MAIN',
    );
    expect(owner.realpathSync('/c/tree/abs')).toBe('/c/guest/home/store');
    expect(view.canonical('/c/tree/abs/pkg.js', true)).toBe('/c/guest/home/store/pkg.js');
    expect(owner.existsSync('/c/tree/absent')).toBe(false);
    expect(() => owner.readFileBytesSync('/c/tree/absent')).toThrow(
      expect.objectContaining({ code: 'ENOENT' }),
    );
    expect(() => owner.readdirSync('/c/tree/virtual')).toThrow('vfs.links.realm-target-unbacked');
    expect(() => owner.readdirSync('/c/tree/dotdot')).toThrow('vfs.links.realm-target-dotdot');
    expect(dec.decode(owner.readFileBytesSync('/c/tree/rootdotdot/main.js'))).toBe('MAIN');
    expect(dec.decode(owner.readFileBytesSync('/c/tree/root/src/main.js'))).toBe('MAIN');
    for (const path of [
      '/c/tree/exposed',
      '/c/tree/exposed-rel/key',
      '/c/tree/root/.rifty/key',
      '/c/tree/root/sub/../.rifty/key',
      '/c/tree/root/root/.rifty/key',
    ])
      expect(() => owner.readFileBytesSync(path)).toThrow(
        expect.objectContaining({ code: 'ENOENT' }),
      );
    // Without a layout (no active project) the store's own namespace answers.
    const none = new LinkResolvingFsSync(authority, { realm: ownerLinkRealm(() => null) });
    expect(dec.decode(none.readFileBytesSync('/c/tree/abs/pkg.js'))).toBe('MOUNT-WRONG');
  });
});

/**
 * A page commit is versioned by the path it names; one that a link would carry elsewhere (a link
 * on the way, or a write onto a final link: write(2) follows it) is a named gap, never a version
 * conflict or a raw `ELINK` (the page reads through links, so an editor can hold such a path).
 */
describe('page commits that a link would carry', () => {
  const foo = `${root}/node_modules/foo`;
  const real = `${root}/node_modules/.pnpm/foo@1.0.0/node_modules/foo`;
  const bin = `${root}/node_modules/.bin/x`;
  type Row = readonly [
    string,
    (version: (path: string) => string) => HostCommitRequest,
    string | null,
  ];
  const ROWS: readonly Row[] = [
    [
      'save through a dir link',
      (v) => ({
        kind: 'write',
        operationId: 'w1',
        path: `${foo}/package.json`,
        data: enc.encode('{"a":1}'),
        expectedVersion: v(`${real}/package.json`),
      }),
      'workbench.files.write(through-link)',
    ],
    [
      'create through a dir link',
      () => ({
        kind: 'write',
        operationId: 'w2',
        path: `${foo}/new.js`,
        data: enc.encode('n'),
        expectedVersion: null,
      }),
      'workbench.files.write(through-link)',
    ],
    [
      'save onto a final link',
      (v) => ({
        kind: 'write',
        operationId: 'w3',
        path: bin,
        data: enc.encode('w'),
        expectedVersion: v(bin),
      }),
      'workbench.files.write(symlink)',
    ],
    [
      'mkdir through a dir link',
      () => ({ kind: 'mkdir', operationId: 'm1', path: `${foo}/dir`, expectedVersion: null }),
      'workbench.files.mkdir(through-link)',
    ],
    [
      'remove through a dir link',
      (v) => ({
        kind: 'remove',
        operationId: 'r1',
        path: `${foo}/package.json`,
        expectedVersion: v(`${real}/package.json`),
      }),
      'workbench.files.remove(through-link)',
    ],
    [
      'rename out through a dir link',
      (v) => ({
        kind: 'rename',
        operationId: 'n1',
        sourcePath: `${foo}/package.json`,
        targetPath: `${root}/p.json`,
        expectedSourceVersion: v(`${real}/package.json`),
        expectedTargetVersion: null,
      }),
      'workbench.files.rename(through-link)',
    ],
    [
      'rename in through a dir link',
      (v) => ({
        kind: 'rename',
        operationId: 'n2',
        sourcePath: `${root}/node_modules/x/cli.js`,
        targetPath: `${foo}/cli.js`,
        expectedSourceVersion: v(`${root}/node_modules/x/cli.js`),
        expectedTargetVersion: null,
      }),
      'workbench.files.rename(through-link)',
    ],
    // The link itself, as rm(1) / rename(2) take it: no gap.
    [
      'remove a final link',
      (v) => ({ kind: 'remove', operationId: 'r2', path: bin, expectedVersion: v(bin) }),
      null,
    ],
    [
      'rename a final link',
      (v) => ({
        kind: 'rename',
        operationId: 'n3',
        sourcePath: bin,
        targetPath: `${root}/x-link`,
        expectedSourceVersion: v(bin),
        expectedTargetVersion: null,
      }),
      null,
    ],
  ];

  it.each(ROWS)('%s', (_name, request, feature) => {
    const authority = authorityOver(installed());
    const commit = request((path) => {
      const version = authority.versionOf(path);
      if (version === null) throw new Error(`no version for ${path}`);
      return version;
    });
    const before = authority.snapshot();
    if (feature === null) {
      authority.applyHostCommit(commit);
      if (commit.kind === 'rename')
        expect(authority.readlinkSync(commit.targetPath)).toBe('../x/cli.js');
      expect(authority.existsSync(bin)).toBe(false);
      expect(dec.decode(authority.readFileBytesSync(`${root}/node_modules/x/cli.js`))).toBe('cli');
      return;
    }
    let caught: unknown = null;
    try {
      authority.applyHostCommit(commit);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(NotImplementedError);
    expect((caught as NotImplementedError).feature).toBe(feature);
    expect(authority.snapshot()).toEqual(before);
  });
});
