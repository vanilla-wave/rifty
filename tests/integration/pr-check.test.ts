import { execFileSync, spawn } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { STAGES, laneEnv, runChecks } from '../../tools/checks/pr-check.mjs';
import { acquireSlot, slotCount } from '../../tools/checks/static-slot.mjs';

const node = process.execPath;
const ok = (name: string) => ({ name, command: node, args: ['-e', 'process.exit(0)'] });
const fail = (name: string, code: number) => ({
  name,
  command: node,
  args: ['-e', `process.exit(${code})`],
});

const tmps: string[] = [];
afterAll(() => {
  for (const d of tmps) rmSync(d, { recursive: true, force: true });
});

describe('runChecks', () => {
  it('reports each task exit code and ok=false when any fails', async () => {
    const { results, ok: pass } = await runChecks([ok('a'), fail('b', 3)]);
    expect(pass).toBe(false);
    expect(results.find((r) => r.name === 'a')?.code).toBe(0);
    expect(results.find((r) => r.name === 'b')?.code).toBe(3);
  });

  it('ok=true when every task passes', async () => {
    expect((await runChecks([ok('a'), ok('b')])).ok).toBe(true);
  });

  it('captures stdout and stderr of each task', async () => {
    const { results } = await runChecks([
      { name: 'e', command: node, args: ['-e', 'console.log("OUT");console.error("ERR")'] },
    ]);
    expect(results[0].output).toContain('OUT');
    expect(results[0].output).toContain('ERR');
  });

  it('runs tasks one at a time in declaration order', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pc-serial-'));
    tmps.push(dir);
    const first = join(dir, 'first');
    const tasks = [
      {
        name: 'first',
        command: node,
        args: [
          '-e',
          `setTimeout(()=>{require('fs').writeFileSync(${JSON.stringify(first)},'1');process.exit(0)},100)`,
        ],
      },
      // exits 0 only if `first` already finished — a concurrent pool starts it too early
      {
        name: 'second',
        command: node,
        args: ['-e', `process.exit(require('fs').existsSync(${JSON.stringify(first)})?0:1)`],
      },
    ];
    const { results, ok: pass } = await runChecks(tasks);
    expect(pass).toBe(true);
    expect(results.map((r) => r.name)).toEqual(['first', 'second']);
  });

  it('a red stage runs to its end, then stops: later stages are not run, not green', async () => {
    const tasks = [
      { ...ok('a'), stage: 's1' },
      { ...fail('b', 2), stage: 's1' },
      { ...ok('c'), stage: 's1' },
      { ...ok('d'), stage: 's2' },
      { ...ok('e'), stage: 's3' },
    ];
    const seen: string[] = [];
    const {
      results,
      ok: pass,
      notRun,
    } = await runChecks(tasks, {
      onResult: (r) => seen.push(r.name),
    });
    expect(pass).toBe(false);
    expect(results.map((r) => r.name)).toEqual(['a', 'b', 'c']);
    expect(seen).toEqual(['a', 'b', 'c']);
    expect(notRun).toEqual(['d', 'e']);
  });

  it('a red lane stays red: no rerun, the next stage does not run', async () => {
    const tasks = [
      { ...fail('a', 1), stage: 's1' },
      { ...ok('b'), stage: 's2' },
    ];
    const { results, ok: pass, notRun } = await runChecks(tasks);
    expect(pass).toBe(false);
    expect(results.map((r) => [r.name, r.code])).toEqual([['a', 1]]);
    expect(notRun).toEqual(['b']);
  });

  it('runs a stage side by side up to its width, results in declaration order', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pc-parallel-'));
    tmps.push(dir);
    // each exits 0 only once it has seen the other's mark: one at a time ends red after 30 s
    const meet = (me: string, other: string) => ({
      name: me,
      command: node,
      args: [
        '-e',
        `const fs=require('fs');fs.writeFileSync(${JSON.stringify(join(dir, me))},'1');let n=0;const t=setInterval(()=>{if(fs.existsSync(${JSON.stringify(join(dir, other))}))process.exit(0);if(++n>3000)process.exit(1)},10)`,
      ],
      stage: 's',
    });
    const { results, ok: pass } = await runChecks([meet('x', 'y'), meet('y', 'x')], {
      parallel: { s: 2 },
    });
    expect(results.map((r) => r.name)).toEqual(['x', 'y']);
    expect(pass).toBe(true);
  }, 60_000);

  it('tasks without a stage form one stage: a red never stops the rest', async () => {
    const { results, notRun } = await runChecks([fail('a', 1), ok('b')]);
    expect(results.map((r) => r.name)).toEqual(['a', 'b']);
    expect(notRun).toEqual([]);
  });
});

