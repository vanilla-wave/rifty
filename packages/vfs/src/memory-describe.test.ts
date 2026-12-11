/**
 * `MemoryFsSync.describe`: the tree as the snapshot codec walks it, without resolving a path per
 * entry. Oracle: the same walk by path (`readdirSync` / `statSync` / `readFileBytesSync`).
 */
import { describe, expect, it } from 'vitest';
import { MemoryBackend } from './memory-backend.ts';
import { type MemoryNode, createMemoryFs } from './sync-mirror.ts';

type Fs = ReturnType<typeof createMemoryFs>['fsSync'];
type Method = (...a: unknown[]) => unknown;

function byPath(fs: Fs): [MemoryNode, number][] {
  const out: [MemoryNode, number][] = [];
  const stack: [string, number][] = [['/', 0]];
  for (let next = stack.pop(); next !== undefined; next = stack.pop()) {
    const [path, depth] = next;
    const s = fs.lstatSync(path);
    const times = {
      mtimeMs: s.mtime as number,
      atimeMs: s.atime as number,
      ctimeMs: s.metadata?.ctime as number,
      birthtimeMs: s.metadata?.birthtime as number,
    };
    const mode = s.mode as number;
    if (s.isSymbolicLink) {
      out.push([{ kind: 'link', path, times, target: fs.readlinkSync(path) }, depth]);
      continue;
    }
    if (!s.isDirectory) {
      out.push([{ kind: 'file', path, times, mode, bytes: fs.readFileBytesSync(path) }, depth]);
      continue;
    }
    const names = fs.readdirSync(path).map((d) => d.name);
    out.push([{ kind: 'dir', path, times, mode, names }, depth]);
    for (let i = names.length - 1; i >= 0; i--)
      stack.push([path === '/' ? `/${names[i]}` : `${path}/${names[i]}`, depth + 1]);
  }
  return out;
}

function described(fs: Fs): [MemoryNode, number][] {
  const out: [MemoryNode, number][] = [];
  fs.describe((node, depth) => out.push([node, depth]));
  return out;
}

describe('MemoryFsSync.describe', () => {
  it('gives what the walk by path gives: pre-order, code-unit order, times, the bytes held', () => {
    const { fsSync: fs } = createMemoryFs();
    for (const p of ['/a/B/c', '/a/b', '/a/é', '/a/Z', '/a/_', '/a/😀', '/e'])
      fs.mkdirSync(p, { recursive: true });
    for (const p of ['/a/B/c/f', '/a/b/x', '/a/10', '/a/9', '/top'])
      fs.writeFileSync(p, new TextEncoder().encode(p));
    fs.restoreStatSync('/a/b/x', { mtimeMs: 1, atimeMs: -2, ctimeMs: 3.5, birthtimeMs: 4 });
    fs.symlinkSync('../top', '/a/link');
    fs.chmodSync('/top', 0o751);
    fs.mkdirSync('/private', { mode: 0o700 });
    const got = described(fs);
    expect(got.find(([n]) => n.path === '/a/link')?.[0]).toMatchObject({ target: '../top' });
    expect(got.find(([n]) => n.path === '/top')?.[0]).toMatchObject({ mode: 0o751 });
    expect(got).toEqual(byPath(fs));
    const file = got.find(([n]) => n.path === '/a/b/x')?.[0];
    expect(file?.kind === 'file' && file.bytes).toBe(fs.readFileBytesSync('/a/b/x'));
  });

  it('an empty FS is its root', () => {
    const { fsSync: fs } = createMemoryFs();
    expect(described(fs)).toEqual(byPath(fs));
    expect(described(fs)).toHaveLength(1);
  });

  it('reaches each node from its parent: no path-addressed backend call', () => {
    const { fsSync: fs } = createMemoryFs();
    fs.mkdirSync('/a/b/c', { recursive: true });
    fs.writeFileSync('/a/b/c/f', new Uint8Array([1]));
    fs.writeFileSync('/a/g', new Uint8Array([2]));
    // Every MemoryBackend method takes a path; passed through, only counted.
    const proto = MemoryBackend.prototype as unknown as Record<string, Method>;
    const names = Object.getOwnPropertyNames(proto).filter(
      (k) => k !== 'constructor' && typeof proto[k] === 'function',
    );
    const calls: Record<string, number> = {};
    const originals = names.map((k) => [k, proto[k]] as const);
    for (const [k, original] of originals)
      proto[k] = function (this: unknown, ...a: unknown[]) {
        calls[k] = (calls[k] ?? 0) + 1;
        return (original as Method).apply(this, a);
      };
    try {
      expect(described(fs)).toHaveLength(6);
    } finally {
      for (const [k, original] of originals) proto[k] = original as Method;
    }
    expect(names).toContain('resolve');
    expect(calls).toEqual({});
  });

  it('a chain of 20 000 levels: every level, its depth, no recursion', () => {
    const { fsSync: fs } = createMemoryFs();
    fs.mkdirSync(`/${'d/'.repeat(20_000)}`.slice(0, -1), { recursive: true });
    const got = described(fs);
    expect(got).toHaveLength(20_001);
    expect(got.every(([n, depth]) => n.path.length === (depth === 0 ? 1 : 2 * depth))).toBe(true);
  });
});
