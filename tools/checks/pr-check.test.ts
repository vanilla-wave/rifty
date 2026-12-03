import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-expect-error plain .mjs module without type declarations
import {
  SOURCE_LANES,
  TASKS,
  classifyDiff,
  failedFiles,
  runChecks,
  scopeTasks,
  selectTasks,
  workingTreePaths,
} from './pr-check.mjs';

const timeout = (file: string) => ({
  name: file,
  status: 'failed',
  assertionResults: [
    { status: 'passed', failureMessages: [] },
    { status: 'failed', failureMessages: ['Error: Test timed out in 5000ms.'] },
  ],
});
const assertion = (file: string) => ({
  name: file,
  status: 'failed',
  assertionResults: [{ status: 'failed', failureMessages: ['AssertionError: expected 1 to be 2'] }],
});
const passed = (file: string) => ({
  name: file,
  status: 'passed',
  assertionResults: [{ status: 'passed', failureMessages: [] }],
});

describe('pr:check lanes follow the diff class', () => {
  it('checks package and playground outputs after both builds', () => {
    const names = TASKS.map((task: { name: string }) => task.name);
    expect(names.indexOf('check:es-floor')).toBeGreaterThan(names.indexOf('build:libs'));
    expect(names.indexOf('check:es-floor')).toBeGreaterThan(names.indexOf('build:playground'));
    expect(SOURCE_LANES.has('check:es-floor')).toBe(true);
    expect(SOURCE_LANES.has('build:playground')).toBe(true);
    expect(names.indexOf('check:third-party-notices')).toBeGreaterThan(names.indexOf('build:libs'));
    expect(SOURCE_LANES.has('check:third-party-notices')).toBe(true);
  });

  it('stages run static → build → test, every build-output reader after both builds', () => {
    const tasks = TASKS as { name: string; stage: string }[];
    expect([...new Set(tasks.map((t) => t.stage))]).toEqual(['static', 'build', 'test']);
    // stages are contiguous: runChecks stops at a stage change
    const stageRuns = tasks.filter((t, i) => i === 0 || t.stage !== tasks[i - 1].stage);
    expect(stageRuns.map((t) => t.stage)).toEqual(['static', 'build', 'test']);
    const stageOf = (name: string) => tasks.find((t) => t.name === name)?.stage;
    for (const lane of [
      'check:es-floor',
      'check:third-party-notices',
      'check:esbuild-legacy-retirement',
      'check:arch',
      'check:sync-sha256-cores',
      'backlog:check',
    ])
      expect(stageOf(lane)).toBe('build');
    for (const lane of ['lint', 'typecheck', 'check:dir-owner', 'check:compat-drift'])
      expect(stageOf(lane)).toBe('static');
    expect(tasks.filter((t) => t.stage === 'test').map((t) => t.name)).toEqual([
      'test:run',
      'test:parity',
    ]);
  });

  it('a documentation-only working tree skips exactly the source lanes and keeps every other check', () => {
    const paths = [
      'docs/process/traps.md',
      'AGENTS.md',
      'CHANGELOG.md',
      '.agents/skills/rifty-refine/SKILL.md',
      '.agents/skills/rifty-to-backlog/SKILL.md',
    ];
    expect(classifyDiff(paths)).toBe('docs-only');
    const names = selectTasks(TASKS, 'docs-only').map((t: { name: string }) => t.name);
    for (const lane of SOURCE_LANES) expect(names).not.toContain(lane);
    expect(names).toEqual(
      TASKS.map((t: { name: string }) => t.name).filter((n: string) => !SOURCE_LANES.has(n)),
    );
    expect(names).toContain('backlog:check');
    expect(names).toContain('lint');
    expect(names).toContain('check:lockfile-registry'); // PR #443 was a docs-only lock leak
    expect(names).toContain('check:internal-hosts'); // recorded evidence and prose live under docs/ too
  });

  it('one source path, an empty diff, or an unknown diff keeps the full gate (fail-open)', () => {
    expect(classifyDiff(['docs/adr/README.md', 'tools/checks/pr-check.mjs'])).toBe('full');
    expect(classifyDiff(['packages/vfs/src/index.ts'])).toBe('full');
    expect(classifyDiff([])).toBe('full');
    expect(classifyDiff(null)).toBe('full');
    expect(selectTasks(TASKS, 'full')).toEqual(TASKS);
  });

  describe('without an origin/main merge-base', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'rifty-pr-check-'));
    afterAll(() => rmSync(cwd, { recursive: true, force: true }));
    it('reports an unknown diff instead of guessing', () => {
      execFileSync('git', ['init', '-q'], { cwd });
      expect(workingTreePaths(cwd)).toBeNull();
    });
  });
});

describe('pr:check reruns every failed file once in isolation and counts the time-outs', () => {
  it('collects each failed file with its failure and vitest time-out counts', () => {
    const report = {
      testResults: [
        passed('/r/a.test.ts'),
        timeout('/r/b.test.ts'),
        assertion('/r/c.test.ts'),
        timeout('/r/d.test.ts'),
      ],
    };
    expect(failedFiles(report)).toEqual([
      { file: '/r/b.test.ts', failed: 1, timeouts: 1 },
      { file: '/r/c.test.ts', failed: 1, timeouts: 0 },
      { file: '/r/d.test.ts', failed: 1, timeouts: 1 },
    ]);
  });

  it('keeps a suite-level failure (no assertion results) as a failed file and returns nothing without a report', () => {
    expect(
      failedFiles({
        testResults: [{ name: '/r/d.test.ts', status: 'failed', assertionResults: [] }],
      }),
    ).toEqual([{ file: '/r/d.test.ts', failed: 0, timeouts: 0 }]);
    expect(failedFiles(null)).toEqual([]);
    expect(failedFiles({})).toEqual([]);
  });

  it('runChecks replaces a failed task with the retry result and keeps the failure when retry declines', async () => {
    const fail = { name: 'x', command: 'sh', args: ['-c', 'exit 1'] };
    const replaced = await runChecks([fail], {
      retry: async (r: { name: string; output: string }) => ({
        ...r,
        code: 0,
        durationMs: 1,
        note: 'isolated rerun',
      }),
    });
    expect(replaced.ok).toBe(true);
    expect(replaced.results[0].note).toBe('isolated rerun');
    const kept = await runChecks([fail], { retry: async () => null });
    expect(kept.ok).toBe(false);
    expect(kept.results[0].code).toBe(1);
  });
});

describe('pr:check scopes the test lanes to the diff (PR-6)', () => {
  it('runs related tests only and parity only when its inputs changed; unknown diff keeps the full set', () => {
    const names = (tasks: { name: string; args?: string[] }[]) => tasks.map((t) => t.name);
    const docsAndTool = scopeTasks(TASKS, ['tools/checks/x.mjs', 'docs/a.md'], 'abc123');
    expect(names(docsAndTool)).not.toContain('test:parity');
    expect(docsAndTool.find((t) => t.name === 'test:run')?.args).toEqual([
      'run',
      'test:run',
      '--changed',
      'abc123',
    ]);
    expect(names(scopeTasks(TASKS, ['packages/io/src/a.ts'], 'abc123'))).toContain('test:parity');
    expect(
      names(scopeTasks(TASKS, ['tools/node-parity-runner/cases/x.case.ts'], 'abc123')),
    ).toContain('test:parity');
    expect(scopeTasks(TASKS, null, 'abc123')).toBe(TASKS);
    expect(scopeTasks(TASKS, ['packages/io/src/a.ts'], null)).toBe(TASKS);
  });
});
