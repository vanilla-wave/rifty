#!/usr/bin/env node
/**
 * `prepare`: point git at the versioned hooks (`.githooks`, AGENTS.md DoD). The relative
 * path resolves per worktree, and the setting lives in the shared repo config, so one
 * install covers every worktree. Not this repo's own work tree (a tarball, an extracted
 * archive inside another repo, no git) → nothing to wire; says so.
 */
import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';

const git = (/** @type {string[]} */ ...args) =>
  execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();

let top = null;
try {
  top = realpathSync(git('rev-parse', '--show-toplevel'));
} catch {}
if (top !== realpathSync(process.cwd())) {
  console.log('git-hooks: not the root of a rifty git work tree; pre-push hook not wired');
} else if (git('config', '--default', '', '--get', 'core.hooksPath') !== '.githooks') {
  git('config', 'core.hooksPath', '.githooks');
  console.log('git-hooks: core.hooksPath = .githooks (pre-push runs `pnpm pr:check` static stage)');
}
