import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// The tag's publish filter is copied into each file below; one drifted copy
// publishes (or trusts, or versions) a different set than the tag.
const COPIES: Record<string, number> = {
  '.github/workflows/release.yml': 2, // version step + publish step
  'tools/publishing/first-publish.sh': 1,
  'tools/publishing/setup-trusted-publishers.sh': 1,
  'docs/public/publishing.md': 1, // manual publish form
};
// Manual draft channel until the isolate goal is release-ready
// (docs/public/publishing.md §Isolate packages). Ending it edits every copy and
// empties this list (host only: keeps isolate-guest).
const EXCLUDED = ['@riftydev/isolate-guest', '@riftydev/isolate-host'];

const filterArgs = (line: string) =>
  [...line.matchAll(/--filter (["'])(.+?)\1/g)].map((m) => m[2] as string);

function copiesIn(file: string): string[][] {
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => /--filter (["'])\.\/packages\/\*\1/.test(line))
    .map(filterArgs);
}

type Listed = { name: string; private: boolean; path: string };
function select(filters: string[]): Listed[] {
  const args = ['-r', ...filters.flatMap((f) => ['--filter', f]), 'ls', '--depth', '-1', '--json'];
  return JSON.parse(execFileSync('pnpm', args, { encoding: 'utf8' })) as Listed[];
}
const names = (listed: Listed[]) => listed.map((p) => p.name).sort();

describe('tag release set', () => {
  const releaseFilter = copiesIn('.github/workflows/release.yml')[0] ?? [];
  const buildScript = (
    JSON.parse(readFileSync('package.json', 'utf8')) as {
      scripts: Record<string, string>;
    }
  ).scripts['build:libs'] as string;
  const buildSet = select(filterArgs(buildScript));

  it('every copy of the publish filter is identical', () => {
    for (const [file, count] of Object.entries(COPIES)) {
      const copies = copiesIn(file);
      expect(copies, file).toHaveLength(count);
      for (const copy of copies) expect(copy, file).toEqual(releaseFilter);
    }
  });

  it('selects the built public packages minus the isolate draft channel', () => {
    const expected = names(buildSet.filter((p) => !p.private && !EXCLUDED.includes(p.name)));
    expect(names(select(releaseFilter))).toEqual(expected);
    // build:libs (and the notices/drift gates over it) still covers the excluded names
    expect(names(buildSet)).toEqual(expect.arrayContaining(EXCLUDED));
  });

  it('no released package depends on an excluded one (workspace:* would pin an unpublished version)', () => {
    for (const pkg of select(releaseFilter)) {
      const manifest = JSON.parse(readFileSync(`${pkg.path}/package.json`, 'utf8')) as Record<
        string,
        Record<string, string> | undefined
      >;
      for (const field of ['dependencies', 'peerDependencies', 'optionalDependencies']) {
        for (const dep of Object.keys(manifest[field] ?? {})) {
          expect(EXCLUDED, `${pkg.name} ${field}`).not.toContain(dep);
        }
      }
    }
  });
});
