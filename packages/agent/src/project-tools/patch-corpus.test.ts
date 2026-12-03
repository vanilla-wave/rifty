import { describe, expect, it } from 'vitest';
import corpus from '../fixtures/patch-corpus.json' with { type: 'json' };
import { canonicalPatchPath, planUnifiedPatch } from './patch.ts';

// Readable examples next to the generated differential (`patch-differential.test.ts`):
// model-style patches with the result main's engine (`generatedFrom`, the frozen copy in
// `fixtures/`) produced. Every row equals main except the P3 rows, which state the result now and
// why main's was wrong, and the rows whose rejection text changed (ADR-0582 §3, Consequences).
type Result = { changes: unknown[] } | { error: string };

const P3: Record<string, { readonly why: string; readonly now: Result }> = {
  'wrong counts in header, too small (body continues)': {
    why: 'main applied the counted no-op hunk and dropped `-c +C d`',
    now: { error: 'patch-malformed' },
  },
  'blank line between hunks': {
    why: 'main dropped the second hunk',
    now: { changes: [{ path: 'src/x.ts', action: 'write', content: 'A\nb\nc\nd\ne\nf\nG\nh\n' }] },
  },
  'prose line between hunks': {
    why: 'main dropped the second hunk',
    now: { changes: [{ path: 'src/x.ts', action: 'write', content: 'A\nb\nc\nd\ne\nf\nG\nh\n' }] },
  },
  'invalid @@ line after a valid hunk': {
    why: 'main dropped the hunk after the invalid header',
    now: { error: 'patch-malformed' },
  },
  'rename onto an existing file': {
    why: 'main overwrote src/y.ts',
    now: { error: 'patch-file-exists' },
  },
  'copy with a hunk': {
    why: 'main deleted the copy source src/x.ts',
    now: { error: 'agent.apply_patch.copy' },
  },
  'empty hunk creation': {
    why: 'main wrote "\\n" for a hunk with no lines',
    now: { error: 'patch-malformed' },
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
  'markdown bullet after the patch': {
    why: 'a line starting with -, +, space or \\ after a hunk cannot be told from a body line its counts did not take',
    now: { error: 'patch-malformed' },
  },
  'horizontal rule after the patch': {
    why: 'as the bullet: `---` reads as a deletion line',
    now: { error: 'patch-malformed' },
  },
  'indented note after the patch': {
    why: 'as the bullet: an indented line reads as a context line',
    now: { error: 'patch-malformed' },
  },
  'new executable file with a hunk': {
    why: 'main created the file without its executable bit',
    now: { error: 'agent.apply_patch.mode' },
  },
  'hunk before the previous one, text repeats': {
    why: 'main searched after the previous hunk and edited the later copy',
    now: { error: 'patch-hunk-order' },
  },
  'top-of-file insertion after a later hunk': {
    why: 'main clamped the top-of-file insertion into the function body',
    now: { error: 'patch-hunk-order' },
  },
  'hunk after a diff line with no file header': {
    why: 'main dropped the hunk after the `diff` line',
    now: { error: 'patch-malformed' },
  },
  'edit-like line in a git header': {
    why: 'main skipped `+LOST` between `diff --git` and `---`',
    now: { error: 'patch-malformed' },
  },
  'unknown git header': {
    why: 'main skipped a header it does not know; the change it describes would be lost',
    now: { error: 'patch-malformed' },
  },
  'deleted-file header over a modification': {
    why: 'main ignored `deleted file mode` and modified the file',
    now: { error: 'patch-malformed' },
  },
  'no-newline marker inside a hunk': {
    why: 'main stripped the final newline of the whole file for a marker inside the hunk',
    now: { error: 'patch-malformed' },
  },
};

/** Both reject; the text now names the cause. */
const MESSAGE: Record<string, string> = {
  'pure rename, no hunks': 'Not implemented: agent.apply_patch.rename-without-hunks',
  'empty new file, no hunks': 'Not implemented: agent.apply_patch.empty-file',
  'mode change only': 'Not implemented: agent.apply_patch.mode',
  'two diffs of one file, second against the first': 'src/x.ts appears twice in the patch',
  'hunks out of order': 'lies before the previous hunk in src/x.ts',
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
