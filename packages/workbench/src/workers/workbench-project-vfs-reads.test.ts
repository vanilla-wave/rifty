/**
 * Atomic page reads over a tree with links (ADR-0596). Listing shows a link as a link (Linux
 * `ls -l src` on WSL: `lib -> ../lib`); reading through one follows it in the project's guest
 * namespace, as the guest's own `fs.readFileSync` / `fs.readdirSync` do (oracle: real Node fs).
 */
import * as nodeFs from 'node:fs';
import * as os from 'node:os';
import * as nodePath from 'node:path';
import { VfsError } from '@riftydev/vfs';
import { MemoryFsSync } from '@riftydev/vfs/internal';
import { afterAll, describe, expect, it } from 'vitest';
import { inspectOwnerProjectVfsFrame } from '../workbench/project-vfs-protocol.ts';
import { createOwnerVfsAuthority } from './owner-vfs-authority.ts';
import { atomicDirectory, atomicFile, projectReads } from './workbench-project-vfs-reads.ts';

const ROOT = '/projects/p';
const GUEST = '/home/project';
const enc = new TextEncoder();
const dec = new TextDecoder();

/** Files + links of the project tree; a target under GUEST is the guest's absolute path. */
const FILES: Record<string, string> = {
  'lib/a.js': 'a',
  'lib/sub/b.js': 'b',
  'src/main.js': 'm',
};
const LINKS: Record<string, string> = {
  'src/lib': '../lib',
  'src/abs': `${GUEST}/lib`,
  'src/a': '../lib/a.js',
  'src/absa': `${GUEST}/lib/a.js`,
  'src/chain': 'a',
  'src/up': '..',
  'src/dangling': '../nope',
  'src/loop1': 'loop2',
  'src/loop2': 'loop1',
  'lib/sub/back': '../../src/lib',
  // A target ending in `/` names a directory (path_resolution(7)).
  'src/aslash': '../lib/a.js/',
  'src/absaslash': `${GUEST}/lib/a.js/`,
  'src/libslash': '../lib/',
  'src/ghostslash': '../nope/',
};

function build(write: {
  file(path: string, text: string): void;
  dir(path: string): void;
  link(target: string, path: string): void;
}): void {
  for (const dir of ['lib/sub', 'src']) write.dir(dir);
  for (const [path, text] of Object.entries(FILES)) write.file(path, text);
  for (const [path, target] of Object.entries(LINKS)) write.link(target, path);
}

function store(): MemoryFsSync {
  const fs = new MemoryFsSync();
  build({
    dir: (p) => fs.mkdirSync(`${ROOT}/${p}`, { recursive: true }),
    file: (p, text) => fs.writeFileSync(`${ROOT}/${p}`, enc.encode(text)),
    link: (target, p) => fs.symlinkSync(target, `${ROOT}/${p}`),
  });
  return fs;
}

const tmp = nodeFs.mkdtempSync(nodePath.join(os.tmpdir(), 'rifty-project-reads-'));
afterAll(() => nodeFs.rmSync(tmp, { recursive: true, force: true }));
build({
  dir: (p) => nodeFs.mkdirSync(`${tmp}/${p}`, { recursive: true }),
  file: (p, text) => nodeFs.writeFileSync(`${tmp}/${p}`, text),
  // The guest's absolute path lands on the same tree in the oracle's namespace.
  link: (target, p) =>
    nodeFs.symlinkSync(
      target.startsWith(GUEST) ? tmp + target.slice(GUEST.length) : target,
      `${tmp}/${p}`,
    ),
});

type Outcome = { readonly read: string | readonly string[] } | 'absent' | 'ELOOP';

function nodeOutcome(read: () => string | readonly string[]): Outcome {
  try {
    return { read: read() };
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ELOOP') return 'ELOOP';
    if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'EISDIR') return 'absent';
    throw error;
  }
}

function riftyOutcome(read: () => string | readonly string[]): Outcome {
  try {
    return { read: read() };
  } catch (error) {
    if (error instanceof VfsError && error.code === 'ELOOP') return 'ELOOP';
    if (error instanceof Error && /^No (file|directory) exists at /.test(error.message))
      return 'absent';
    throw error;
  }
}

/**
 * Declared (backlog vfs/one-path-walk-for-consumers): the owner's realm view lands a link whose
 * target ends in `/` on a file (Node: `ENOTDIR`). Pinned both ways: a fix reds the row.
 */
