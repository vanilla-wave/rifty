import { describe, expect, it } from 'vitest';
import corpus from '../fixtures/patch-corpus.json' with { type: 'json' };
import { canonicalPatchPath, planUnifiedPatch } from './patch.ts';

// Readable examples next to the generated differential (`patch-differential.test.ts`):
// model-style patches with the result main's engine (`generatedFrom`, the frozen copy in
// `fixtures/`) produced. Every row equals main — changes and rejection text — except the rows of
// the four gate classes and of the no-lost-edit classes (ADR-0582 §3), which state the result now
// and why main's was wrong.
type Result = { changes: unknown[] } | { error: string };

const P3: Record<string, { readonly why: string; readonly now: Result }> = {
  'rename onto an existing file': {
    why: 'main overwrote src/y.ts',
    now: { error: 'patch-file-exists' },
  },
  'copy with a hunk': {
    why: 'main deleted the copy source src/x.ts',
    now: { error: 'agent.apply_patch.copy' },
  },
  'two diffs of one file, second against the original': {
    why: 'main planned two writes of one file — the second fails after the first was written',
    now: { error: 'patch-path-repeated' },
  },
  'two spellings of one file in two diffs': {
    why: 'main planned two writes of one file (src/x.ts, ./src/x.ts) — a partial write',
    now: { error: 'patch-path-repeated' },
  },
  'one file spelled differently on --- and +++': {
    why: 'main renamed the file onto itself: wrote src/x.ts, then deleted ./src/x.ts — the same file',
    now: { changes: [{ path: 'src/x.ts', action: 'write', content: 'a\nb\nC\nd\ne\nf\ng\nh\n' }] },
  },
  // No edit lost (ADR-0582 §3): a line that may be an edit but belongs to no hunk rejects.
  'wrong counts in header, too small (body continues)': {
    why: 'main dropped `-c +C d` after the counted body: a no-op with ok',
    now: { error: 'patch-malformed' },
  },
  'blank line between hunks': {
    why: 'main dropped the hunk after the blank line',
    now: { changes: [{ path: 'src/x.ts', action: 'write', content: 'A\nb\nc\nd\ne\nf\nG\nh\n' }] },
  },
  'prose line between hunks': {
    why: 'main dropped the hunk after the prose line',
    now: { changes: [{ path: 'src/x.ts', action: 'write', content: 'A\nb\nc\nd\ne\nf\nG\nh\n' }] },
  },
  'invalid @@ line after a valid hunk': {
    why: 'main dropped the hunk under the invalid header',
    now: { error: 'patch-malformed' },
  },
  'hunk after a diff line with no file header': {
    why: 'main dropped the hunk after the diff line',
    now: { error: 'patch-malformed' },
  },
  'markdown bullet after the patch': {
    why: '`- done` reads as a deletion the counts did not take; main skipped it unread',
    now: { error: 'patch-malformed' },
  },
  'horizontal rule after the patch': {
    why: '`---` reads as a deletion of `--` the counts did not take; main skipped it unread',
    now: { error: 'patch-malformed' },
  },
  'indented note after the patch': {
    why: '`  note` reads as a context line the counts did not take; main skipped it unread',
    now: { error: 'patch-malformed' },
  },
  'edit-like line in a git header': {
    why: 'main skipped `+LOST` in the git header',
    now: { error: 'patch-malformed' },
  },
  'unknown git header': {
    why: 'main skipped a git header it does not know — it may change what the diff does',
    now: { error: 'patch-malformed' },
  },
  'deleted-file header over a modification': {
    why: 'main ignored `deleted file mode` and edited the file',
    now: { error: 'patch-malformed' },
  },
  'pure rename, no hunks': {
    why: 'main said "no file diffs" alone and lost the rename with ok beside another diff',
    now: { error: 'agent.apply_patch.rename' },
  },
  'empty new file, no hunks': {
    why: 'main said "no file diffs" alone and lost the file with ok beside another diff',
    now: { error: 'agent.apply_patch.empty-file' },
  },
  'mode change only': {
    why: 'main said "no file diffs" alone and lost the mode with ok beside another diff',
    now: { error: 'agent.apply_patch.mode' },
  },
};

/** Both reject; the text now names the repeated path (class 3). */
const MESSAGE: Record<string, string> = {
  'two diffs of one file, second against the first': 'src/x.ts appears twice in the patch',
};

// A file is found however the diff spells it, as on a real file system.
const read = (path: string) =>
  (corpus.files as Record<string, string>)[canonicalPatchPath(path)] ?? null;
function head(patch: string): { result: Result; text?: string } {
  try {
    return { result: { changes: planUnifiedPatch(patch, read) } };
  } catch (error) {
    const value = error as Error & { code?: string };
    // The tool text main showed: `apply_patch: ` + the engine message, name `Error`.
    const text = value.code?.startsWith('patch-')
      ? `Error: apply_patch: ${value.message}`
      : `${value.name}: ${value.message}`;
    const feature = /agent\.apply_patch\.[\w-]+/.exec(value.message)?.[0];
    return { result: { error: value.code ?? feature ?? value.message }, text };
  }
}
const canonical = (result: Result): Result =>
  'changes' in result
    ? {
        changes: (result.changes as { path: string }[]).map((change) => ({
          ...change,
          path: canonicalPatchPath(change.path),
        })),
      }
    : result;

describe('patch corpus against main', () => {
  const rows = corpus.rows as { name: string; patch: string; main: Result }[];

  it.each(rows.filter((row) => !(row.name in P3)))('$name: as on main', (row) => {
    const now = head(row.patch);
    if ('changes' in row.main) expect(now.result).toEqual(canonical(row.main));
    else {
      expect('error' in now.result).toBe(true);
      const changed = MESSAGE[row.name];
      if (changed) expect(now.text).toContain(changed);
      else expect(now.text).toBe(row.main.error);
    }
  });

  it.each(rows.filter((row) => row.name in P3))('$name: P3', (row) => {
    const entry = P3[row.name];
    expect(row.main).not.toEqual(entry?.now);
    expect(head(row.patch).result).toEqual(entry?.now);
  });

  it('lists only corpus rows', () => {
    const names = new Set(rows.map((row) => row.name));
    expect(
      [...Object.keys(P3), ...Object.keys(MESSAGE)].filter((name) => !names.has(name)),
    ).toEqual([]);
  });
});
