/**
 * Committed gate locks (ADR-0586): `<scenario>/package-lock.json` for `<scenario>/package.json`.
 * Every lock starts as real npm's (in the dir: `npx -y npm@11.17.0 install --package-lock-only
 * --ignore-scripts --no-audit --no-fund`). A tree with a shadow trigger (esbuild, lightningcss,
 * sass-embedded; rollup's companion) is then replayed by rifty (`write-locks.ts`) in its lane's
 * tier — the prefix: `bu-`/`e2e-` COI, `nocoi-` no-COI — so replay reads no packument and
 * rewrites nothing. Refresh = a deliberate bump: both steps again, the tree diff reviewed as a
 * behaviour change. Lock mode: a test seeds the lock into its project, so the lane installs with zero
 * registry metadata. Live (nightly): no lock — fresh resolution, as the user gets it. A lock
 * changes only in a PR that needs it.
 */
import { readFileSync } from 'node:fs';

/**
 * The scenario's lock when `RIFTY_REGISTRY=lock`, else `undefined`: seed nothing. A rifty-written
 * lock (it records shadow substitutions) must be of the seeding lane's tier (`RIFTY_LANE_TIER`,
 * declared by the lane's config): one of the other tier is rewritten on replay.
 */
export function registryLock(scenario: string): string | undefined {
  if (process.env.RIFTY_REGISTRY !== 'lock') return undefined;
  const lock = readFileSync(new URL(`./${scenario}/package-lock.json`, import.meta.url), 'utf8');
  const lane = process.env.RIFTY_LANE_TIER;
  if (
    (JSON.parse(lock) as { rifty?: unknown }).rifty !== undefined &&
    lockTier(scenario) !== lane
  ) {
    throw new Error(
      `${scenario} is a ${lockTier(scenario)} lock, seeded in a ${lane ?? 'tierless'} lane: write this lane's own (tests/registry-locks/write-locks.ts)`,
    );
  }
  return lock;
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
