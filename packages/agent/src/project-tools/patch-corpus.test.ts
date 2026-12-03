import { describe, expect, it } from 'vitest';
import corpus from '../fixtures/patch-corpus.json' with { type: 'json' };
import { canonicalPatchPath, planUnifiedPatch } from './patch.ts';

// Readable examples next to the generated differential (`patch-differential.test.ts`):
// model-style patches with the result main's engine (`generatedFrom`, the frozen copy in
// `fixtures/`) produced. Every row equals main — changes and rejection text — except the rows of
// the four classes (ADR-0582 §3), which state the result now and why main's was wrong.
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