const DECLARED_READS: Readonly<Record<string, Outcome>> = {
  'src/aslash': { read: 'a' },
  'src/absaslash': { read: 'a' },
};

const reads = () => {
  const authority = createOwnerVfsAuthority(store());
  return { authority, view: projectReads(authority, GUEST, ROOT) };
};

const TAILS = ['', '/a.js', '/sub', '/sub/b.js', '/sub/back/a.js', '/main.js', '/x'];
const PATHS = [...Object.keys(LINKS), 'lib', 'lib/a.js', 'nope']
  .flatMap((start) => TAILS.map((tail) => `${start}${tail}`))
  .filter((path, at, all) => all.indexOf(path) === at);

describe('atomic project reads follow links in the guest namespace (Node fs oracle)', () => {
  it.each(PATHS)('readFile %s', (path) => {
    const { view } = reads();
    const expected = nodeOutcome(() => nodeFs.readFileSync(`${tmp}/${path}`, 'utf8'));
    const entry = () => atomicFile(view, `${ROOT}/${path}`);
    const pin = DECLARED_READS[path];
    if (pin !== undefined) {
      expect(riftyOutcome(() => dec.decode(entry().content))).toEqual(pin);
      expect(expected).not.toEqual(pin);
      return;
    }
    expect(riftyOutcome(() => dec.decode(entry().content))).toEqual(expected);
    if (typeof expected === 'object') expect(entry().path).toBe(`${ROOT}/${path}`);
  });

  it.each(PATHS)('readdir %s', (path) => {
    const { view } = reads();
    const expected = nodeOutcome(() => nodeFs.readdirSync(`${tmp}/${path}`).sort());
    const listed = () => atomicDirectory(view, `${ROOT}/${path}`);
    expect(
      riftyOutcome(() =>
        listed()
          .map((entry) => entry.path.slice(`${ROOT}/${path}/`.length))
          .sort(),
      ),
    ).toEqual(expected);
  });
});

describe('atomic project reads with links', () => {
  it('lists a link as a link entry with its target and own version', () => {
    const { authority, view } = reads();
    const entries = atomicDirectory(view, `${ROOT}/lib/sub`);
    expect(entries).toEqual([
      { path: `${ROOT}/lib/sub/b.js`, kind: 'file', size: 1, version: expect.any(String) },
      {
        path: `${ROOT}/lib/sub/back`,
        kind: 'link',
        size: 13,
        target: '../../src/lib',
        version: authority.versionOf(`${ROOT}/lib/sub/back`),
      },
    ]);
    expect(() =>
      inspectOwnerProjectVfsFrame({
        type: 'workbench:project-vfs-read-directory-result',
        requestId: 'r',
        ok: true,
        ownerEpoch: authority.ownerEpoch,
        treeRevision: authority.treeRevision,
        entries,
      }),
    ).not.toThrow();
  });

  it('a read through a link carries the version of what it read', () => {
    const { authority, view } = reads();
    const real = authority.versionOf(`${ROOT}/lib/a.js`);
    expect(atomicFile(view, `${ROOT}/src/absa`).version).toBe(real);
    expect(atomicFile(view, `${ROOT}/src/lib/a.js`).version).toBe(real);
    const listed = atomicDirectory(view, `${ROOT}/src/abs`).find((e) => e.path.endsWith('/a.js'));
    expect(listed).toMatchObject({ path: `${ROOT}/src/abs/a.js`, size: 1, version: real });
  });

  it("a target in the guest's hidden `.rifty` is absent, as the guest sees it", () => {
    const fs = store();
    fs.mkdirSync(`${ROOT}/.rifty`, { recursive: true });
    fs.writeFileSync(`${ROOT}/.rifty/secret`, enc.encode('s'));
    fs.symlinkSync(`${GUEST}/.rifty`, `${ROOT}/src/hidden`);
    const view = projectReads(createOwnerVfsAuthority(fs), GUEST, ROOT);
    expect(
      riftyOutcome(() => dec.decode(atomicFile(view, `${ROOT}/src/hidden/secret`).content)),
    ).toBe('absent');
    expect(riftyOutcome(() => atomicDirectory(view, `${ROOT}/src/hidden`).map((e) => e.path))).toBe(
      'absent',
    );
  });
});
