/**
 * The template layer's generated sequences (ADR-0572 §2, probe G): the small template, the seeded
 * generator, the tree and the oracle FS, shared by the carrier over the constructions
 * (`layered-fs-generated.test.ts`) and the guest sample in fresh isolates (isolate-host).
 */
import { MemoryFsSync } from '@riftydev/vfs/internal';
import { packTemplate, templateIndex } from '../../src/template-layer.ts';

// ---- the template: six files under /node_modules, every time T0 ----------------------------
export const T0 = 1_600_000_000_000;
export const TIMES0 = { mtimeMs: T0, atimeMs: T0, ctimeMs: T0, birthtimeMs: T0 };
export const TPL: Record<string, string> = {
  '/node_modules/a/package.json': '{"main":"index.js"}',
  '/node_modules/a/index.js': "module.exports = 'a';",
  '/node_modules/a/lib/x.js': 'x',
  '/node_modules/a/lib/y.js': 'y',
  '/node_modules/b/index.js': 'b',
  '/node_modules/b/sub/s.js': 's',
};
export const enc = new TextEncoder();
export const dec = new TextDecoder();
export const FILES = Object.entries(TPL).map(([p, t]) => [p, enc.encode(t)] as const);
export const DIRS = new Set(['/']);
for (const [p] of FILES) {
  const parts = p.split('/').filter(Boolean);
  for (let i = 1; i < parts.length; i++) DIRS.add(`/${parts.slice(0, i).join('/')}`);
}
export const SUBDIRS = [...DIRS].filter((d) => d !== '/').sort();

/** The product's template: one pack (index + bytes), its index built once and shared. */
export const PACK = packTemplate([
  { path: '/', dir: true, times: TIMES0 },
  ...SUBDIRS.map((path) => ({ path, dir: true, times: TIMES0 })),
  ...FILES.map(([path, bytes]) => ({ path, dir: false, bytes, times: TIMES0 })),
]);
export const INDEX = templateIndex(PACK);

// ---- the generator (probe G's, seeds and grammar unchanged) --------------------------------
export type Op = readonly [string, string, unknown?];
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const POOL = [
  ...SUBDIRS,
  ...Object.keys(TPL),
  '/node_modules/c',
  '/node_modules/c/z.js',
  '/node_modules/a/new',
  '/node_modules/a/new/n.js',
  '/node_modules/b/sub/t.js',
  '/workspace/w',
  '/workspace/w/f.js',
  // Same names as template entries, so copies and renames merge into template directories.
  '/workspace/w/lib',
  '/workspace/w/lib/x.js',
  '/node_modules/b/lib',
  '/node_modules/b/lib/x.js',
  '/workspace/g.js',
];
export const TIMES = [1_610_000_000_000, 1_620_000_000_000];
export const BODIES = ['one', "module.exports = 'a';", ''];
export const KINDS = [
  'mkdir',
  'write',
  'write',
  'hostwrite',
  'hostwrite',
  'cpconflict',
  'rm',
  'rm',
  'rename',
  'rename',
  'cp',
  'copy',
  'utimes',
  'read',
  'readdir',
  'stat',
];
export function sequence(seed: number): Op[] {
  const r = rng(seed);
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)] as T;
  const ops: Op[] = [];
  const len = 4 + Math.floor(r() * 10);
  for (let i = 0; i < len; i++) {
    const k = pick(KINDS);
    const p = pick(POOL);
    if (k === 'mkdir') ops.push([k, p, { recursive: r() < 0.5 }]);
    else if (k === 'write' || k === 'hostwrite') ops.push([k, p, pick(BODIES)]);
    else if (k === 'cpconflict') {
      // A source tree merged into a template directory, often with an entry whose kind clashes
      // with the destination's, so the copy fails midway after writing its first entries.
      const dst = pick(['/node_modules/a', '/node_modules/b', '/node_modules/a/lib']);
      const v = r();
      ops.push(['hostwrite', '/workspace/cc/f.js', 'f']);
      if (v < 0.5) {
        ops.push(['hostwrite', '/workspace/cc/index.js', pick(BODIES)]);
        ops.push(['write', pick(['/workspace/cc/lib', '/workspace/cc/sub']), 'x']);
      } else if (v < 0.75)
        ops.push([
          'hostwrite',
          pick(['/workspace/cc/index.js/k.js', '/workspace/cc/x.js/k.js']),
          'k',
        ]);
      else ops.push(['hostwrite', pick(['/workspace/cc/lib/n.js', '/workspace/cc/sub/n.js']), 'n']);
      ops.push(['cp', '/workspace/cc', dst]);
    } else if (k === 'rm') ops.push([k, p, { recursive: r() < 0.6, force: r() < 0.3 }]);
    else if (k === 'rename' || k === 'cp' || k === 'copy') ops.push([k, p, pick(POOL)]);
    else if (k === 'utimes') ops.push([k, p, pick(TIMES)]);
    else ops.push([k, p]);
  }
  return ops;
}

