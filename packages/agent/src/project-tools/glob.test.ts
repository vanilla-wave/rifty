import { posix } from 'node:path';
import { describe, expect, it } from 'vitest';
import { memoryProject } from '../fixtures/memory-project.ts';
import { glob } from './index.ts';

// Oracle: Node's `path.posix.matchesGlob`. Rows carry no dot-leading name and no case difference:
// Node excludes dot names (rifty keeps them, below) and folds case on macOS only.
const differential: readonly (readonly [pattern: string, path: string])[] = [
  ['src/**/*.{ts,tsx}', 'src/a/b.tsx'],
  ['src/**/*.{ts,tsx}', 'src/b.ts'],
  ['src/**/*.{ts,tsx}', 'src/b.js'],
  ['{a,b/{c,d}}.ts', 'b/d.ts'],
  ['{a,b/{c,d}}.ts', 'b/e.ts'],
  ['x{,y}.ts', 'x.ts'],
  ['x{,y}.ts', 'xy.ts'],
  ['x.{ts}', 'x.ts'],
  ['x.{ts}', 'x.{ts}'],
  ['{a', '{a'],
  ['a}', 'a}'],
  ['{a,b', '{a,b'],
  ['a{b}c{d,e}', 'a{b}cd'],
  ['${a,b}', '${a,b}'],
  ['${a,b}', '$a'],
  ['a.{1..3}', 'a.2'],
  ['a.{1..3}', 'a.4'],
  ['a.{a..c}', 'a.b'],
  ['src/[ab].ts', 'src/a.ts'],
  ['src/[ab].ts', 'src/c.ts'],
  ['src/[a-c].ts', 'src/b.ts'],
  ['src/[a-c].ts', 'src/d.ts'],
  ['src/[!a].ts', 'src/b.ts'],
  ['src/[!a].ts', 'src/a.ts'],
  ['src/[^a].ts', 'src/b.ts'],
  ['[]a].ts', 'a.ts'],
  ['[]a].ts', '].ts'],
  ['[a', '[a'],
  ['a]', 'a]'],
  ['app/[slug]/page.tsx', 'app/[slug]/page.tsx'],
  ['app/[[]slug[]]/page.tsx', 'app/[slug]/page.tsx'],
  ['[{]a,b}.ts', '{a,b}.ts'],
  ['[{]a[,]b[}].ts', '{a,b}.ts'],
  ['?a,b?.ts', '{a,b}.ts'],
  ['a[{].ts', 'a{.ts'],
  ['{x}.ts', '{x}.ts'],
  ['a[/]b', 'a/b'],
  ['[[:alpha:]].ts', 'b.ts'],
  ['[[:digit:]].ts', 'b.ts'],
  ['@(a|b).ts', 'a.ts'],
  ['!(a).ts', 'b.ts'],
  ['!(a).ts', 'a.ts'],
  ['+(a).ts', 'aa.ts'],
  ['*.ts', 'a.ts'],
  ['*.ts', 'x/a.ts'],
  ['a?c', 'abc'],
  ['a?c', 'a/c'],
  ['a**b', 'axb'],
  ['a**b', 'a/x/b'],
  ['**', 'a/b/c'],
  ['**/x', 'x'],
  ['**/x', 'a/b/x'],
  ['a/**', 'a'],
  ['a/**', 'a/b/c'],
  ['a/**/b', 'a/b'],
  ['a/**/b', 'a/x/y/b'],
  ['a//b', 'a/b'],
  ['./a', 'a'],
  ['a/./b', 'a/b'],
  ['a/../b', 'b'],
  ['a\\b', 'a/b'],
  ['\\*.ts', '*.ts'],
  ['#a', '#a'],
  ['!a', 'b'],
  ['!a', '!a'],
  ['a b', 'a b'],
  ['(a|b)', '(a|b)'],
  ['a+b', 'a+b'],
];

// Dot names: rifty matches them with `*`, `?`, `**` (pre-#521 behavior, kept).
const dot: readonly (readonly [pattern: string, path: string, match: boolean])[] = [
  ['*', '.env', true],
  ['?env', '.env', true],
  ['**/*.ts', '.hidden/x.ts', true],
  ['**/*.ts', 'a/.x.ts', true],
  ['**', 'a/.cache/x', true],
  ['src/**/*.ts', 'src/.d/x.ts', true],
  ['*.[jt]s', '.a.ts', true],
  ['.*', '.env', true],
];

async function rifty(pattern: string, path: string): Promise<boolean> {
  const { project } = await memoryProject({ [`/work/${path}`]: '' });
  return (await glob(project, pattern)).paths.includes(path);
}

describe('glob dialect', () => {
  it.each(differential)('%s ~ %s matches as path.posix.matchesGlob', async (pattern, path) => {
    expect(await rifty(pattern, path)).toBe(posix.matchesGlob(path, pattern));
  });

  it.each(dot)('%s ~ %s → %s', async (pattern, path, match) => {
    expect(await rifty(pattern, path)).toBe(match);
  });

  it('is case-sensitive', async () => {
    expect(await rifty('*.ts', 'a.TS')).toBe(false);
    expect(await rifty('src/[A].ts', 'src/a.ts')).toBe(false);
  });
});