describe('.githooks/pre-push on a real git push', () => {
  const root = fileURLToPath(new URL('../..', import.meta.url));
  // No repo-local git env (vitest started from a hook): fixtures never touch the caller's repo.
  // Fixture pushes hold slots of their own name: never queued with this machine's real pushes.
  const slotPrefix = `rifty-pr-check-test-${process.pid}`;
  const env = {
    ...laneEnv(),
    PATH: `${dirname(node)}${delimiter}${process.env.PATH}`,
    RIFTY_PR_CHECK_SLOT_PREFIX: slotPrefix,
  };
  const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
      cwd,
      encoding: 'utf8',
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  // A push (hook → static stage) or a pr-check run takes seconds: awaited, not execFileSync. Back to
  // back, these rows held the worker's event loop 36.5 s on Xeon 8573C; Vitest 3.2 fails a run at
  // 60 s of that (trap vitest-worker-blocked-60s). Quick git calls stay sync.
  const exec = (cwd: string, command: string, args: string[], extra: NodeJS.ProcessEnv = {}) =>
    new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
      const child = spawn(command, args, {
        cwd,
        env: { ...env, ...extra },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let [stdout, stderr] = ['', ''];
      child.stdout.setEncoding('utf8').on('data', (d: string) => {
        stdout += d;
      });
      child.stderr.setEncoding('utf8').on('data', (d: string) => {
        stderr += d;
      });
      child.on('error', reject);
      child.on('close', (code) => resolve({ code, stdout, stderr }));
    });
  // As execFileSync read it: stdout when the push succeeds, stdout + stderr when it fails.
  const pushed = (r: { code: number | null; stdout: string; stderr: string }) =>
    r.code === 0 ? { code: 0, out: r.stdout } : { code: r.code, out: `${r.stdout}${r.stderr}` };
  const push = async (cwd: string, ...args: string[]) =>
    pushed(
      await exec(cwd, 'git', [
        '-c',
        'user.name=t',
        '-c',
        'user.email=t@t',
        'push',
        'origin',
        ...args,
      ]),
    );
  // A clone wired as `prepare` wires it, carrying the hook, the gate and a package whose
  // static lanes are `exit 0` but for `lint`, which reads RED unless the test gives its own.
  const setup = (
    lint = "node -e \"process.exit(require('fs').existsSync('RED')?1:0)\"",
    files: Record<string, string> = {},
  ) => {
    const dir = mkdtempSync(join(tmpdir(), 'pc-hook-'));
    tmps.push(dir);
    const remote = join(dir, 'remote.git');
    const work = join(dir, 'work');
    execFileSync('git', ['init', '-q', '--bare', remote], { env });
    execFileSync('git', ['init', '-q', '-b', 'main', work], { env });
    for (const f of [
      '.githooks/pre-push',
      'tools/checks/pr-check.mjs',
      'tools/checks/ci-change-scope.mjs',
      'tools/checks/ci-gate.mjs', // ci-change-scope's queue proof reads its job list
      'tools/checks/static-slot.mjs',
    ]) {
      mkdirSync(join(work, dirname(f)), { recursive: true });
      cpSync(join(root, f), join(work, f));
    }
    const scripts = Object.fromEntries(
      STAGES.static.map((lane: string) => [lane, lane === 'lint' ? lint : 'exit 0']),
    );
    writeFileSync(
      join(work, 'package.json'),
      JSON.stringify({ name: 'w', private: true, scripts }),
    );
    writeFileSync(join(work, '.gitignore'), 'node_modules\n');
    for (const [f, text] of Object.entries(files)) writeFileSync(join(work, f), text);
    git(work, 'add', '-A');
    git(work, 'commit', '-qm', 'c1');
    git(work, 'remote', 'add', 'origin', remote);
    git(work, 'config', 'core.hooksPath', '.githooks');
    return { work, remote };
  };
  const remoteHead = (remote: string, ref: string) => {
    try {
      return git(remote, 'rev-parse', ref).trim();
    } catch {
      return null;
    }
  };

  it('a green static stage lets HEAD out; a red one, a dirty tree or another commit keep it home', async () => {
    const { work, remote } = setup();
    const green = await push(work, 'main');
    expect(green.out).toContain('pr:check passed');
    expect(green.code).toBe(0);
    expect(remoteHead(remote, 'main')).toBe(git(work, 'rev-parse', 'HEAD').trim());

    git(work, 'commit', '-q', '--allow-empty', '-m', 'c2');
    writeFileSync(join(work, 'RED'), '');
    const dirty = await push(work, 'HEAD:refs/heads/dirty');
    expect(dirty.code).not.toBe(0);
    expect(dirty.out).toContain('working tree differs from HEAD');
    expect(dirty.out).toContain('RED');
    expect(remoteHead(remote, 'dirty')).toBeNull();

    git(work, 'add', 'RED');
    git(work, 'commit', '-qm', 'c3');
    const red = await push(work, 'HEAD:refs/heads/red');
    expect(red.code).not.toBe(0);
    expect(red.out).toContain('✗ lint');
    expect(remoteHead(remote, 'red')).toBeNull();

    git(work, 'commit', '-q', '--allow-empty', '-m', 'c4');
    const old = await push(work, 'HEAD~1:refs/heads/old');
    expect(old.code).not.toBe(0);
    expect(old.out).toContain('other than the checked-out HEAD');
    expect(remoteHead(remote, 'old')).toBeNull();

    // a tag at a commit the remote already has brings no new code: no lane runs
    git(work, 'tag', 'v1', 'origin/main');
    const tag = await push(work, 'v1');
    expect(tag.code).toBe(0);
    expect(tag.out).not.toContain('pr:check —');
    expect(remoteHead(remote, 'v1')).toBe(git(work, 'rev-parse', 'origin/main').trim());
  }, 120_000);

  it('in GitHub Actions a red lane is named by an error annotation, a green one by none', async () => {
    const { work } = setup();
    const annotations = async () => {
      const { stdout } = await exec(
        work,
        node,
        ['tools/checks/pr-check.mjs', '--stage', 'static'],
        {
          GITHUB_ACTIONS: 'true',
        },
      );
      return stdout.split('\n').filter((l) => l.startsWith('::'));
    };
    expect(await annotations()).toEqual([]);
    writeFileSync(join(work, 'RED'), '');
    expect(await annotations()).toEqual([
      '::error::pr:check static stage: lint is red (its output is in this step log)',
    ]);
  }, 60_000);

  it('from a linked worktree, a lane running git elsewhere never acts on this repo', async () => {
    // git hands the hook GIT_DIR (and other repo-local vars) in a linked worktree.
    const { work, remote } = setup(
      'mkdir ../lane && cd ../lane && git init -q && git config probe.leak yes && git config --get probe.leak',
    );
    const wt = join(dirname(work), 'wt');
    git(work, 'worktree', 'add', '-q', '-b', 'feature', wt);
    const done = await push(wt, 'feature');
    expect(done.out).toContain('pr:check passed');
    expect(done.code).toBe(0);
    expect(remoteHead(remote, 'feature')).toBe(git(wt, 'rev-parse', 'HEAD').trim());
    expect(() => git(work, 'config', '--get', 'probe.leak')).toThrow();
  }, 60_000);

  it('a lane keeps the push -c config: safe.directory trusts a repo of another owner', async () => {
    const { work, remote } = setup('git status --porcelain');
    // Every repo reads as foreign; the global config trusts only the remote, `-c` the work tree.
    const global = join(dirname(work), 'gitconfig');
    writeFileSync(global, `[safe]\n\tdirectory = ${remote}\n`);
    const { out } = pushed(
      await exec(work, 'git', ['-c', `safe.directory=${work}`, 'push', 'origin', 'main'], {
        GIT_CONFIG_GLOBAL: global,
        GIT_TEST_ASSUME_DIFFERENT_OWNER: '1',
      }),
    );
    expect(out).toContain('pr:check passed');
    expect(remoteHead(remote, 'main')).not.toBeNull();
  }, 60_000);

  it('while its static lanes run, the push holds a machine-wide slot named by its worktree', async () => {
    // The lane asks every slot who holds it.
    const held = `import { connect } from 'node:net';
const ask = (i) => new Promise((done) => {
  let data = '';
  const s = connect('\\0' + process.env.RIFTY_PR_CHECK_SLOT_PREFIX + '-' + i);
  s.setTimeout(2000, () => s.destroy());
  s.on('data', (d) => { data += d; });
  s.on('error', () => done(null));
  s.on('close', () => { try { done(JSON.parse(data)); } catch { done(null); } });
});
const holders = await Promise.all(Array.from({ length: 16 }, (_, i) => ask(i)));
process.exit(holders.some((h) => h?.cwd === process.cwd()) ? 0 : 1);
`;
    const { work, remote } = setup('node held.mjs', { 'held.mjs': held });
    const done = await push(work, 'main');
    expect(done.out).toContain('pr:check passed');
    expect(done.code).toBe(0);
    expect(remoteHead(remote, 'main')).not.toBeNull();
  }, 120_000);

  it('a push that waited for a slot is judged again: a commit made meanwhile keeps it home', async () => {
    const { work, remote } = setup();
    // Every slot held here: the push waits like one behind other worktrees' stages.
    const held: { release: () => void }[] = [];
    for (let i = 0; i < slotCount(); i++)
      held.push(await acquireSlot({ prefix: slotPrefix, log: () => {} }));
    try {
      await waitedPush(work, remote, held);
    } finally {
      for (const s of held) s.release();
    }
  }, 120_000);

  async function waitedPush(work: string, remote: string, held: { release: () => void }[]) {
    let out = '';
    let waiting: () => void = () => {};
    const waits = new Promise<void>((resolve) => {
      waiting = resolve;
    });
    const child = spawn('git', ['push', 'origin', 'main'], { cwd: work, env });
    const read = (d: Buffer) => {
      out += d;
      if (out.includes('static-stage slots on this machine are held')) waiting();
    };
    child.stdout.on('data', read);
    child.stderr.on('data', read);
    const code = new Promise<number | null>((resolve) => child.on('close', resolve));
    child.on('close', () => waiting()); // a push that never waited fails below, never hangs
    await waits;
    git(work, 'commit', '-q', '--allow-empty', '-m', 'meanwhile');
    for (const s of held) s.release();
    expect(await code).not.toBe(0);
    expect(out).toContain('checked again after taking a stage slot');
    expect(out).toContain('other than the checked-out HEAD');
    expect(out).not.toContain('pr:check passed');
    expect(remoteHead(remote, 'main')).toBeNull();
  }

  it('a delete push runs no lane, whatever the tree holds', async () => {
    const { work, remote } = setup();
    git(work, 'push', '-q', '--no-verify', 'origin', 'main:refs/heads/gone');
    writeFileSync(join(work, 'stray'), '');
    const del = await push(work, '--delete', 'gone');
    expect(del.code).toBe(0);
    expect(del.out).not.toContain('pr:check —');
    expect(remoteHead(remote, 'gone')).toBeNull();
  }, 60_000);
});
