import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { memoryProject } from '../fixtures/memory-project.ts';
import { applyPatch } from './index.ts';

// Oracle: `git apply` (no flags) in a scratch repo. Same tree, same patch: both apply to the same
// files, or both reject with nothing written.
const tree = { 'x.txt': 'a\nb\nc\n', 'y.txt': 'old\n' };
const rename = (to: string) =>
  `diff --git a/x.txt b/${to}\nsimilarity index 90%\nrename from x.txt\nrename to ${to}\n` +
  `--- a/x.txt\n+++ b/${to}\n@@ -1,3 +1,3 @@\n-a\n+A\n b\n c\n`;

const cases: readonly (readonly [name: string, patch: string])[] = [
  [
    'two diffs of one file apply in order',
    '--- a/x.txt\n+++ b/x.txt\n@@ -1,2 +1,2 @@\n-a\n+A\n b\n' +
      '--- a/x.txt\n+++ b/x.txt\n@@ -1,2 +1,2 @@\n-A\n+AA\n b\n',
  ],
  [
    'a later diff of one file against its original text',
    '--- a/x.txt\n+++ b/x.txt\n@@ -1,2 +1,2 @@\n-a\n+A\n b\n' +
      '--- a/x.txt\n+++ b/x.txt\n@@ -1,2 +1,2 @@\n-a\n+Z\n b\n',
  ],
  [
    'a diff of a file the patch deleted',
    '--- a/x.txt\n+++ /dev/null\n@@ -1,3 +0,0 @@\n-a\n-b\n-c\n' +
      '--- a/x.txt\n+++ b/x.txt\n@@ -1,2 +1,2 @@\n-a\n+A\n b\n',
  ],
  ['a rename onto an existing file', rename('y.txt')],
  ['a rename to a new file', rename('n.txt')],
  ['a creation with an empty hunk', '--- /dev/null\n+++ b/n.txt\n@@ -0,0 +0,0 @@\n'],
  ['a modification with an empty hunk', '--- a/x.txt\n+++ b/x.txt\n@@ -1,0 +1,0 @@\n'],
];

function git(patch: string): Record<string, string> | 'rejected' {
  const directory = mkdtempSync(join(tmpdir(), 'rifty-git-apply-'));
  try {
    execFileSync('git', ['init', '-q'], { cwd: directory });
    for (const [name, content] of Object.entries(tree))
      writeFileSync(join(directory, name), content);
    writeFileSync(join(directory, '.patch'), patch);
    try {
      execFileSync('git', ['apply', '.patch'], { cwd: directory, stdio: 'pipe' });
    } catch {
      return 'rejected';
    }
    const files: Record<string, string> = {};
    for (const name of readdirSync(directory)
      .filter((name) => !name.startsWith('.'))
      .sort())
      files[name] = readFileSync(join(directory, name), 'utf8');
    return files;
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

async function rifty(patch: string): Promise<Record<string, string> | 'rejected'> {
  const { project, vfs } = await memoryProject(
    Object.fromEntries(Object.entries(tree).map(([name, content]) => [`/work/${name}`, content])),
  );
  const files = async () => {
    const result: Record<string, string> = {};
    for (const entry of [...(await vfs.readdir('/work'))].sort((a, b) =>
      a.name.localeCompare(b.name),
    ))
      result[entry.name] = await vfs.readFileText(`/work/${entry.name}`);
    return result;
  };
  const original = await files();
  try {
    const outcome = await applyPatch(project, patch);
    if (!outcome.ok) throw new Error(`host failure in a fault-free host: ${String(outcome.error)}`);
  } catch {
    expect(await files()).toEqual(original);
    return 'rejected';
  }
  return files();
}

describe('applyPatch against git apply', () => {
  it.each(cases)('%s', async (_name, patch) => {
    expect(await rifty(patch)).toEqual(git(patch));
  });

  // Declared divergence: git applies the first hunk and drops the rest as trailing garbage.
  it('rejects an invalid hunk header after a valid hunk; git applies the valid one', async () => {
    const patch = '--- a/x.txt\n+++ b/x.txt\n@@ -1,2 +1,2 @@\n-a\n+A\n b\n@@ invalid @@\n-c\n+C\n';
    expect(git(patch)).toEqual({ 'x.txt': 'A\nb\nc\n', 'y.txt': 'old\n' });
    expect(await rifty(patch)).toBe('rejected');
  });
});
