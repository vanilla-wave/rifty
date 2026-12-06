import { execFileSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { NODE_CLI_EVAL_ORACLE_VERSION } from '../node-parity-runner/src/node-cli-eval.ts';
import {
  changedPathsBetween,
  isDocumentationOnlyPath,
  requiresHeavyCi,
} from './ci-change-scope.mjs';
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
    // Unconditional jobs: a docs-only PR (PR #443's lock leak) still runs the lockfile guard.
    expect(lint).not.toMatch(/^ {4}if:/mu);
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

    expect(workflow).toContain('types: [opened, synchronize, reopened, ready_for_review]');
    for (const job of [
      'unit-and-conformance',
      'e2e-chromium',
      'browser-unit-chromium',
      'no-coi-chromium',
    ]) {
      const block = jobBlock(workflow, job);
      expect(block, job).toContain('needs: [change-scope, lint-and-typecheck]');
      // A bare `needs.*` condition implies success() and silently skips the
      // heavy suite when change-scope dies; !cancelled() + != 'false' fails
      // open to the full gate (ADR-0323 §2, fault class false-fallback).
      // A non-green static stage withholds them (correction 2026-12-06): the
      // gate then reads red, never cancelled.
      // Review rounds run static + node: the node lane runs on drafts; drafts and
      // a push to a ready PR withhold the browser lanes; push/merge_group carry
      // no PR payload, so `!...draft` is true there and bounce is false
      // (ADR-0323 corrections 2026-11-24, 2026-12-06c).
      const common =
        "if: ${{ !cancelled() && needs.lint-and-typecheck.result == 'success' && needs.change-scope.outputs.code != 'false'";
      expect(block, job).toContain(
        job === 'unit-and-conformance'
          ? `${common} }}`
          : `${common} && !github.event.pull_request.draft && needs.change-scope.outputs.bounce != 'true' }}`,
      );
    }
    // Same payload test as ready-push.yml: every push to a ready PR, or a PR opened
    // ready, is a review round.
    const bounce =
      "${{ !github.event.pull_request.draft && (github.event.action == 'opened' || github.event.action == 'synchronize') }}";
    expect(scope).toContain(`bounce: ${bounce}`);
    const readyPush = readFileSync('.github/workflows/ready-push.yml', 'utf8');
    expect(readyPush).toContain('  pull_request:\n    types: [opened, synchronize]');
    expect(readyPush).toContain('if: ${{ !github.event.pull_request.draft }}');
    expect(readyPush).toContain('contents: write\n  pull-requests: write'); // conversion needs both
    expect(readyPush).not.toMatch(/uses:|checkout/); // the write token never meets PR code
    expect(readyPush).toContain('gh pr ready --undo');
    // The playground-dist consumer also waits on a green build (correction 2026-12-06b);
    // a round withholds it with the other browser lanes, and the build its upload.
    const deploy = jobBlock(workflow, 'e2e-deploy');
    expect(deploy).toContain('needs: [change-scope, lint-and-typecheck, build]');
    expect(deploy).toContain(
      "if: ${{ !cancelled() && needs.lint-and-typecheck.result == 'success' && needs.build.result == 'success' && needs.change-scope.outputs.code != 'false' && !github.event.pull_request.draft && needs.change-scope.outputs.bounce != 'true' }}",
    );
    expect(jobBlock(workflow, 'build')).toContain(
      "- if: ${{ !github.event.pull_request.draft && github.event.action != 'opened' && github.event.action != 'synchronize' }}\n        uses: actions/upload-artifact@v4",
    );

    const gate = jobBlock(workflow, 'ci-gate');
    expect(gate).toContain('name: CI gate');
    expect(gate).toContain('if: ${{ !cancelled() }}');
    // Cancel group only for PRs; push/merge_group runs get their own group.
    expect(workflow).toContain(
      "group: ci-${{ github.event_name == 'pull_request' && format('pr-{0}', github.event.pull_request.number) || format('run-{0}', github.run_id) }}\n  cancel-in-progress: true",
    );
    expect(gate).toContain('node tools/checks/ci-gate.mjs');
    expect(gate).toContain('DRAFT: ${{ github.event.pull_request.draft }}');
    expect(gate).toContain('BOUNCE: ${{ needs.change-scope.outputs.bounce }}');
    for (const light of ['change-scope', 'lint-and-typecheck', 'build']) {
      expect(jobBlock(workflow, light), light).not.toMatch(/^ {4}if:/mu);
    }
    for (const dependency of [
      'change-scope',
      'lint-and-typecheck',
      'build',
      'unit-and-conformance',
      'e2e-chromium',
      'e2e-deploy',
      'browser-unit-chromium',
      'no-coi-chromium',
    ]) {
      expect(gate, dependency).toContain(`- ${dependency}`);
    }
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
