import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs module without type declarations
import { classifyPush } from './ci-ready-push.mjs';

const SCRIPT = resolve('tools/checks/ci-ready-push.mjs');
let root = '';

function git(...args: string[]): string {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
}

function write(path: string, text: string): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
}

function commit(message: string): string {
  git('add', '-A');
  git(
    '-c',
    'user.name=Rifty',
    '-c',
    'user.email=rifty@example.test',
    'commit',
    '--allow-empty',
    '-qm',
    message,
  );
  return git('rev-parse', 'HEAD');
}

function merge(ref: string): string {
  spawnSync(
    'git',
    [
      '-c',
      'user.name=Rifty',
      '-c',
      'user.email=rifty@example.test',
      'merge',
      '--no-ff',
      '--no-edit',
      '-q',
      ref,
    ],
    { cwd: root },
  );
  return git('rev-parse', 'HEAD');
}

/** `CI gate` lookup = the GitHub API boundary; default: `before` carries a green gate. */
function classify(
  before: string,
  after: string,
  base = 'main',
  gateOf: (sha: string) => string = () => 'success',
): { bounce: boolean; reason: string } {
  return classifyPush({ before, after, base: git('rev-parse', base), cwd: root, gateOf });
}

/** main: base; branch `pr` off it with one code commit = the ready candidate. */
function candidate(): string {
  git('init', '-q', '-b', 'main');
  write('packages/vfs/src/index.ts', 'export const a = 1;\n');
  write('packages/vfs/src/other.ts', 'export const b = 1;\n');
  write('docs/README.md', 'base\n');
  commit('base');
  git('switch', '-q', '-c', 'pr');
  write('packages/vfs/src/index.ts', 'export const a = 2;\n');
  return commit('candidate');
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'rifty-ready-push-'));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('push to a ready PR', () => {
  it('bounces a code commit', () => {
    const before = candidate();
    write('packages/vfs/src/index.ts', 'export const a = 3;\n');
    const after = commit('review round fix');
    expect(classify(before, after)).toMatchObject({
      bounce: true,
      reason: expect.stringContaining('packages/vfs/src/index.ts'),
    });
  });

  it('keeps docs-only and empty commits ready, also several of them', () => {
    const before = candidate();
    write('docs/README.md', 'deletion push\n');
    write('packages/vfs/changes/draft-rounds.md', '- note\n');
    commit('docs');
    const after = commit('empty: pick up a base fix');
    expect(classify(before, after)).toMatchObject({ bounce: false });
  });

  it('bounces a docs push whose previous head has no green gate (a superseded code push)', () => {
    const reviewed = candidate();
    write('packages/vfs/src/index.ts', 'export const a = 3;\n');
    const unreviewed = commit('code, its run and bounce cancelled by the next push');
    write('packages/vfs/changes/draft-rounds.md', '- note\n');
    const after = commit('changelog fragment');
    const gates = new Map([
      [reviewed, 'success'],
      [unreviewed, 'cancelled'],
    ]);
    const asked: string[] = [];
    const gateOf = (sha: string): string => {
      asked.push(sha);
      return gates.get(sha) ?? '';
    };
    expect(classify(unreviewed, after, 'main', gateOf)).toMatchObject({
      bounce: true,
      reason: expect.stringContaining('no green CI gate'),
    });
    expect(classify(reviewed, unreviewed, 'main', gateOf).bounce).toBe(true);
    expect(asked).toEqual([unreviewed]); // a code push bounces before any lookup
    for (const gate of ['', 'failure', 'success,failure'])
      expect(classify(unreviewed, after, 'main', () => gate).bounce).toBe(true);
  });

  it('bounces when a code commit hides among docs commits', () => {
    const before = candidate();
    write('docs/README.md', 'a\n');
    commit('docs');
    write('packages/vfs/src/other.ts', 'export const b = 2;\n');
    commit('code');
    write('docs/README.md', 'b\n');
    expect(classify(before, commit('docs again')).bounce).toBe(true);
  });

  it('keeps a conflict-free merge of the base branch ready', () => {
    const before = candidate();
    git('switch', '-q', 'main');
    write('packages/vfs/src/other.ts', 'export const b = 2;\n');
    commit('fix on main');
    git('switch', '-q', 'pr');
    const after = merge('main');
    expect(git('rev-list', '--parents', '-n', '1', after).split(' ')).toHaveLength(3);
    expect(classify(before, after)).toMatchObject({ bounce: false });
  });

  it('bounces a merge whose result was edited (amended merge, evil merge)', () => {
    const before = candidate();
    git('switch', '-q', 'main');
    write('packages/vfs/src/other.ts', 'export const b = 2;\n');
    commit('fix on main');
    git('switch', '-q', 'pr');
    merge('main');
    write('packages/vfs/src/index.ts', 'export const a = 99;\n');
    git('add', '-A');
    git(
      '-c',
      'user.name=Rifty',
      '-c',
      'user.email=rifty@example.test',
      'commit',
      '--amend',
      '-q',
      '--no-edit',
    );
    const after = git('rev-parse', 'HEAD');
    expect(classify(before, after)).toMatchObject({
      bounce: true,
      reason: expect.stringContaining("git's own merge result"),
    });
  });

  it('bounces a merge that resolved a conflict', () => {
    const before = candidate();
    git('switch', '-q', 'main');
    write('packages/vfs/src/index.ts', 'export const a = 5;\n');
    commit('conflicting change on main');
    git('switch', '-q', 'pr');
    merge('main');
    write('packages/vfs/src/index.ts', 'export const a = 7;\n');
    const after = commit('resolve');
    expect(git('rev-list', '--parents', '-n', '1', after).split(' ')).toHaveLength(3);
    expect(classify(before, after)).toMatchObject({
      bounce: true,
      reason: expect.stringContaining('conflicts'),
    });
  });

  it('bounces a merge of a branch that is not on the base branch', () => {
    const before = candidate();
    git('switch', '-q', '-c', 'side', 'main');
    write('packages/vfs/src/other.ts', 'export const b = 3;\n');
    commit('side code');
    git('switch', '-q', 'pr');
    const after = merge('side');
    expect(classify(before, after)).toMatchObject({
      bounce: true,
      reason: expect.stringContaining('not on the base branch'),
    });
  });

  it('bounces a reversed merge (base branch as first parent)', () => {
    const before = candidate();
    git('switch', '-q', '-c', 'reversed', 'main');
    write('docs/README.md', 'main docs\n');
    commit('main docs');
    git('branch', '-f', 'main', 'HEAD');
    const after = merge('pr');
    expect(classify(before, after).bounce).toBe(true);
    // even when the base branch already holds the old head (stacked PR): first parent decides
    expect(classify(before, after, 'pr')).toMatchObject({
      bounce: true,
      reason: expect.stringContaining('first parent'),
    });
  });

  it('bounces a force push or a rebase', () => {
    const before = candidate();
    git('reset', '-q', '--hard', 'main');
    write('docs/README.md', 'rewritten\n');
    expect(classify(before, commit('rewritten history'))).toMatchObject({
      bounce: true,
      reason: expect.stringContaining('not an ancestor'),
    });
  });

  it('throws on an unknown SHA: the CLI turns it into a bounce', () => {
    const before = candidate();
    expect(() => classify('0'.repeat(40), before)).toThrow();
  });
});

