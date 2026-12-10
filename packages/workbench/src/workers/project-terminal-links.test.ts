import {
  chmodSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from '@riftydev/runtime-js/builtins/fs';
import { VfsError } from '@riftydev/vfs';
import { MemoryFsSync, resetSyncMirror, setSyncMirror } from '@riftydev/vfs/internal';
import { afterEach, describe, expect, it } from 'vitest';
import { createGuestLayout } from './guest-layout.ts';
import {
  ProjectTerminalFsSync,
  createProjectTerminalNamespace,
} from './project-terminal-namespace.ts';

const owner = '/.rifty/workbench/v2/projects/links/tree';
const enc = new TextEncoder();
const text = (path: string) => readFileSync(path, 'utf8');

/** The owner store as npm/pnpm leave it: `.bin` shim link and a pnpm directory link. */
function installedStore(): MemoryFsSync {
  const store = new MemoryFsSync();
  store.mkdirSync(`${owner}/node_modules/x`, { recursive: true });
  store.writeFileSync(`${owner}/node_modules/x/cli.js`, enc.encode('cli'), 0o755);
  store.mkdirSync(`${owner}/node_modules/.bin`, { recursive: true });
  store.symlinkSync('../x/cli.js', `${owner}/node_modules/.bin/x`);
  const real = `${owner}/node_modules/.pnpm/foo@1.0.0/node_modules/foo`;
  store.mkdirSync(real, { recursive: true });
  store.writeFileSync(`${real}/package.json`, enc.encode('{"name":"foo"}'));
  store.symlinkSync('.pnpm/foo@1.0.0/node_modules/foo', `${owner}/node_modules/foo`);
  return store;
}

function guest(store: MemoryFsSync): ProjectTerminalFsSync {
  const view = new ProjectTerminalFsSync(store, createGuestLayout('/home/project', owner));
  setSyncMirror(view);
  return view;
}

afterEach(() => resetSyncMirror());

describe('ProjectTerminalFsSync links and modes (ADR-0596)', () => {
  it('follows npm .bin and pnpm directory links in the guest namespace', () => {
    guest(installedStore());
    expect(text('/home/project/node_modules/.bin/x')).toBe('cli');
    expect(lstatSync('/home/project/node_modules/.bin/x').isSymbolicLink()).toBe(true);
    expect(readlinkSync('/home/project/node_modules/.bin/x')).toBe('../x/cli.js');
    expect(realpathSync('/home/project/node_modules/.bin/x')).toBe(
      '/home/project/node_modules/x/cli.js',
    );
    expect(statSync('/home/project/node_modules/.bin/x').mode & 0o777).toBe(0o755);
    expect(text('/home/project/node_modules/foo/package.json')).toBe('{"name":"foo"}');
    expect(readdirSync('/home/project/node_modules/foo')).toEqual(['package.json']);
    expect(realpathSync('/home/project/node_modules/foo')).toBe(
      '/home/project/node_modules/.pnpm/foo@1.0.0/node_modules/foo',
    );
  });

  it('keeps an absolute target verbatim and resolves it as a guest path across mounts', () => {
    const store = installedStore();
    guest(store);
    mkdirSync('/tmp/shared');
    writeFileSync('/tmp/shared/a.txt', 'tmp-side');
    symlinkSync('/tmp/shared', '/home/project/shared');
    symlinkSync('/home/project/node_modules/x/cli.js', '/home/rifty/cli');
    expect(store.readlinkSync(`${owner}/shared`)).toBe('/tmp/shared');
    expect(text('/home/project/shared/a.txt')).toBe('tmp-side');
    expect(realpathSync('/home/project/shared/a.txt')).toBe('/tmp/shared/a.txt');
    expect(text('/home/rifty/cli')).toBe('cli');
    writeFileSync('/home/project/shared/b.txt', 'through');
    expect(text('/tmp/shared/b.txt')).toBe('through');
  });

  // Node 24.16.0 on Linux, the same layout as real dirs: {"a":"cli","real":"/home/rifty/cli",
  // "b":"t","dots":"t","list":["t.txt"]}.
  it('resolves a relative link across mounts and a physical `..` through it', () => {
    guest(installedStore());
    writeFileSync('/home/rifty/cli', 'cli');
    writeFileSync('/tmp/t.txt', 't');
    symlinkSync('../rifty', '/home/project/rhome');
    symlinkSync('../../tmp', '/home/project/rtmp');
    expect({
      a: text('/home/project/rhome/cli'),
      real: realpathSync('/home/project/rhome/cli'),
      b: text('/home/project/rtmp/t.txt'),
      dots: text('/home/project/rhome/../project/rtmp/t.txt'),
      list: readdirSync('/home/project/rtmp'),
    }).toEqual({ a: 'cli', real: '/home/rifty/cli', b: 't', dots: 't', list: ['t.txt'] });
  });

  // Node 24 on Linux (probed): writeFileSync mode 0o700 → 0o700; rmSync of a `.bin` link and
  // rmSync({recursive}) of a pnpm dir link remove the link, the target stays.
  it('carries modes and removes a link, not its target', () => {
    const store = installedStore();
    guest(store);
    writeFileSync('/home/project/run.sh', '#!/bin/sh\n', { mode: 0o700 });
    expect(statSync('/home/project/run.sh').mode & 0o777).toBe(0o700);
    chmodSync('/home/project/run.sh', 0o755);
    expect(store.statSync(`${owner}/run.sh`).mode).toBe(0o755);
    mkdirSync('/home/project/private', { mode: 0o700 });
    expect(store.statSync(`${owner}/private`).mode).toBe(0o700);
    rmSync('/home/project/node_modules/.bin/x');
    expect(store.existsSync(`${owner}/node_modules/x/cli.js`)).toBe(true);
    rmSync('/home/project/node_modules/foo', { recursive: true });
    expect(store.existsSync(`${owner}/node_modules/.pnpm/foo@1.0.0/node_modules/foo`)).toBe(true);
  });

  it('names a link the store meets by its guest path', () => {
    const view = new ProjectTerminalFsSync(
      installedStore(),
      createGuestLayout('/home/project', owner),
    );
    const thrown = (() => {
      try {
        view.readFileBytesSync('/home/project/node_modules/foo/package.json');
      } catch (error) {
        return error;
      }
    })();
    expect(thrown).toBeInstanceOf(VfsError);
    expect(thrown).toMatchObject({ code: 'ELINK', path: '/home/project/node_modules/foo' });
    expect(view.lstatSync('/home').isDirectory).toBe(true);
    expect(() => view.readlinkSync('/home')).toThrow(expect.objectContaining({ code: 'EINVAL' }));
    expect(() => view.symlinkSync('x', '/home/project')).toThrow(
      expect.objectContaining({ code: 'EEXIST' }),
    );
  });

  it('hands the shell a namespace view and publishes link/chmod intents as project writes', () => {
    const store = installedStore();
    const seen: unknown[] = [];
    const namespace = createProjectTerminalNamespace({
      layout: createGuestLayout('/home/project', owner),
      fileSystem: store,
      mutationGuard: (intents, apply) => {
        seen.push(...intents);
        return apply();
      },
    });
    expect(
      new TextDecoder().decode(
        namespace.fileSystem.readFileBytesSync('/home/project/node_modules/.bin/x'),
      ),
    ).toBe('cli');
    namespace.mutationGuard?.(
      [
        { kind: 'symlink', path: '/home/project/l' },
        { kind: 'chmod', path: '/home/project/run.sh' },
        { kind: 'symlink', path: '/tmp/private' },
      ],
      () => undefined,
    );
    expect(seen).toEqual([
      { kind: 'symlink', path: `${owner}/l` },
      { kind: 'chmod', path: `${owner}/run.sh` },
    ]);
    expect(() =>
      namespace.mutationGuard?.([{ kind: 'symlink', path: '/home/project' }], () => undefined),
    ).toThrow(expect.objectContaining({ code: 'EEXIST' }));
  });
});
