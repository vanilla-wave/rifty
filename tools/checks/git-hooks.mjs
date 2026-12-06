#!/usr/bin/env node
/**
 * `prepare`: point git at the versioned hooks (`.githooks`, AGENTS.md DoD). The relative
 * path resolves per worktree, and the setting lives in the shared repo config, so one
 * install covers every worktree. Not this repo's own work tree (a tarball, an extracted
 * archive inside another repo, no git) → nothing to wire; says so. An unwritable config
 * (read-only sandbox, a lock another install holds) never fails the install: says why
 * and how to wire it by hand.
 */
import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';

const git = (/** @type {string[]} */ ...args) =>
  execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

let top = null;
try {
  top = realpathSync(git('rev-parse', '--show-toplevel'));
} catch {}
if (top !== realpathSync(process.cwd())) {
  console.log('git-hooks: not the root of a rifty git work tree; pre-push hook not wired');
} else if (git('config', '--default', '', '--get', 'core.hooksPath') !== '.githooks') {
  try {
    git('config', 'core.hooksPath', '.githooks');
    console.log(
      'git-hooks: core.hooksPath = .githooks (pre-push runs `pnpm pr:check` static stage)',
    );
  } catch (err) {
    const why = String(/** @type {{ stderr?: string }} */ (err).stderr ?? err).trim();
    console.log(
      `git-hooks: pre-push hook not wired: ${why}\n  wire it: git config core.hooksPath .githooks`,
    );
  }
}
