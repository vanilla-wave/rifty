#!/usr/bin/env node
// A code push to a ready PR returns it to draft (ADR-0323 correction 2026-12-06c):
// review rounds run static + node; the browser lanes run once, on the candidate.
// One decision from the `synchronize` payload, shared by ci.yml (withholds that run's
// browser lanes) and ready-push.yml (converts the PR, comments). Kept ready only when
// git proves the push adds no code: every first-parent commit since `before` is
// docs-only (ci-change-scope.mjs) or a conflict-free merge of a base-branch commit
// whose tree is git's own merge result, AND `before` carries a green `CI gate`
// (induction: a superseded code push leaves its head without one, so the next
// docs push cannot carry it ready). Anything else bounces, unreadable included.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { isDocumentationOnlyPath } from './ci-change-scope.mjs';

function git(cwd, args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }).trim();
}

/** Exit 1 = no; any other failure (unknown object) throws. */
function gitYes(cwd, args) {
  try {
    execFileSync('git', args, { cwd, stdio: 'ignore' });
    return true;
  } catch (error) {
    if (error && typeof error === 'object' && 'status' in error && error.status === 1) return false;
    throw error;
  }
}

const bounce = (reason) => ({ bounce: true, reason });

/** Latest `CI gate` conclusions on `sha` from the github-actions app (the ruleset's check). */
function gateOf(sha) {
  const path = `repos/${process.env.GITHUB_REPOSITORY}/commits/${sha}/check-runs?check_name=CI%20gate&app_id=15368&filter=latest`;
  return execFileSync('gh', ['api', path, '--jq', '[.check_runs[].conclusion] | join(",")'], {
    encoding: 'utf8',
  }).trim();
}

/**
 * @param {{ before: string, after: string, base: string, cwd?: string, gateOf?: (sha: string) => string }} push
 * @returns {{ bounce: boolean, reason: string }}
 */
export function classifyPush({ before, after, base, cwd = process.cwd(), gateOf: gate = gateOf }) {
  const head = git(cwd, ['rev-parse', '--verify', `${after}^{commit}`]);
  const from = git(cwd, ['rev-parse', '--verify', `${before}^{commit}`]);
  if (!gitYes(cwd, ['merge-base', '--is-ancestor', from, head]))
    return bounce(`${from} is not an ancestor of ${head} (force push or rebase)`);
  const chain = git(cwd, ['rev-list', '--first-parent', '--reverse', `${from}..${head}`])
    .split('\n')
    .filter(Boolean);
  if (chain.length === 0) return bounce('no new commit since the previous head');
  let expectedParent = from;
  for (const commit of chain) {
    const [, ...parents] = git(cwd, ['rev-list', '--parents', '-n', '1', commit]).split(' ');
    if (parents[0] !== expectedParent)
      return bounce(`${commit} does not continue ${expectedParent} on the first parent`);
    expectedParent = commit;
    if (parents.length === 1) {
      const paths = git(cwd, ['diff', '--name-only', '--no-renames', '-z', parents[0], commit])
        .split('\0')
        .filter(Boolean);
      const code = paths.find((path) => !isDocumentationOnlyPath(path));
      if (code !== undefined) return bounce(`${commit} changes ${code}`);
      continue;
    }
    if (parents.length !== 2) return bounce(`${commit} merges ${parents.length} parents`);
    if (!gitYes(cwd, ['merge-base', '--is-ancestor', parents[1], base]))
      return bounce(`merge ${commit} brings ${parents[1]}, not on the base branch`);
    let merged;
    try {
      merged = git(cwd, ['merge-tree', '--write-tree', '--no-messages', parents[0], parents[1]]);
    } catch {
      return bounce(`merge ${commit} has conflicts`);
    }
    if (merged !== git(cwd, ['rev-parse', `${commit}^{tree}`]))
      return bounce(`merge ${commit} differs from git's own merge result`);
  }
  const previous = gate(from);
  if (previous !== 'success')
    return bounce(
      `previous head ${from} has no green CI gate ('${previous}'): a push it superseded may have changed code`,
    );
  return {
    bounce: false,
    reason: 'docs-only commits or clean merges of the base branch on a green head',
  };
}

function main() {
  const [eventName, action, draft, before, after, base] = process.argv.slice(2);
  let result;
  if (!['pull_request', 'pull_request_target'].includes(eventName) || action !== 'synchronize')
    result = { bounce: false, reason: `${eventName}/${action}: not a push to a PR` };
  else if (draft === 'true') result = { bounce: false, reason: 'the PR is a draft' };
  else {
    try {
      result = classifyPush({ before, after, base });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      result = bounce(`push unreadable, fail toward draft (${message.split('\n')[0]})`);
    }
  }
  process.stdout.write(`bounce=${result.bounce}\n`);
  process.stderr.write(
    `ready push ${result.bounce ? 'bounces to draft' : 'stays'}: ${result.reason}\n`,
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
