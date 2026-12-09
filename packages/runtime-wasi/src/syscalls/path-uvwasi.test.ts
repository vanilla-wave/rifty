/**
 * `path_*` link/sandbox rows against the oracle, live: the same tree on disk under Node's
 * `node:wasi` (uvwasi) and in a MemoryFsSync under rifty's syscalls, the same call on both, the
 * same answer expected (ADR-0596). Rows where uvwasi differs from wasmtime/Linux included.
 */
import { lstatSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WASI } from 'node:wasi';
import { MemoryFsSync, resetSyncMirror, setSyncMirror } from '@riftydev/vfs/internal';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { setupPathCtx } from './path-test-fixture.ts';
import {
  OFLAGS_CREAT as CREAT,
  OFLAGS_DIRECTORY as DIR,
  OFLAGS_EXCL as EXCL,
  LOOKUPFLAGS_SYMLINK_FOLLOW as F,
} from './shared.ts';

/** `{root}` = the tree's root on each side (host temp dir / VFS `/`). */
const CHAIN = 32;
const TREE: readonly (readonly [string, 'dir' | 'file' | 'link', string?])[] = [
  ['work', 'dir'],
  ['work/target.txt', 'file', 'hello'],
  ['work/phys.txt', 'file', 'lexical'],
  ['work/d', 'dir'],
  ['work/d/f', 'file', 'F'],
  ['work/d/phys.txt', 'file', 'physical'],
  ['work/d/sub', 'dir'],
  ['work/d/sub/x', 'file', 'X'],
  ['outside', 'dir'],
  ['outside/f', 'file', 'out'],
  ['work/ln', 'link', 'target.txt'],
  ['work/dangling', 'link', 'nope'],
  ['work/dl', 'link', 'd'],
  ['work/deep', 'link', 'd/sub'],
  ['work/esc', 'link', '../outside'],
  ['work/escf', 'link', '../outside/f'],
  ['work/abs-in', 'link', '{root}/work/target.txt'],
  ['work/abs-out', 'link', '{root}/outside/f'],
  ['work/loop-a', 'link', 'loop-b'],
  ['work/loop-b', 'link', 'loop-a'],
  ...Array.from({ length: CHAIN }, (_, i) => [`work/c${i}`, 'link', `c${i + 1}`] as const),
  [`work/c${CHAIN}`, 'file', 'end'],
];

type Call =
  | {
      readonly op: 'filestat';
      readonly path: string;
      readonly lookup: number;
      readonly fromSub?: true;
    }
  | { readonly op: 'open'; readonly path: string; readonly lookup: number; readonly oflags: number }
  | { readonly op: 'readlink'; readonly path: string; readonly buf: number };

interface Side {
  readonly imports: Record<string, (...args: never[]) => number>;
  readonly memory: () => ArrayBuffer;
  /** After the call: does `work/<name>` exist (not following a final link)? */
  readonly exists: (name: string) => boolean;
}

const tmp: string[] = [];
afterAll(() => {
  for (const dir of tmp) rmSync(dir, { recursive: true, force: true });
});
afterEach(() => resetSyncMirror());

// A module exporting `memory` and `_initialize` (no imports): `node:wasi` needs one to bind memory.
const MODULE = new Uint8Array([
  0,
  0x61,
  0x73,
  0x6d,
  1,
  0,
  0,
  0,
  1,
  4,
  1,
  0x60,
  0,
  0,
  3,
  2,
  1,
  0,
  5,
  3,
  1,
  0,
  1,
  7,
  0x18,
  2,
  6,
  ...new TextEncoder().encode('memory'),
  2,
  0,
  11,
  ...new TextEncoder().encode('_initialize'),
  0,
  0,
  10,
  4,
  1,
  2,
  0,
  0x0b,
]);

