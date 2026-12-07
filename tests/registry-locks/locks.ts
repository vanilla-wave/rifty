/**
 * Committed gate locks (ADR-0586): `<scenario>/package-lock.json` for `<scenario>/package.json`.
 * A tree with a shadow trigger (esbuild, lightningcss, sass-embedded; rollup's companion) is
 * written by rifty (`write-locks.ts`) in its lane's tier — the prefix: `bu-`/`e2e-` COI,
 * `nocoi-` no-COI — so replay reads no packument and rewrites nothing. Any other tree: written by
 * real npm (in the dir: `npx -y npm@11.17.0 install --package-lock-only --ignore-scripts --no-audit
 * --no-fund`). Lock mode: a test seeds the lock into its project, so the lane installs with zero
 * registry metadata. Live (nightly): no lock — fresh resolution, as the user gets it. A lock
 * changes only in a PR that needs it.
 */
import { readFileSync } from 'node:fs';

/** The scenario's lock when `RIFTY_REGISTRY=lock`, else `undefined`: seed nothing. */
export function registryLock(scenario: string): string | undefined {
  if (process.env.RIFTY_REGISTRY !== 'lock') return undefined;
  return readFileSync(new URL(`./${scenario}/package-lock.json`, import.meta.url), 'utf8');
}

/** `{ [path]: lock }` in lock mode, `{}` in live: spread into a project's files. */
export function registryLockFile(path: string, scenario: string): Record<string, string> {
  const lock = registryLock(scenario);
  return lock === undefined ? {} : { [path]: lock };
}

/** The runtime tier of the lane that seeds `scenario`, from its prefix. */
export function lockTier(scenario: string): 'coi' | 'no-coi' {
  if (scenario.startsWith('nocoi-')) return 'no-coi';
  if (scenario.startsWith('bu-') || scenario.startsWith('e2e-')) return 'coi';
  throw new Error(`${scenario}: no tier prefix (bu-, e2e-, nocoi-)`);
}
