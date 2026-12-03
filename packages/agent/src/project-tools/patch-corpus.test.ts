import { describe, expect, it } from 'vitest';
import corpus from '../fixtures/patch-corpus.json' with { type: 'json' };
import { planUnifiedPatch } from './patch.ts';

// Model-style patches with the result main's engine produced (`generatedFrom`, generated once,
// committed as data). P2: every row equals main, unless it is in P3 — a row where main lost or
// misplaced an edit, wrote partially, overwrote a file or deleted a copy source (ADR-0582 §3).
const P3: Record<string, string> = {
  'wrong counts in header, too small (body continues)':
    'main kept the header-counted no-op hunk and dropped `-c +C d` silently',
  'blank line between hunks': 'main dropped the second hunk; now both apply',
  'prose line between hunks': 'main dropped the second hunk; now both apply',
  'invalid @@ line after a valid hunk': 'main dropped the hunk after the invalid header',
  'rename onto an existing file': 'main overwrote src/y.ts',
  'pure rename, no hunks': 'main: "no file diffs" — now names the unimplemented feature',
  'copy with a hunk': 'main deleted the copy source src/x.ts',
  'empty new file, no hunks': 'main: "no file diffs" — now names the unimplemented feature',
  'mode change only': 'main: "no file diffs" — now names the unimplemented feature',
  'empty hunk creation': 'main wrote "\\n" for a hunk with no lines',
  'two diffs of one file, second against the original':
    'main planned two writes of one file: the second fails as changed since validation after the first was written (partial write)',
  'two diffs of one file, second against the first':
    'main: hunk mismatch against the original — now the repeated path is named',
  'truncated hunk at end of patch':
    "main read the patch's final newline as a context line and reported a mismatch — now the short body is named",
};

type Result = { changes: unknown } | { error: string };
const read = (path: string) => (corpus.files as Record<string, string>)[path] ?? null;
function head(patch: string): Result {
  try {
    return { changes: planUnifiedPatch(patch, read) };
  } catch (error) {
    // The tool text main showed: `apply_patch: ` + the engine message, name `Error`.
    const value = error as Error & { code?: string };
    return {
      error: value.code?.startsWith('patch-')
        ? `Error: apply_patch: ${value.message}`
        : `${value.name}: ${value.message}`,
    };
  }
}

describe('patch corpus against main', () => {
  it.each(corpus.rows.filter((row) => !(row.name in P3)))('$name: as on main', (row) => {
    expect(head(row.patch)).toEqual(row.main);
  });

  it.each(corpus.rows.filter((row) => row.name in P3))('$name: differs (P3)', (row) => {
    expect(head(row.patch)).not.toEqual(row.main);
  });

  it('lists only corpus rows in P3', () => {
    const names = new Set(corpus.rows.map((row) => row.name));
    expect(Object.keys(P3).filter((name) => !names.has(name))).toEqual([]);
  });
});
