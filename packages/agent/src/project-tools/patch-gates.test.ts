import { NotImplementedError } from '@riftydev/io';
import { describe, expect, it } from 'vitest';
import { ProjectToolError } from './files.ts';
import { planUnifiedPatch } from './patch.ts';

// The four gates on main's engine (ADR-0582 §3); everything else is main's (`patch-differential`).
const files: Record<string, string> = { 'x.txt': 'a\nb\n', 'y.txt': 'p\n' };
const read = (path: string) => files[path.replace(/^\.\//, '')] ?? null;
const body = '@@ -1,2 +1,2 @@\n-a\n+A\n b\n';

function rejection(patch: string): unknown {
  try {
    planUnifiedPatch(patch, read);
  } catch (error) {
    return error;
  }
  return undefined;
}

describe('patch gates', () => {
  it('copy throws instead of deleting the source', () => {
    const error = rejection(
      `diff --git a/x.txt b/n.txt\ncopy from x.txt\ncopy to n.txt\n--- a/x.txt\n+++ b/n.txt\n${body}`,
    );
    expect(error).toBeInstanceOf(NotImplementedError);
    expect((error as Error).message).toContain('agent.apply_patch.copy');
  });

  it('a rename onto an existing file rejects instead of overwriting it', () => {
    expect(rejection(`--- a/x.txt\n+++ b/y.txt\n${body}`)).toMatchObject({
      code: 'patch-file-exists',
      message: 'cannot create y.txt — it already exists',
    });
    expect(planUnifiedPatch(`--- a/x.txt\n+++ b/n.txt\n${body}`, read)).toEqual([
      { path: 'n.txt', action: 'write', content: 'A\nb\n' },
      { path: 'x.txt', action: 'delete' },
    ]);
  });

  it('a file in two diffs, however spelled, rejects before planning any write', () => {
    expect(
      rejection(`--- a/x.txt\n+++ b/x.txt\n${body}--- a/./x.txt\n+++ b/./x.txt\n${body}`),
    ).toMatchObject({
      code: 'patch-path-repeated',
      path: 'x.txt',
      message: 'x.txt appears twice in the patch',
    });
  });

  it('one file spelled two ways on ---/+++ is one edit, not a rename onto itself', () => {
    expect(planUnifiedPatch(`--- ./x.txt\n+++ b/x.txt\n${body}`, read)).toEqual([
      { path: 'x.txt', action: 'write', content: 'A\nb\n' },
    ]);
  });

  it("a quoted path that is not UTF-8 keeps the decoder error as its cause (main's text)", () => {
    const error = rejection('--- "a/\\377"\n+++ "b/\\377"\n@@ -1 +1 @@\n-a\n+A\n');
    expect(error).toBeInstanceOf(ProjectToolError);
    expect(error).toMatchObject({ code: 'patch-malformed' });
    expect((error as Error).cause).toBeInstanceOf(TypeError);
  });
});
