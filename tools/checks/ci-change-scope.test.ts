import { execFile, execFileSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { NODE_CLI_EVAL_ORACLE_VERSION } from '../node-parity-runner/src/node-cli-eval.ts';
import {
  changedPathsBetween,
  isDocumentationOnlyPath,
  queueProof,
  requiresHeavyCi,
} from './ci-change-scope.mjs';
// @ts-expect-error plain .mjs module without type declarations
import { QUEUE_PROOF_JOBS } from './ci-gate.mjs';
// @ts-expect-error plain .mjs module without type declarations
import { STAGES } from './pr-check.mjs';

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

function commit(cwd: string, message: string): string {
  git(cwd, 'add', '.');
  git(cwd, '-c', 'user.name=Rifty', '-c', 'user.email=rifty@example.test', 'commit', '-m', message);
  return git(cwd, 'rev-parse', 'HEAD');
}

function jobBlock(workflow: string, job: string): string {
  const marker = `  ${job}:\n`;
  const start = workflow.indexOf(marker);
  expect(start, `${job} job`).toBeGreaterThanOrEqual(0);
  const rest = workflow.slice(start + marker.length);
  const nextJob = rest.search(/^ {2}[a-z][a-z0-9-]*:\n/mu);
  return nextJob === -1 ? rest : rest.slice(0, nextJob);
}

function nodeVersions(job: string): string[] {
  return Array.from(
    job.matchAll(/^\s+node-version:\s+([^#\s]+)(?:\s+#.*)?$/gmu),
    (match) => match[1] ?? '',
  );
}

describe('CI change scope', () => {
  it('allows only explicit documentation paths to skip heavy tests', () => {
    for (const path of [
      'docs/backlog/net/server-address-full-shape.md',
      'docs/landing/handoff/Rifty.dc.html',
      'README.md',
      'packages/runtime-js/CHANGELOG.md',
      'packages/runtime-js/changes/vm-offsets.md',
      'tools/shadow-registry/changes/vm-offsets.md',
      'examples/vite-like-dev/changes/vm-offsets.md',
      'changes/vm-offsets.md',
      'packages/vfs/LICENSE',
      'AGENTS.md',
      'CLAUDE.md',
      '.agents/skills/rifty-refine/SKILL.md',
      '.agents/skills/rifty-to-backlog/SKILL.md',
    ]) {
      expect(isDocumentationOnlyPath(path), path).toBe(true);
    }

    for (const path of [
      '.github/workflows/ci.yml',
      'pnpm-lock.yaml',
      'packages/runtime-js/src/index.ts',
      'packages/runtime-js/src/content.md',
      'packages/runtime-js/src/changes/notes.md',
      'packages/runtime-js/changes/vm-offsets.ts',
      'packages/runtime-js/changes/nested/x.md',
      'changes/codex/foo.md',
      'tests/changes/x.md',
      'tests/e2e/m0-boot.spec.ts',
    ]) {
      expect(isDocumentationOnlyPath(path), path).toBe(false);
    }

    expect(requiresHeavyCi(['docs/ROADMAP.md', 'packages/vfs/README.md'])).toBe(false);
    expect(requiresHeavyCi(['docs/ROADMAP.md', 'packages/vfs/changes/x.md', 'changes/x.md'])).toBe(
      false,
    );
    expect(requiresHeavyCi(['docs/ROADMAP.md', 'packages/vfs/src/index.ts'])).toBe(true);
    expect(requiresHeavyCi([])).toBe(true);
  });

  it('treats a source-to-docs rename as code-affecting', () => {
    const root = mkdtempSync(join(tmpdir(), 'rifty-ci-scope-'));
    try {
      git(root, 'init', '-b', 'main');
      mkdirSync(join(root, 'packages/runtime-js/src'), { recursive: true });
      mkdirSync(join(root, 'docs/reference'), { recursive: true });
      writeFileSync(join(root, 'packages/runtime-js/src/old.ts'), 'export {};\n');
      const base = commit(root, 'base');

      renameSync(join(root, 'packages/runtime-js/src/old.ts'), join(root, 'docs/reference/old.md'));
      const head = commit(root, 'move source into docs');

      const paths = changedPathsBetween(base, head, root);
      expect(paths).toEqual(['docs/reference/old.md', 'packages/runtime-js/src/old.ts']);
      expect(requiresHeavyCi(paths)).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('uses the merge base so unrelated base-branch code does not taint a docs PR', () => {
    const root = mkdtempSync(join(tmpdir(), 'rifty-ci-scope-'));
    try {
      git(root, 'init', '-b', 'main');
      mkdirSync(join(root, 'docs'), { recursive: true });
      mkdirSync(join(root, 'packages/vfs/src'), { recursive: true });
      writeFileSync(join(root, 'docs/README.md'), 'base\n');
      writeFileSync(join(root, 'packages/vfs/src/index.ts'), 'export {};\n');
      commit(root, 'base');

      git(root, 'switch', '--quiet', '-c', 'docs-pr');
      writeFileSync(join(root, 'docs/README.md'), 'docs change\n');
      const docsHead = commit(root, 'docs');

      git(root, 'switch', '--quiet', 'main');
      writeFileSync(join(root, 'packages/vfs/src/index.ts'), 'export const changed = true;\n');
      const mainHead = commit(root, 'unrelated code on main');

      const paths = changedPathsBetween(mainHead, docsHead, root);
      expect(paths).toEqual(['docs/README.md']);
      expect(requiresHeavyCi(paths)).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('gates every heavy matrix behind the classifier and reduces to one stable check', () => {
    const workflow = readFileSync('.github/workflows/ci.yml', 'utf8');
    const packageJson = JSON.parse(readFileSync('package.json', 'utf8')) as {
      scripts: Record<string, string>;
    };
    expect(workflow).toContain('merge_group:');
    expect(workflow).not.toContain('paths-ignore:');
    expect(workflow).toContain('permissions:\n  contents: read');

    const scope = jobBlock(workflow, 'change-scope');
    expect(scope).toContain('fetch-depth: 0');
    expect(scope).toContain('node tools/checks/ci-change-scope.mjs');

    const lint = jobBlock(workflow, 'lint-and-typecheck');
    // The job runs the pr:check stages: its lanes are STAGES (pr-check.test.ts pins the steps).
    expect(lint).toContain('pnpm pr:check --stage static');
    expect(lint).not.toContain('pnpm pr:check --stage build');
    // One of the pair runs the static stage on every event, docs-only too (PR #443's lock leak
    // still meets the lockfile guard): the PR/push job, or on a merge_group candidate its sibling
    // with the same steps by anchor (ADR-0323 correction 2026-12-07).
    expect(lint).toContain("    if: github.event_name != 'merge_group'\n");
    expect(lint).toContain('    steps: &static-steps\n');
    const queueStatic = jobBlock(workflow, 'static-queue');
    expect(queueStatic.trimEnd().split('\n')).toEqual([
      "    if: github.event_name == 'merge_group'",
      '    runs-on: ubuntu-24.04',
      '    steps: *static-steps',
    ]);
    const build = jobBlock(workflow, 'build');
    expect(build).toContain('pnpm pr:check --stage build');
    expect(build).not.toMatch(/^ {4}(if|needs):/mu); // beside the static stage, every event
    for (const lane of [
      'check:compat-drift',
      'check:lockfile-registry',
      'check:internal-hosts',
      'test:docs-contract',
    ]) {
      expect(STAGES.static, lane).toContain(lane);
    }
    expect(STAGES.build).toContain('check:es-floor');
    for (const contract of [
      'apps/playground/src/App.test.ts',
      'packages/service-worker/tests/preview-routing-docs.test.ts',
      'packages/ts-language-service/src/hard-ceil-source.test.ts',
      'tools/checks/esbuild-compat-matrix.test.ts',
      'tests/integration/landing-static.test.ts',
      'tests/integration/prod-npm-registry-proxy.test.ts',
    ]) {
      expect(packageJson.scripts['test:docs-contract'], contract).toContain(contract);
    }

    // No ready_for_review: the ready mark would repeat the head's run, same lanes (ADR-0588).
    expect(workflow).toContain('pull_request:\n    types: [opened, synchronize, reopened]\n');
    expect(workflow).toContain('merge_group:\n    types: [checks_requested]');
    expect(workflow).toContain('push:\n    branches: [main]');
    expect(scope).toContain('permissions:\n      contents: read\n      actions: read');
    expect(scope).toContain('proof: ${{ steps.classify.outputs.proof }}');
    expect(scope).toContain(
      'BASE_SHA: ${{ github.event.pull_request.base.sha || github.event.merge_group.base_sha }}',
    );
    expect(scope).toContain(
      'HEAD_SHA: ${{ github.event.pull_request.head.sha || github.event.merge_group.head_sha || github.sha }}',
    );
    // A bare `needs.*` condition implies success() and silently skips the heavy suite when
    // change-scope dies; !cancelled() + != 'false' fails open to the full gate (ADR-0323 §2,
    // fault class false-fallback); a dead change-scope's empty `proof` runs them too. A
    // non-green static stage withholds them (correction 2026-12-06): the gate reads red.
    // Lanes by event (ADR-0588): node on every PR run and candidate; browser never on a PR;
    // both skip on a push the queue proved.
    // merge_group: the static stage runs beside them, the skipped PR job is a go (2026-12-07).
    const waited =
      "(needs.lint-and-typecheck.result == 'success' || github.event_name == 'merge_group' && needs.lint-and-typecheck.result == 'skipped')";
    const common = `if: \${{ !cancelled() && ${waited} && needs.change-scope.outputs.code != 'false'`;
    const browser =
      "github.event_name != 'pull_request' && needs.change-scope.outputs.proof == '' }}";
    expect(jobBlock(workflow, 'unit-and-conformance')).toContain(
      `${common} && needs.change-scope.outputs.proof == '' }}`,
    );
    for (const job of [
      'e2e-chromium',
      'browser-unit-chromium',
      'no-coi-chromium',
      'browser-floor-chromium',
    ]) {
      const block = jobBlock(workflow, job);
      expect(block, job).toContain('needs: [change-scope, lint-and-typecheck]');
      expect(block, job).toContain(`${common} && ${browser}`);
    }
    expect(jobBlock(workflow, 'unit-and-conformance')).toContain(
      'needs: [change-scope, lint-and-typecheck]',
    );
    expect(workflow).not.toMatch(/pull_request\.draft|bounce/u); // the draft state decides no lane
    // ready-push.yml: a push after the ready mark returns the PR to draft, so an unreviewed
    // head cannot be enqueued (a draft cannot be).
    const readyPush = readFileSync('.github/workflows/ready-push.yml', 'utf8');
    expect(readyPush).toContain('  pull_request:\n    types: [opened, synchronize]');
    expect(readyPush).toContain('if: ${{ !github.event.pull_request.draft }}');
    expect(readyPush).toContain('contents: write\n  pull-requests: write'); // conversion needs both
    expect(readyPush).not.toMatch(/uses:|checkout/); // the write token never meets PR code
    expect(readyPush).toContain('gh pr ready --undo');
    // The playground-dist consumer also waits on a green build (correction 2026-12-06b);
    // only a run with browser lanes uploads it.
    const deploy = jobBlock(workflow, 'e2e-deploy');
    expect(deploy).toContain('needs: [change-scope, lint-and-typecheck, build]');
    expect(deploy).toContain(
      `if: \${{ !cancelled() && ${waited} && needs.build.result == 'success' && needs.change-scope.outputs.code != 'false' && ${browser}`,
    );
    expect(jobBlock(workflow, 'build')).toContain(
      "- if: ${{ github.event_name != 'pull_request' }}\n        uses: actions/upload-artifact@v4",
    );

    const gate = jobBlock(workflow, 'ci-gate');
    expect(gate).toContain('name: CI gate');
    expect(gate).toContain('if: ${{ !cancelled() }}');
    // Cancel group only for PRs; push/merge_group runs get their own group.
    expect(workflow).toContain(
      "group: ci-${{ github.event_name == 'pull_request' && format('pr-{0}', github.event.pull_request.number) || format('run-{0}', github.run_id) }}\n  cancel-in-progress: true",
    );
    expect(gate).toContain('node tools/checks/ci-gate.mjs');
    expect(gate).toContain('EVENT: ${{ github.event_name }}');
    expect(gate).toContain('PROOF: ${{ needs.change-scope.outputs.proof }}');
    for (const light of ['change-scope', 'build']) {
      expect(jobBlock(workflow, light), light).not.toMatch(/^ {4}if:/mu);
    }
    for (const dependency of [
      'change-scope',
      'lint-and-typecheck',
      'static-queue',
      'build',
      'unit-and-conformance',
      'e2e-chromium',
      'e2e-deploy',
      'browser-unit-chromium',
      'no-coi-chromium',
      'browser-floor-chromium',
    ]) {
      expect(gate, dependency).toContain(`- ${dependency}`);
    }
    // a push's queue proof reads exactly the gate's dependencies (a lane added to one is in both)
    const needs = [...gate.matchAll(/^ {6}- ([a-z0-9-]+)$/gmu)].map((m) => m[1]);
    expect(
      [...QUEUE_PROOF_JOBS.light, ...QUEUE_PROOF_JOBS.skipped, ...QUEUE_PROOF_JOBS.heavy].sort(),
    ).toEqual([...needs.filter((n) => n !== 'change-scope'), 'CI gate'].sort());
  });
});

const SCRIPT = join(process.cwd(), 'tools/checks/ci-change-scope.mjs');
function scope(cwd: string, args: string[], env: Record<string, string> = {}): string {
  return execFileSync('node', [SCRIPT, ...args], {
    cwd,
    encoding: 'utf8',
    env: { PATH: process.env.PATH ?? '', ...env },
    stdio: ['ignore', 'pipe', 'ignore'],
  });
}

describe('CI change scope: merge queue (ADR-0588)', () => {
  it('classifies a candidate by its diff against the queue base; fails closed without one', () => {
    const root = mkdtempSync(join(tmpdir(), 'rifty-ci-scope-'));
    try {
      git(root, 'init', '-b', 'main');
      mkdirSync(join(root, 'docs'), { recursive: true });
      mkdirSync(join(root, 'packages/vfs/src'), { recursive: true });
      writeFileSync(join(root, 'docs/README.md'), 'base\n');
      writeFileSync(join(root, 'packages/vfs/src/index.ts'), 'export {};\n');
      const base = commit(root, 'base');
      writeFileSync(join(root, 'docs/README.md'), 'docs candidate\n');
      const docs = commit(root, 'docs candidate');
      writeFileSync(join(root, 'packages/vfs/src/index.ts'), 'export const x = 1;\n');
      const code = commit(root, 'code candidate');

      expect(scope(root, ['merge_group', base, docs])).toBe('code=false\nproof=\n');
      expect(scope(root, ['merge_group', docs, code])).toBe('code=true\nproof=\n');
      expect(scope(root, ['merge_group', '', code])).toBe('code=true\nproof=\n');
      expect(scope(root, ['merge_group', 'f'.repeat(40), docs])).toBe('code=true\nproof=\n');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('gives a push the full gate when its proof cannot be read', () => {
    const sha = 'a'.repeat(40);
    expect(scope(process.cwd(), ['push', '', sha])).toBe('code=true\nproof=\n');
    // an API that answers nothing (closed port): unreadable, full gate
    expect(
      scope(process.cwd(), ['push', '', sha], {
        GITHUB_API_URL: 'http://127.0.0.1:9',
        GITHUB_REPOSITORY: 'o/r',
        GITHUB_TOKEN: 't',
        GITHUB_WORKFLOW_REF: 'o/r/.github/workflows/ci.yml@refs/heads/main',
      }),
    ).toBe('code=true\nproof=\n');
  });

  const SHA = 'c'.repeat(40);
  const PATH = '.github/workflows/ci.yml';
  type Job = { name: string; conclusion: string | null };
  const green: Job[] = [
    { name: 'Change scope', conclusion: 'success' },
    { name: 'lint-and-typecheck', conclusion: 'skipped' },
    { name: 'static-queue', conclusion: 'success' },
    { name: 'build', conclusion: 'success' },
    { name: 'unit-and-conformance (run, 1, 2)', conclusion: 'success' },
    { name: 'unit-and-conformance (parity)', conclusion: 'success' },
    { name: 'e2e-chromium (heavy, 1, 2)', conclusion: 'success' },
    { name: 'e2e-chromium (packed)', conclusion: 'success' },
    { name: 'e2e-deploy', conclusion: 'success' },
    { name: 'browser-unit-chromium (1)', conclusion: 'success' },
    { name: 'no-coi-chromium (1)', conclusion: 'success' },
    { name: 'browser-floor-chromium', conclusion: 'success' },
    { name: 'CI gate', conclusion: 'success' },
  ];
  const heavy = (j: Job) => (QUEUE_PROOF_JOBS.heavy as string[]).some((h) => j.name.startsWith(h));
  const run = { id: 7, event: 'merge_group', head_sha: SHA, path: PATH };
  const prove = (runs: unknown[], jobs: Job[]) =>
    queueProof(runs, async () => jobs, SHA, PATH) as Promise<{ run: number | null; why: string[] }>;

  it('proves a push by a green merge_group run at the same SHA, every lane green', async () => {
    expect((await prove([run], green)).run).toBe(7);
  });

  it('proves a push by a green docs-only candidate: every node and browser lane skipped', async () => {
    const docs = green.map((j) => (heavy(j) ? { ...j, conclusion: 'skipped' } : j));
    expect((await prove([run], docs)).run).toBe(7);
  });

  it('finds no proof in another event, SHA or workflow, or a run with a lane not green', async () => {
    for (const other of [
      { ...run, event: 'pull_request' },
      { ...run, event: 'push' },
      { ...run, head_sha: 'd'.repeat(40) },
      { ...run, path: '.github/workflows/nightly.yml' },
    ])
      expect((await prove([other], green)).run, JSON.stringify(other)).toBeNull();
    expect((await prove([], green)).why).toEqual([`no merge_group run of ${PATH} at ${SHA}`]);
    // every proof job: failed, cancelled, skipped, missing → no proof; one matrix child is enough;
    // the PR-run static job on a candidate: any conclusion but skipped → no proof
    for (const [i, j] of green.entries()) {
      if (j.name === 'Change scope') continue;
      const off = (QUEUE_PROOF_JOBS.skipped as string[]).includes(j.name) ? 'success' : 'skipped';
      for (const conclusion of ['failure', 'cancelled', off, null]) {
        const jobs = green.map((x, k) => (k === i ? { ...x, conclusion } : x));
        expect((await prove([run], jobs)).run, `${j.name} ${conclusion}`).toBeNull();
      }
      expect(
        (
          await prove(
            [run],
            green.filter((_, k) => k !== i),
          )
        ).run,
        `${j.name} missing`,
      ).toBe(
        // a lane with two matrix children keeps one
        green.filter((x) => x.name.split(' (')[0] === j.name.split(' (')[0]).length > 1 ? 7 : null,
      );
    }
    // lanes half skipped: neither the full gate nor a docs-only candidate
    const half = green.map((j) =>
      j.name.startsWith('e2e-') ? { ...j, conclusion: 'skipped' } : j,
    );
    expect((await prove([run], half)).run).toBeNull();
  });

  // The live path: `main` reads the runs API (a local HTTP server stands in for GitHub, the
  // external boundary) and prints the proof the gate rests on.
  async function pushScope(api: (path: string) => unknown): Promise<string> {
    const server = createServer((req, res) => {
      const body = api(req.url ?? '');
      res.writeHead(body === undefined ? 404 : 200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body ?? {}));
    });
    await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
    try {
      const { port } = server.address() as AddressInfo;
      return await new Promise((ok, fail) =>
        execFile(
          'node',
          [SCRIPT, 'push', '', SHA],
          {
            encoding: 'utf8',
            env: {
              PATH: process.env.PATH ?? '',
              GITHUB_API_URL: `http://127.0.0.1:${port}`,
              GITHUB_REPOSITORY: 'o/r',
              GITHUB_TOKEN: 't',
              GITHUB_WORKFLOW_REF: `o/r/${PATH}@refs/heads/main`,
            },
          },
          (error, stdout) => (error ? fail(error) : ok(stdout)),
        ),
      );
    } finally {
      server.close();
    }
  }
  const runsApi =
    (runs: unknown[], jobs: Job[], total = runs.length) =>
    (path: string) =>
      path === `/repos/o/r/actions/runs?event=merge_group&head_sha=${SHA}&per_page=100`
        ? { total_count: total, workflow_runs: runs }
        : path === '/repos/o/r/actions/runs/7/jobs?per_page=100'
          ? { total_count: jobs.length, jobs }
          : undefined;

  it('prints the proving run id on a push the queue proved (live API path)', async () => {
    expect(await pushScope(runsApi([run], green))).toBe('code=true\nproof=7\n');
  });

  it('prints no proof when the live API shows none, a red gate or a short page', async () => {
    expect(await pushScope(runsApi([], green))).toBe('code=true\nproof=\n');
    const red = green.map((j) => (j.name === 'CI gate' ? { ...j, conclusion: 'failure' } : j));
    expect(await pushScope(runsApi([run], red))).toBe('code=true\nproof=\n');
    expect(await pushScope(runsApi([{ ...run, path: `${PATH}@refs/heads/main` }], green))).toBe(
      'code=true\nproof=\n',
    );
    // more runs than one page served: unreadable, full gate
    expect(await pushScope(runsApi([run], green, 101))).toBe('code=true\nproof=\n');
  });

  it('takes the first proving run among several (a red attempt beside a green one)', async () => {
    const red = { ...run, id: 6 };
    const jobsOf = async (id: number) =>
      id === 6
        ? green.map((j) => (j.name === 'CI gate' ? { ...j, conclusion: 'failure' } : j))
        : green;
    const out = await queueProof([red, run], jobsOf, SHA, PATH);
    expect(out.run).toBe(7);
    expect(out.why).toEqual(['merge_group run 6: CI gate']);
  });
});

describe('CI Node CLI eval oracle', () => {
  it('pins every workflow Node to the frozen oracle patch: one Node everywhere', () => {
    const version = NODE_CLI_EVAL_ORACLE_VERSION.replace(/^v/u, '');
    const ci = readFileSync('.github/workflows/ci.yml', 'utf8');
    const crossBrowser = readFileSync('.github/workflows/ci-cross-browser.yml', 'utf8');

    for (const job of ['unit-and-conformance', 'e2e-chromium', 'e2e-deploy', 'build']) {
      expect(nodeVersions(jobBlock(ci, job)), job).toEqual([version]);
    }
    expect(nodeVersions(jobBlock(crossBrowser, 'e2e'))).toEqual([version]);
    for (const file of readdirSync('.github/workflows')) {
      const text = readFileSync(join('.github/workflows', file), 'utf8');
      const pins = nodeVersions(text);
      // a workflow without Node (ready-push.yml: gh only) pins none
      if (pins.length === 0) expect(text, file).not.toMatch(/setup-node|\bnode |\bpnpm /u);
      else expect(new Set(pins), file).toEqual(new Set([version]));
    }
    expect(readFileSync('netlify.toml', 'utf8')).toContain(`NODE_VERSION = "${version}"`);
  });
});

describe('Netlify previews', () => {
  it('build only for a ready, code-affecting PR; push deploys always', () => {
    const netlify = readFileSync('.github/workflows/netlify.yml', 'utf8');
    const scope = jobBlock(netlify, 'change-scope');
    expect(scope).toContain('!github.event.pull_request.draft');
    expect(scope).toContain('fetch-depth: 0');
    expect(scope).toContain('node tools/checks/ci-change-scope.mjs pull_request');
    for (const job of ['deploy-playground', 'deploy-landing']) {
      const block = jobBlock(netlify, job);
      expect(block, job).toContain('needs: change-scope');
      expect(block, job).toContain(
        "if: ${{ !cancelled() && (github.event_name == 'push' || needs.change-scope.outputs.code == 'true') }}",
      );
    }
  });
});
