/**
 * Stale-lock guard for the packed isolate-host consumer (ADR-0586): its gate lock pins exactly the
 * packed package's registry dependencies. A range changed without regenerating the scenario is red
 * here, naming the lock and the refresh command, before any install could ask the registry.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { REPO_ROOT } from './registry-mode.ts';

const SCENARIO = 'tests/registry-locks/isolate-host-consumer';
const read = (path: string) => JSON.parse(readFileSync(join(REPO_ROOT, path), 'utf8'));

it('the isolate-host consumer lock pins the packed package’s own registry dependencies', () => {
  const packed: Record<string, string> = read('packages/isolate-host/package.json').dependencies;
  const registryDeps = Object.fromEntries(
    Object.entries(packed).filter(([, range]) => !/^(workspace|file|link):/.test(range)),
  );
  const refresh = `${SCENARIO}/package-lock.json is stale: copy packages/isolate-host/package.json's registry dependencies into ${SCENARIO}/package.json, then in ${SCENARIO}: npx -y npm@11.17.0 install --package-lock-only --ignore-scripts --no-audit --no-fund`;
  expect(read(`${SCENARIO}/package.json`).dependencies, refresh).toEqual(registryDeps);
  expect(read(`${SCENARIO}/package-lock.json`).packages[''].dependencies, refresh).toEqual(
    registryDeps,
  );
});