function nodeSide(): Side {
  const root = mkdtempSync(join(tmpdir(), 'rifty-uvwasi-'));
  tmp.push(root);
  for (const [path, kind, value] of TREE) {
    const at = join(root, path);
    if (kind === 'dir') mkdirSync(at);
    else if (kind === 'file') writeFileSync(at, value ?? '');
    else symlinkSync((value ?? '').replace('{root}', root), at);
  }
  const wasi = new WASI({ version: 'preview1', preopens: { '/work': join(root, 'work') } });
  const instance = new WebAssembly.Instance(new WebAssembly.Module(MODULE), {});
  wasi.initialize(instance);
  const memory = instance.exports.memory as WebAssembly.Memory;
  return {
    imports: wasi.wasiImport as Side['imports'],
    memory: () => memory.buffer,
    exists: (name) => {
      try {
        lstatSync(join(root, 'work', name));
        return true;
      } catch {
        return false;
      }
    },
  };
}

function riftySide(): Side {
  const store = new MemoryFsSync();
  for (const [path, kind, value] of TREE) {
    const at = `/${path}`;
    if (kind === 'dir') store.mkdirSync(at, {});
    else if (kind === 'file') store.writeFileSync(at, new TextEncoder().encode(value ?? ''));
    else store.symlinkSync((value ?? '').replace('{root}', ''), at);
  }
  setSyncMirror(store);
  const t = setupPathCtx();
  return {
    imports: t.ns as unknown as Side['imports'],
    memory: () => t.memory.buffer,
    exists: (name) => {
      try {
        store.lstatSync(`/work/${name}`);
        return true;
      } catch {
        return false;
      }
    },
  };
}

/** One call on one side; what a guest observes of it. */
function run(side: Side, call: Call): Record<string, unknown> {
  const call32 = side.imports as unknown as Record<
    string,
    (...args: (number | bigint)[]) => number
  >;
  const bytes = () => new Uint8Array(side.memory());
  const view = () => new DataView(side.memory());
  const put = (s: string): number => {
    const b = new TextEncoder().encode(s);
    bytes().set(b, 1024);
    return b.length;
  };
  let fd = 3;
  if ('fromSub' in call && call.fromSub) {
    const len = put('d');
    if (call32.path_open?.(3, F, 1024, len, DIR, 0n, 0n, 0, 512) !== 0) return { setup: 'failed' };
    fd = view().getUint32(512, true);
  }
  const len = put(call.path);
  if (call.op === 'filestat') {
    const rc = call32.path_filestat_get?.(fd, call.lookup, 1024, len, 2048) as number;
    if (rc !== 0) return { rc };
    const type = bytes()[2048 + 16];
    // A directory's size is the host filesystem's (ext4: 4096), not a link property.
    return type === 3
      ? { rc, type }
      : { rc, type, size: Number(view().getBigUint64(2048 + 32, true)) };
  }
  if (call.op === 'readlink') {
    const rc = call32.path_readlink?.(fd, 1024, len, 3072, call.buf, 4000) as number;
    if (rc !== 0) return { rc };
    const used = view().getUint32(4000, true);
    return { rc, text: new TextDecoder().decode(bytes().slice(3072, 3072 + used)) };
  }
  const rc = call32.path_open?.(fd, call.lookup, 1024, len, call.oflags, 0n, 0n, 0, 512) as number;
  return { rc, nope: side.exists('nope') };
}

