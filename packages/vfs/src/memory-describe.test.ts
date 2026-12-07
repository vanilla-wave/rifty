/**
 * `MemoryFsSync.describe`: the tree as the snapshot codec walks it, without resolving a path per
 * entry. Oracle: the same walk by path (`readdirSync` / `statSync` / `readFileBytesSync`).
 */
import { describe, expect, it } from 'vitest';
import { type MemoryNode, createMemoryFs } from './sync-mirror.ts';

type Fs = ReturnType<typeof createMemoryFs>['fsSync'];

function byPath(fs: Fs): [MemoryNode, number][] {
  const out: [MemoryNode, number][] = [];
  const stack: [string, number][] = [['/', 0]];
  for (let next = stack.pop(); next !== undefined; next = stack.pop()) {
    const [path, depth] = next;
    const s = fs.statSync(path);
    const times = {
      mtimeMs: s.mtime as number,
      atimeMs: s.atime as number,
      ctimeMs: s.metadata?.ctime as number,
      birthtimeMs: s.metadata?.birthtime as number,
    };
    if (!s.isDirectory) {
      out.push([{ kind: 'file', path, times, bytes: fs.readFileBytesSync(path) }, depth]);
      continue;
    }
    const names = fs.readdirSync(path).map((d) => d.name);
    out.push([{ kind: 'dir', path, times, names }, depth]);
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
    const got = described(fs);
    expect(got).toEqual(byPath(fs));
    const file = got.find(([n]) => n.path === '/a/b/x')?.[0];
    expect(file?.kind === 'file' && file.bytes).toBe(fs.readFileBytesSync('/a/b/x'));
  });

  it('an empty FS is its root', () => {
    const { fsSync: fs } = createMemoryFs();
    expect(described(fs)).toEqual(byPath(fs));
    expect(described(fs)).toHaveLength(1);
  });

  it('a chain of 20 000 levels: every level, its depth, no recursion', () => {
    const { fsSync: fs } = createMemoryFs();
    fs.mkdirSync(`/${'d/'.repeat(20_000)}`.slice(0, -1), { recursive: true });
    const got = described(fs);
    expect(got).toHaveLength(20_001);
    expect(got.every(([n, depth]) => n.path.length === (depth === 0 ? 1 : 2 * depth))).toBe(true);
  });
});
