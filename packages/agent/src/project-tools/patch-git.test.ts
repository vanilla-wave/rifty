import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { memoryProject } from '../fixtures/memory-project.ts';
import { applyPatch } from './index.ts';

// Oracle, not gate (ADR-0582 §3): `git apply` (no flags) in a scratch repo, same tree, same
// patch. Rows: both apply with the same tree; both reject; git applies and rifty rejects (an edit
// could be lost or a file damaged); rifty applies and git rejects or reads it differently (main's
// placement and paths, kept: P2). Each row asserts both sides.
const tree: Record<string, string> = {
  'x.txt': 'a\nb\nc\nd\ne\nf\n',
  'y.txt': 'p\nq\n',
  'nonl.txt': 'k\nl',
  'crlf.txt': 'u\r\nv\r\n',
  'dup.txt': 'm\nz\nm\nz\n',
  'ü.txt': 'w\n',
  'dir/y.txt': 'd\n',
};

function git(patch: string): Record<string, string> | 'rejected' {
  const directory = mkdtempSync(join(tmpdir(), 'rifty-git-apply-'));
  try {
    execFileSync('git', ['init', '-q'], { cwd: directory });
    for (const [name, content] of Object.entries(tree)) {
      mkdirSync(dirname(join(directory, name)), { recursive: true });
      writeFileSync(join(directory, name), content);
    }
    writeFileSync(join(directory, '.patch'), patch);
    try {
      execFileSync('git', ['apply', '.patch'], { cwd: directory, stdio: 'pipe' });
    } catch {
      return 'rejected';
    }
    const files: Record<string, string> = {};
    for (const entry of readdirSync(directory, { recursive: true, withFileTypes: true })) {
      const path = join(entry.parentPath, entry.name).slice(directory.length + 1);
      if (entry.isFile() && !path.split('/').some((part) => part.startsWith('.')))
        files[path] = readFileSync(join(directory, path), 'utf8');
    }
    return Object.fromEntries(Object.entries(files).sort(([a], [b]) => a.localeCompare(b)));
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
    const pending = ['/work'];
    for (let next = pending.pop(); next !== undefined; next = pending.pop())
      for (const entry of await vfs.readdir(next)) {
        const path = `${next}/${entry.name}`;
        if (entry.isDirectory) pending.push(path);
        else result[path.slice('/work/'.length)] = await vfs.readFileText(path);
      }
    return Object.fromEntries(Object.entries(result).sort(([a], [b]) => a.localeCompare(b)));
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

const edit = (name: string, body: string) => `--- a/${name}\n+++ b/${name}\n${body}`;
const renamed = (from: string, to: string, body: string) =>
  `diff --git a/${from} b/${to}\nsimilarity index 80%\nrename from ${from}\nrename to ${to}\n` +
  `--- a/${from}\n+++ b/${to}\n${body}`;

// Both apply, same tree.
const equal: readonly (readonly [string, string])[] = [
  ['an edit', edit('x.txt', '@@ -1,3 +1,3 @@\n a\n-b\n+B\n c\n')],
  ['two hunks', edit('x.txt', '@@ -1,2 +1,2 @@\n-a\n+A\n b\n@@ -4,3 +4,3 @@\n d\n-e\n+E\n f\n')],
  ['stale line numbers', edit('x.txt', '@@ -9,3 +9,3 @@\n c\n-d\n+D\n e\n')],
  ['a unique match away from its header', edit('x.txt', '@@ -4,3 +4,3 @@\n b\n-c\n+C\n d\n')],
  ['an end-anchored hunk at the end', edit('x.txt', '@@ -5,2 +5,2 @@\n e\n-f\n+F\n')],
  ['an insertion at end of file', edit('x.txt', '@@ -6,0 +7 @@\n+g\n')],
  ['a creation', '--- /dev/null\n+++ b/n.txt\n@@ -0,0 +1,2 @@\n+n\n+o\n'],
  ['a deletion', '--- a/y.txt\n+++ /dev/null\n@@ -1,2 +0,0 @@\n-p\n-q\n'],
  ['a rename with a hunk', renamed('x.txt', 'n.txt', '@@ -1,2 +1,2 @@\n-a\n+A\n b\n')],
  [
    'a new side without newline',
    edit('y.txt', '@@ -1,2 +1,2 @@\n p\n-q\n+Q\n\\ No newline at end of file\n'),
  ],
  [
    'an old side without newline',
    edit('nonl.txt', '@@ -1,2 +1,2 @@\n k\n-l\n\\ No newline at end of file\n+L\n'),
  ],
  [
    'both sides without newline',
    edit('nonl.txt', '@@ -1,2 +1,2 @@\n-k\n+K\n l\n\\ No newline at end of file\n'),
  ],
  ['CRLF lines', edit('crlf.txt', '@@ -1,2 +1,2 @@\n-u\r\n+U\r\n v\r\n')],
  ['a quoted path', '--- "a/\\303\\274.txt"\n+++ "b/\\303\\274.txt"\n@@ -1 +1 @@\n-w\n+W\n'],
  ['a repeated preimage at its header line', edit('dup.txt', '@@ -1,3 +1,3 @@\n m\n-z\n+Z\n m\n')],
  [
    'git headers on a creation and a deletion',
    'diff --git a/n.txt b/n.txt\nnew file mode 100644\nindex 0000000..1111111\n' +
      '--- /dev/null\n+++ b/n.txt\n@@ -0,0 +1 @@\n+n\n' +
      'diff --git a/y.txt b/y.txt\ndeleted file mode 100644\nindex 2222222..0000000\n' +
      '--- a/y.txt\n+++ /dev/null\n@@ -1,2 +0,0 @@\n-p\n-q\n',
  ],
  [
    '`diff -u` lines and a preamble',
    `Subject: change\n\ndiff -u a/x.txt b/x.txt\n${edit('x.txt', '@@ -1,2 +1,2 @@\n-a\n+A\n b\n')}diff -u a/y.txt b/y.txt\n${edit('y.txt', '@@ -1,2 +1,2 @@\n-p\n+P\n q\n')}`,
  ],
  [
    'text between file diffs',
    `${edit('x.txt', '@@ -1,2 +1,2 @@\n-a\n+A\n b\n')}note\n${edit('y.txt', '@@ -1,2 +1,2 @@\n-p\n+P\n q\n')}`,
  ],
  [
    'Index: lines between file diffs',
    `Index: x.txt\n===\n${edit('x.txt', '@@ -1,2 +1,2 @@\n-a\n+A\n b\n')}Index: y.txt\n===\n${edit('y.txt', '@@ -1,2 +1,2 @@\n-p\n+P\n q\n')}`,
  ],
  ['a single-component path without a/', '--- y.txt\n+++ y.txt\n@@ -1,2 +1,2 @@\n-p\n+P\n q\n'],
];

// git rejects; so does rifty.
const bothReject: readonly (readonly [string, string])[] = [
  ['a truncated hunk', edit('x.txt', '@@ -1,3 +1,3 @@\n-a\n+A\n b\n')],
  ['counts smaller than the body', edit('x.txt', '@@ -1,1 +1,1 @@\n-a\n+A\n b\n')],
  ['a rename onto an existing file', renamed('x.txt', 'y.txt', '@@ -1,2 +1,2 @@\n-a\n+A\n b\n')],
  ['an empty creation hunk', '--- /dev/null\n+++ b/n.txt\n@@ -0,0 +0,0 @@\n'],
  ['an empty hunk', edit('x.txt', '@@ -1,0 +1,0 @@\n')],
  ['creating an existing file', '--- /dev/null\n+++ b/y.txt\n@@ -0,0 +1 @@\n+y\n'],
  ['a deletion leaving content', '--- a/y.txt\n+++ /dev/null\n@@ -1 +0,0 @@\n-p\n'],
  ['a missing file', edit('gone.txt', '@@ -1 +1 @@\n-a\n+A\n')],
  [
    'a rename chain',
    renamed('x.txt', 'n.txt', '@@ -1,2 +1,2 @@\n-a\n+A\n b\n') +
      renamed('n.txt', 'z.txt', '@@ -1,2 +1,2 @@\n-A\n+AA\n b\n'),
  ],
  [
    'a diff of a deleted file',
    `--- a/y.txt\n+++ /dev/null\n@@ -1,2 +0,0 @@\n-p\n-q\n${edit('y.txt', '@@ -1 +1 @@\n-p\n+P\n')}`,
  ],
];

// git applies; rifty rejects: an edit could be lost or a file damaged, or a feature is not built.
const gitOnly: readonly (readonly [string, string])[] = [
  [
    'an invalid @@ line after a valid hunk',
    edit('x.txt', '@@ -1,2 +1,2 @@\n-a\n+A\n b\n@@ invalid @@\n-e\n+E\n'),
  ],
  [
    'two diffs of one file',
    edit('x.txt', '@@ -1,2 +1,2 @@\n-a\n+A\n b\n') +
      edit('x.txt', '@@ -1,2 +1,2 @@\n-A\n+AA\n b\n'),
  ],
  [
    'a swap by renames',
    renamed('x.txt', 'y.txt', '@@ -1,2 +1,2 @@\n-a\n+A\n b\n') +
      renamed('y.txt', 'x.txt', '@@ -1,2 +1,2 @@\n-p\n+P\n q\n'),
  ],
  [
    'a creation then a deletion of one path',
    '--- /dev/null\n+++ b/n.txt\n@@ -0,0 +1 @@\n+n\n--- a/n.txt\n+++ /dev/null\n@@ -1 +0,0 @@\n-n\n',
  ],
  [
    'a copy',
    'diff --git a/x.txt b/n.txt\nsimilarity index 80%\ncopy from x.txt\ncopy to n.txt\n' +
      '--- a/x.txt\n+++ b/n.txt\n@@ -1,2 +1,2 @@\n-a\n+A\n b\n',
  ],
  [
    'a pure rename',
    'diff --git a/y.txt b/n.txt\nsimilarity index 100%\nrename from y.txt\nrename to n.txt\n',
  ],
  [
    'an empty new file',
    'diff --git a/n.txt b/n.txt\nnew file mode 100644\nindex 0000000..e69de29\n',
  ],
  ['a mode change', 'diff --git a/y.txt b/y.txt\nold mode 100644\nnew mode 100755\n'],
  [
    'hunks out of order',
    edit('x.txt', '@@ -4,3 +4,3 @@\n d\n-e\n+E\n f\n@@ -1,2 +1,2 @@\n-a\n+A\n b\n'),
  ],
  [
    'an end-anchored hunk whose text repeats, wrong header',
    edit('dup.txt', '@@ -2,2 +2,2 @@\n m\n-z\n+Z\n'),
  ],
  ['an ambiguous match with a wrong header', edit('dup.txt', '@@ -9,2 +9,2 @@\n-m\n+M\n z\n')],
];

// rifty applies (as main did); git rejects or reads it differently.
const riftyOnly: readonly (readonly [string, string])[] = [
  ['a context-free change mid-file', edit('x.txt', '@@ -2 +2 @@\n-b\n+B\n')],
  ['no trailing context away from the end', edit('x.txt', '@@ -1,2 +1,2 @@\n a\n-b\n+B\n')],
  ['a hunk at line 1 matching elsewhere', edit('x.txt', '@@ -1,2 +1,2 @@\n b\n-c\n+C\n')],
  ['a context-free insertion mid-file', edit('x.txt', '@@ -2,0 +3 @@\n+g\n')],
  ['an insertion at line 1 of a non-empty file', edit('x.txt', '@@ -1,0 +2 @@\n+g\n')],
  [
    'an old side without newline on a file with one',
    edit('y.txt', '@@ -1,2 +1,2 @@\n p\n-q\n\\ No newline at end of file\n+Q\n'),
  ],
  [
    'the last line of a file without newline, unmarked',
    edit('nonl.txt', '@@ -1,2 +1,2 @@\n k\n-l\n+L\n'),
  ],
  [
    'a blank line between hunks',
    edit('x.txt', '@@ -1,2 +1,2 @@\n-a\n+A\n b\n\n@@ -4,3 +4,3 @@\n d\n-e\n+E\n f\n'),
  ],
  ['plain paths that differ (rename)', '--- a/x.txt\n+++ b/n.txt\n@@ -1,2 +1,2 @@\n-a\n+A\n b\n'],
  ['a path without a/ and with a directory', '--- dir/y.txt\n+++ dir/y.txt\n@@ -1 +1 @@\n-d\n+D\n'],
];

describe('applyPatch against git apply', () => {
  it.each(equal)('equal: %s', async (_name, patch) => {
    const expected = git(patch);
    expect(expected).not.toBe('rejected');
    expect(await rifty(patch)).toEqual(expected);
  });

  it.each(bothReject)('both reject: %s', async (_name, patch) => {
    expect(git(patch)).toBe('rejected');
    expect(await rifty(patch)).toBe('rejected');
  });

  it.each(gitOnly)('git applies, rifty rejects: %s', async (_name, patch) => {
    expect(git(patch)).not.toBe('rejected');
    expect(await rifty(patch)).toBe('rejected');
  });

  it.each(riftyOnly)('rifty applies, git differs: %s', async (_name, patch) => {
    const applied = await rifty(patch);
    expect(applied).not.toBe('rejected');
    expect(git(patch)).not.toEqual(applied);
  });
});