const rows: readonly (readonly [string, Call])[] = [
  // Final link, lookupflags.
  ['filestat link nofollow', { op: 'filestat', path: 'ln', lookup: 0 }],
  ['filestat link follow', { op: 'filestat', path: 'ln', lookup: F }],
  ['filestat dangling follow', { op: 'filestat', path: 'dangling', lookup: F }],
  ['filestat through a dir link', { op: 'filestat', path: 'dl/f', lookup: 0 }],
  ['filestat loop follow', { op: 'filestat', path: 'loop-a', lookup: F }],
  ['filestat 31 links', { op: 'filestat', path: 'c1', lookup: F }],
  ['filestat 32 links', { op: 'filestat', path: 'c0', lookup: F }],
  // `..` after a link: lexical.
  [
    '`..` after a link (lexical, present)',
    { op: 'filestat', path: 'deep/../d/phys.txt', lookup: F },
  ],
  ['`..` after a link (physical name)', { op: 'filestat', path: 'deep/../x', lookup: F }],
  ['`..` after a link to the base', { op: 'filestat', path: 'deep/..', lookup: F }],
  ['`..` after a link above the base', { op: 'filestat', path: 'deep/../..', lookup: F }],
  // Sandbox: code 76 and what uvwasi leaves to the kernel.
  ['`..` above the base', { op: 'filestat', path: '../outside/f', lookup: F }],
  ['`..` above the base after a name', { op: 'filestat', path: 'd/../../outside/f', lookup: F }],
  ['absolute guest path', { op: 'filestat', path: '/work/target.txt', lookup: F }],
  [
    '`..` from a sub-directory fd',
    { op: 'filestat', path: '../target.txt', lookup: F, fromSub: true },
  ],
  ['final link out, followed', { op: 'filestat', path: 'escf', lookup: F }],
  ['final link out, not followed', { op: 'filestat', path: 'escf', lookup: 0 }],
  ['absolute target, followed', { op: 'filestat', path: 'abs-in', lookup: F }],
  ['intermediate link out (kernel)', { op: 'filestat', path: 'esc/f', lookup: 0 }],
  ['intermediate link out, followed (kernel)', { op: 'filestat', path: 'esc/f', lookup: F }],
  // path_open.
  ['open link nofollow (open(2) follows)', { op: 'open', path: 'ln', lookup: 0, oflags: 0 }],
  ['open dir link nofollow O_DIRECTORY', { op: 'open', path: 'dl', lookup: 0, oflags: DIR }],
  ['open dangling nofollow', { op: 'open', path: 'dangling', lookup: 0, oflags: 0 }],
  ['open final link out nofollow (kernel)', { op: 'open', path: 'escf', lookup: 0, oflags: 0 }],
  ['open final link out follow', { op: 'open', path: 'escf', lookup: F, oflags: 0 }],
  ['open absolute target nofollow (kernel)', { op: 'open', path: 'abs-out', lookup: 0, oflags: 0 }],
  ['open absolute target follow', { op: 'open', path: 'abs-out', lookup: F, oflags: 0 }],
  ['open intermediate link out (kernel)', { op: 'open', path: 'esc/f', lookup: 0, oflags: 0 }],
  ['open 32 links nofollow (kernel)', { op: 'open', path: 'c0', lookup: 0, oflags: 0 }],
  [
    'O_CREAT|O_EXCL on a link nofollow',
    { op: 'open', path: 'ln', lookup: 0, oflags: CREAT | EXCL },
  ],
  [
    'O_CREAT|O_EXCL dangling nofollow',
    { op: 'open', path: 'dangling', lookup: 0, oflags: CREAT | EXCL },
  ],
  [
    'O_CREAT|O_EXCL dangling follow',
    { op: 'open', path: 'dangling', lookup: F, oflags: CREAT | EXCL },
  ],
  ['O_CREAT dangling nofollow', { op: 'open', path: 'dangling', lookup: 0, oflags: CREAT }],
  // path_readlink buffer.
  ['readlink buf < len', { op: 'readlink', path: 'ln', buf: 9 }],
  ['readlink buf = len', { op: 'readlink', path: 'ln', buf: 10 }],
  ['readlink buf = len + 1', { op: 'readlink', path: 'ln', buf: 11 }],
  ['readlink a non-link', { op: 'readlink', path: 'target.txt', buf: 100 }],
  ['readlink missing', { op: 'readlink', path: 'missing', buf: 100 }],
];

describe('path_* against live node:wasi (uvwasi)', () => {
  it.each(rows)('%s', (_name, call) => {
    const expected = run(nodeSide(), call);
    expect(run(riftySide(), call)).toEqual(expected);
  });
});