/**
 * The wide grammar (review of PR #517): `/` in the pool (its own removal, rename, copy), calls that
 * are refused or fail before others, a host write undone as over the cap (`sandbox.ts`), and a
 * directory given its template's times back or others, a file given another's bytes by reference.
 */
const WIDE_POOL = [...POOL, '/', '/', '/node_modules', '/workspace', '/tmp/none/x'];
const WIDE_KINDS = [
  ...KINDS,
  'refused',
  'refused',
  'rmtree',
  'rmtree',
  'mkdirs',
  'move',
  'restamp',
  'retime',
  'alias',
  'aliases',
  'alias',
];
export function wideSequence(seed: number): Op[] {
  const r = rng(seed);
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)] as T;
  const ops: Op[] = [];
  const len = 4 + Math.floor(r() * 10);
  for (let i = 0; i < len; i++) {
    const k = pick(WIDE_KINDS);
    const p = pick(WIDE_POOL);
    if (k === 'cpconflict') ops.push(...sequence(seed * 31 + i).filter((o) => o[0] !== 'stat'));
    else if (k === 'mkdir') ops.push([k, p, { recursive: r() < 0.5 }]);
    else if (k === 'mkdirs') ops.push(['mkdir', p, { recursive: true }]);
    else if (k === 'write' || k === 'hostwrite' || k === 'refused') ops.push([k, p, pick(BODIES)]);
    else if (k === 'rm') ops.push([k, p, { recursive: r() < 0.6, force: r() < 0.3 }]);
    else if (k === 'rmtree') ops.push(['rm', p, { recursive: true }]);
    else if (k === 'move') ops.push(['rename', pick(SUBDIRS), p]);
    else if (k === 'rename' || k === 'cp' || k === 'copy') ops.push([k, p, pick(WIDE_POOL)]);
    else if (k === 'aliases') ops.push([k, pick(Object.keys(TPL)), 40]);
    else if (k === 'alias') ops.push([k, pick(Object.keys(TPL)), p]);
    else if (k === 'retime') ops.push([k, p, pick(TIMES)]);
    else if (k === 'utimes') ops.push([k, p, pick([...TIMES, T0])]);
    else ops.push([k, p]);
  }
  return ops;
}

/** The `FsSync` calls a sequence makes (rifty's interface: the layer's and the flat FS's). */
export interface Fs {
  existsSync(p: string): boolean;
  readFileBytesSync(p: string): Uint8Array;
  writeFileSync(p: string, d: Uint8Array): void;
  readdirSync(p: string): readonly { name: string; isDirectory: boolean }[];
  mkdirSync(p: string, o: { recursive?: boolean }): void;
  rmSync(p: string, o: { recursive?: boolean; force?: boolean }): void;
  renameSync(s: string, d: string): void;
  cpSync(s: string, d: string, o?: { recursive?: boolean }): void;
  copyFileSync(s: string, d: string): void;
  utimes(p: string, a: number, m: number): void;
  restoreStatSync?(
    p: string,
    t: { mtimeMs: number; atimeMs: number; ctimeMs: number; birthtimeMs: number },
  ): void;
  statSync(p: string): {
    isFile: boolean;
    isDirectory: boolean;
    size?: number;
    nlink?: number;
    mtime?: number;
    atime?: number;
    metadata?: { ctime: number; birthtime: number };
  };
}
export const stamp = (ms: number | undefined): number | string =>
  ms === undefined ? 'none' : ms < 1.7e12 ? Math.round(ms) : 'now';
/** The tree: kinds, bytes, every entry's mtime and birthtime (stamped), directories included. */
export function treeOf(fs: Fs): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (dir: string): void => {
    for (const d of fs.readdirSync(dir)) {
      const p = dir === '/' ? `/${d.name}` : `${dir}/${d.name}`;
      const st = fs.statSync(p);
      const t = `${stamp(st.mtime)} ${stamp(st.metadata?.birthtime)}`;
      if (st.isDirectory) {
        out[p] = `dir ${t}`;
        walk(p);
      } else out[p] = `file ${dec.decode(fs.readFileBytesSync(p))} ${t}`;
    }
  };
  walk('/');
  return out;
}
/** rifty's FS without a template, holding the same files: the oracle. */
export function flat(): MemoryFsSync {
  const fs = new MemoryFsSync();
  for (const d of SUBDIRS) fs.mkdirSync(d, {});
  for (const [p, d] of FILES) fs.writeFileSync(p, d);
  for (const p of ['/', ...SUBDIRS, ...FILES.map(([q]) => q)]) fs.restoreStatSync(p, TIMES0);
  fs.mkdirSync('/workspace', {});
  return fs;
}
