/**
 * Committed gate locks (ADR-0586): `<scenario>/package-lock.json`, written by
 * real npm from `<scenario>/package.json` (in the dir:
 * `npx -y npm@11.17.0 install --package-lock-only --ignore-scripts --no-audit --no-fund`,
 * plus `--force` where npm refuses a wasm32 direct dependency on the host: `nocoi-vite8`).
 * A test seeds the lock into its project so the lane installs with zero
 * registry metadata. A lock changes only in a PR that needs it.
 */
import { readFileSync } from 'node:fs';

export function registryLock(scenario: string): string {
  return readFileSync(new URL(`./${scenario}/package-lock.json`, import.meta.url), 'utf8');
}
