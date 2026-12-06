/**
 * Committed gate locks (ADR-0586): `<scenario>/package-lock.json`, written by
 * real npm from `<scenario>/package.json` (in the dir:
 * `npx -y npm@11.17.0 install --package-lock-only --ignore-scripts --no-audit --no-fund`,
 * plus `--force` where npm refuses a wasm32 direct dependency on the host: `nocoi-vite8`).
 * Lock mode: a test seeds the lock into its project, so the lane installs with zero
 * registry metadata. Live (nightly): no lock — fresh resolution, as the user
 * gets it. A lock changes only in a PR that needs it.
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