describe('ci-ready-push CLI', () => {
  function cli(...args: string[]): { stdout: string; stderr: string } {
    const run = spawnSync(process.execPath, [SCRIPT, ...args], { cwd: root, encoding: 'utf8' });
    expect(run.status).toBe(0);
    return { stdout: run.stdout, stderr: run.stderr };
  }

  it('classifies only a synchronize of a ready PR', () => {
    const before = candidate();
    write('packages/vfs/src/index.ts', 'export const a = 3;\n');
    const after = commit('code');
    const base = git('rev-parse', 'main');
    expect(cli('pull_request', 'synchronize', 'false', before, after, base).stdout).toBe(
      'bounce=true\n',
    );
    expect(cli('pull_request_target', 'synchronize', 'false', before, after, base).stdout).toBe(
      'bounce=true\n',
    );
    expect(cli('pull_request', 'synchronize', 'true', before, after, base).stdout).toBe(
      'bounce=false\n',
    );
    expect(cli('pull_request', 'ready_for_review', 'false', '', after, base).stdout).toBe(
      'bounce=false\n',
    );
    expect(cli('push', '', '', before, after, '').stdout).toBe('bounce=false\n');
  });

  it('fails toward draft when the push cannot be read', () => {
    const after = candidate();
    const run = cli(
      'pull_request',
      'synchronize',
      'false',
      'f'.repeat(40),
      after,
      git('rev-parse', 'main'),
    );
    expect(run.stdout).toBe('bounce=true\n');
    expect(run.stderr).toContain('fail toward draft');
  });
});

describe('ready-push workflow', () => {
  it("runs the PR's own classifier read-only, then converts and comments in a job that runs no PR code", () => {
    const workflow = readFileSync('.github/workflows/ready-push.yml', 'utf8');
    expect(workflow).toContain('  pull_request:\n    types: [synchronize]');
    expect(workflow).toContain('\npermissions: {}\n');
    const [, classify = '', bounce = ''] = workflow.split(/\n {2}(?:classify|bounce):\n/);
    expect(classify).toContain('if: ${{ !github.event.pull_request.draft }}');
    expect(classify).toContain('contents: read\n      checks: read');
    expect(classify).not.toContain('write');
    expect(classify).toContain('fetch-depth: 0');
    expect(classify).toContain('node tools/checks/ci-ready-push.mjs pull_request "$ACTION"');
    expect(bounce).toContain("if: ${{ needs.classify.outputs.bounce == 'true' }}");
    expect(bounce).toContain('contents: write\n      pull-requests: write'); // conversion needs both
    expect(bounce).not.toMatch(/uses:|node |checkout/);
    expect(bounce).toContain('gh pr ready --undo');
    expect(bounce).toContain('gh pr comment');
  });
});
