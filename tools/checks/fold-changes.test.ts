import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { findFragments, fold } from '../publishing/fold-changes.mjs';
import { isDocumentationOnlyPath } from './ci-change-scope.mjs';

let root = '';
let clock = 1_800_000_000;

function git(...args: string[]): string {
  clock += 60;
  const date = `${clock} +0000`;
  return execFileSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
  }).trim();
}

function write(path: string, text: string): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
}

function read(path: string): string {
  return readFileSync(join(root, path), 'utf8');
}

function commit(message: string): void {
  git('add', '-A');
  git('commit', '-q', '-m', message);
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'rifty-fold-changes-'));
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Rifty');
  git('config', 'user.email', 'rifty@example.test');
  write('README.md', 'fixture\n');
  commit('init');
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('changes:fold', () => {
  it('folds newest merge first above each CHANGELOG newest entry and deletes the fragments', () => {
    write('CHANGELOG.md', '# Changelog\n\nIntro.\n\n## [Unreleased]\n\n- root old\n');
    write('packages/a/CHANGELOG.md', '# Changelog\n\n- a loose\n\n## [Unreleased]\n\n- a old\n');
    write('packages/b/CHANGELOG.md', '# Changelog\n\n## [Unreleased]\n\n### Fixed\n\n- b old\n');
    write('packages/c/CHANGELOG.md', '# @x/c\n\n## Unreleased\n\n## 0.1.0-draft.1\n\n- c old\n');
    write('examples/e/CHANGELOG.md', '# Changelog\n\n## Unreleased\n\n- e old\n');
    commit('base');

    // `older` commits first but merges last: merge order decides.
    git('switch', '-q', '-c', 'older');
    write('packages/a/changes/older.md', '- a older-pr\n  continued\n');
    write('changes/older.md', '- root older-pr\n');
    commit('older pr');
    git('switch', '-q', 'main');
    git('switch', '-q', '-c', 'newer');
    write('packages/a/changes/newer.md', '\n- a newer-pr\n\n');
    write('packages/b/changes/newer.md', '- b newer-pr\n');
    commit('newer pr');
    git('switch', '-q', 'main');
    git('merge', '-q', '--no-ff', '-m', 'merge newer', 'newer');
    git('merge', '-q', '--no-ff', '-m', 'merge older', 'older');
    write('packages/a/changes/zz-squashed.md', '- a squashed\n');
    commit('squash-merged pr on main');
    write('packages/a/changes/local.md', '- a uncommitted\n');
    write('packages/c/changes/local.md', '- c uncommitted\n');
    write('examples/e/changes/local.md', '- e uncommitted\n');

    expect(fold(root)).toEqual([
      'changes/older.md',
      'examples/e/changes/local.md',
      'packages/a/changes/local.md',
      'packages/a/changes/zz-squashed.md',
      'packages/a/changes/older.md',
      'packages/a/changes/newer.md',
      'packages/b/changes/newer.md',
      'packages/c/changes/local.md',
    ]);
    expect(read('CHANGELOG.md')).toBe(
      '# Changelog\n\nIntro.\n\n## [Unreleased]\n\n- root older-pr\n- root old\n',
    );
    expect(read('packages/a/CHANGELOG.md')).toBe(
      '# Changelog\n\n- a uncommitted\n- a squashed\n- a older-pr\n  continued\n- a newer-pr\n' +
        '- a loose\n\n## [Unreleased]\n\n- a old\n',
    );
    expect(read('packages/b/CHANGELOG.md')).toBe(
      '# Changelog\n\n## [Unreleased]\n\n- b newer-pr\n\n### Fixed\n\n- b old\n',
    );
    expect(read('packages/c/CHANGELOG.md')).toBe(
      '# @x/c\n\n## Unreleased\n\n- c uncommitted\n\n## 0.1.0-draft.1\n\n- c old\n',
    );
    expect(read('examples/e/CHANGELOG.md')).toBe(
      '# Changelog\n\n## Unreleased\n\n- e uncommitted\n- e old\n',
    );
    for (const dir of [
      'changes',
      'examples/e/changes',
      'packages/a/changes',
      'packages/b/changes',
    ]) {
      expect(existsSync(join(root, dir)), dir).toBe(false);
    }
    expect(fold(root)).toEqual([]);
  });

  it('refuses before writing: a fragment without a CHANGELOG, an empty fragment', () => {
    write('packages/a/CHANGELOG.md', '# Changelog\n\n## [Unreleased]\n');
    write('packages/a/changes/x.md', '- a x\n');
    write('tools/t/changes/x.md', '- t x\n');
    expect(() => fold(root)).toThrow('tools/t/changes/: fragments without a sibling CHANGELOG.md');
    rmSync(join(root, 'tools'), { recursive: true });
    write('packages/b/CHANGELOG.md', '# Changelog\n');
    write('packages/b/changes/y.md', ' \n');
    expect(() => fold(root)).toThrow('packages/b/changes/y.md: empty fragment');
    expect(read('packages/a/CHANGELOG.md')).toBe('# Changelog\n\n## [Unreleased]\n');
    expect(existsSync(join(root, 'packages/a/changes/x.md'))).toBe(true);
  });

  it('refuses before writing: a nested or non-.md entry under changes/', () => {
    write('CHANGELOG.md', '# Changelog\n');
    write('changes/ok.md', '- ok\n');
    write('packages/x/CHANGELOG.md', '# Changelog\n');
    write('packages/x/changes/t3code/bar.md', '- nested\n');
    commit('nested');
    expect(() => fold(root)).toThrow('packages/x/changes/t3code: not a flat *.md fragment');
    rmSync(join(root, 'packages/x/changes/t3code'), { recursive: true });
    write('packages/x/changes/bar.txt', '- txt\n');
    expect(() => fold(root)).toThrow('packages/x/changes/bar.txt: not a flat *.md fragment');
    expect(read('CHANGELOG.md')).toBe('# Changelog\n');
    expect(existsSync(join(root, 'changes/ok.md'))).toBe(true);
  });

  it('appends under a bare Unreleased heading or title', () => {
    write('packages/a/CHANGELOG.md', '# Changelog\n\n## [Unreleased]\n');
    write('packages/a/changes/x.md', '- a x\n');
    write('packages/b/CHANGELOG.md', '# Changelog\n');
    write('packages/b/changes/y.md', '- b y\n');
    fold(root);
    expect(read('packages/a/CHANGELOG.md')).toBe('# Changelog\n\n## [Unreleased]\n\n- a x\n');
    expect(read('packages/b/CHANGELOG.md')).toBe('# Changelog\n\n- b y\n');
  });

  it('every fragment path is documentation for the CI change scope', () => {
    for (const dir of ['', 'apps/p/', 'examples/e/', 'packages/a/', 'services/s/', 'tools/t/']) {
      write(`${dir}CHANGELOG.md`, '# Changelog\n');
      write(`${dir}changes/x.md`, '- x\n');
    }
    const paths = [...findFragments(root).values()].flat();
    expect(paths).toHaveLength(6);
    for (const path of paths) expect(isDocumentationOnlyPath(path), path).toBe(true);
  });
});
