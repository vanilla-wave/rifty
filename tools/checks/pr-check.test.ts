import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-expect-error plain .mjs module without type declarations
import {
  PARALLEL,
  SOURCE_LANES,
  STAGES,
  TASKS,
  classifyDiff,
  planTasks,
  prePushVerdict,
  scopeTasks,
  selectTasks,
  workingTreePaths,
} from './pr-check.mjs';

describe('pr:check lanes follow the diff class', () => {
  it('checks package and playground outputs after both builds', () => {
    const names = TASKS.map((task: { name: string }) => task.name);
    expect(names.indexOf('check:es-floor')).toBeGreaterThan(names.indexOf('build:libs'));
    expect(names.indexOf('check:es-floor')).toBeGreaterThan(names.indexOf('build:playground'));
    expect(SOURCE_LANES.has('check:es-floor')).toBe(true);
    expect(names.indexOf('check:worker-runtime-dedup')).toBeGreaterThan(
      names.indexOf('build:libs'),
    );
    expect(names.indexOf('check:worker-runtime-dedup')).toBeGreaterThan(
      names.indexOf('build:playground'),
    );
    expect(SOURCE_LANES.has('check:worker-runtime-dedup')).toBe(true);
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
      'check:worker-runtime-dedup',
      'check:third-party-notices',
      'check:esbuild-legacy-retirement',
      'check:arch',
      'check:sync-sha256-cores',
      'backlog:check',
      'zlib-wasm:rebuild',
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

describe('pr:check picks its stage (default: static)', () => {
  const names = (tasks: { name: string }[]) => tasks.map((t) => t.name);
  const docsOnly = ['docs/process/traps.md'];

  it('runs the static stage over the whole repo by default and from the pre-push hook', () => {
    for (const flags of [{}, { 'pre-push': true }]) {
      expect(names(planTasks(flags, docsOnly, 'abc123').tasks)).toEqual(STAGES.static);
    }
    expect(STAGES.static).toContain('typecheck'); // a source lane, kept on a docs-only tree
  });

  it('runs one named stage whole and refuses an unknown one', () => {
    expect(names(planTasks({ stage: 'build' }).tasks)).toEqual(STAGES.build);
    expect(names(planTasks({ stage: 'test' }).tasks)).toEqual(['test:run', 'test:parity']);
    expect(() => planTasks({ stage: 'lint' })).toThrow(/unknown stage 'lint'/u);
  });

  it('reaches the heavy lanes only by flag: --full follows the diff, --all takes every lane whole', () => {
    expect(planTasks({ all: true }).tasks).toBe(TASKS);
    const full = planTasks({ full: true }, ['packages/io/src/a.ts'], 'abc123').tasks;
    expect(names(full)).toEqual(names(TASKS));
    expect(full.find((t: { name: string }) => t.name === 'test:run').args).toContain('--changed');
    const docs = names(planTasks({ full: true }, docsOnly, 'abc123').tasks);
    for (const lane of SOURCE_LANES) expect(docs).not.toContain(lane);
    expect(planTasks({ full: true }, null, null).tasks).toEqual(TASKS);
  });

  it('refuses two modes at once', () => {
    expect(() => planTasks({ full: true, stage: 'static' })).toThrow(/pick one/u);
    expect(() => planTasks({ all: true, 'pre-push': true })).toThrow(/pick one/u);
  });

  it('runs only static lanes side by side', () => {
    expect(Object.keys(PARALLEL)).toEqual(['static']);
  });
});

describe('CI runs the same stages', () => {
  const ci = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8');

  const runs = (job: string, next: string) =>
    [
      ...ci
        .slice(ci.indexOf(`\n  ${job}:`), ci.indexOf(`\n  ${next}:`))
        .matchAll(/^\s+- run: (.+?)\s*(?:#.*)?$/gmu),
    ].map((m) => m[1]);

  it('lint-and-typecheck runs the static stage and build the build stage through pr:check, no lane listed twice', () => {
    expect(runs('lint-and-typecheck', 'build')).toEqual([
      'pnpm install --frozen-lockfile',
      'pnpm pr:check --stage static',
    ]);
    expect(runs('build', 'unit-and-conformance')).toEqual([
      'pnpm install --frozen-lockfile',
      'pnpm pr:check --stage build',
    ]);
  });
});

describe('pre-push judges only the commit it can see', () => {
  const head = 'a'.repeat(40);
  const zero = '0'.repeat(40);
  const ref = (localRef: string, commit: string | null, extra: object = {}) => ({
    localRef,
    localSha: commit ?? 'f'.repeat(40),
    commit,
    known: false,
    ...extra,
  });
  const run = { run: true, refusal: null };
  const pass = { run: false, refusal: null };

  it('runs on new HEAD code from a clean tree, a branch or a tag on HEAD', () => {
    expect(prePushVerdict([ref('refs/heads/x', head)], head, '')).toEqual(run);
    expect(
      prePushVerdict([ref('refs/tags/v1', head, { localSha: 'b'.repeat(40) })], head, ''),
    ).toEqual(run);
  });

  it('refuses a dirty or untracked tree: the stage would judge bytes the commit lacks', () => {
    expect(prePushVerdict([ref('refs/heads/x', head)], head, '?? new.ts\n').refusal).toMatch(
      /new\.ts/u,
    );
    expect(prePushVerdict([ref('refs/heads/x', head)], head, ' M a.ts\n').refusal).toMatch(
      /differs/u,
    );
  });

  it('refuses new code other than HEAD and a ref that names no commit', () => {
    expect(prePushVerdict([ref('refs/heads/old', 'c'.repeat(40))], head, '').refusal).toMatch(
      /refs\/heads\/old/u,
    );
    expect(prePushVerdict([ref('refs/tags/tree', null)], head, '').refusal).toMatch(
      /refs\/tags\/tree/u,
    );
  });

  it('passes what brings no new code, whatever the tree holds: deletes, commits the remote has, nothing', () => {
    expect(
      prePushVerdict([ref('refs/heads/gone', null, { localSha: zero })], head, '?? x\n'),
    ).toEqual(pass);
    expect(
      prePushVerdict([ref('refs/tags/v2', 'c'.repeat(40), { known: true })], head, '?? x\n'),
    ).toEqual(pass);
    expect(prePushVerdict([], head, ' M a.ts\n')).toEqual(pass);
  });
});

describe('the hook ships wired', () => {
  const root = fileURLToPath(new URL('../..', import.meta.url));

  it('.githooks/pre-push is committed executable and runs the pre-push stage', () => {
    const entry = execFileSync('git', ['ls-files', '-s', '.githooks/pre-push'], {
      cwd: root,
      encoding: 'utf8',
    });
    expect(entry).toMatch(/^100755 /u);
    expect(readFileSync(join(root, '.githooks/pre-push'), 'utf8')).toContain(
      'node tools/checks/pr-check.mjs --pre-push',
    );
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
    expect(pkg.scripts.prepare).toBe('node tools/checks/git-hooks.mjs');
  });
});

describe('prepare wires the hooks only at the root of a git work tree', () => {
  const script = fileURLToPath(new URL('./git-hooks.mjs', import.meta.url));
  const dirs: string[] = [];
  afterAll(() => {
    for (const d of dirs) rmSync(d, { recursive: true, force: true });
  });
  const tmp = () => {
    const d = mkdtempSync(join(tmpdir(), 'rifty-git-hooks-'));
    dirs.push(d);
    return d;
  };
  const hooksPath = (cwd: string) => {
    try {
      return execFileSync('git', ['config', '--get', 'core.hooksPath'], { cwd, encoding: 'utf8' });
    } catch {
      return null;
    }
  };

  it('sets core.hooksPath at a work tree root', () => {
    const repo = tmp();
    execFileSync('git', ['init', '-q'], { cwd: repo });
    execFileSync(process.execPath, [script], { cwd: repo });
    expect(hooksPath(repo)?.trim()).toBe('.githooks');
  });

  it('an unwritable git config (read-only sandbox, a held lock) never fails the install; says so', () => {
    const repo = tmp();
    execFileSync('git', ['init', '-q'], { cwd: repo });
    writeFileSync(join(repo, '.git/config.lock'), '');
    const out = execFileSync(process.execPath, [script], { cwd: repo, encoding: 'utf8' });
    expect(out).toMatch(/pre-push hook not wired: .*config/u);
    expect(out).toContain('git config core.hooksPath .githooks');
    expect(hooksPath(repo)).toBeNull();
  });

  it('leaves a surrounding repo alone and passes without git (tarball, extracted archive)', () => {
    const outer = tmp();
    execFileSync('git', ['init', '-q'], { cwd: outer });
    const inner = join(outer, 'rifty');
    mkdirSync(inner);
    expect(execFileSync(process.execPath, [script], { cwd: inner, encoding: 'utf8' })).toMatch(
      /not wired/u,
    );
    expect(hooksPath(outer)).toBeNull();
    const bare = tmp();
    expect(
      execFileSync(process.execPath, [script], {
        cwd: bare,
        encoding: 'utf8',
        env: { ...process.env, GIT_CEILING_DIRECTORIES: dirname(bare) },
      }),
    ).toMatch(/not wired/u);
  });
});
