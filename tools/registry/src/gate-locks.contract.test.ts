/**
 * Gate locks vs the allowlist (ADR-0586 §Allowlist): a lock naming a shadow trigger is
 * rifty-written in its lane's tier — replay then reads no packument and rewrites nothing —
 * unless an allowlist entry declares it as an npm-lock subject.
 */
import { relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Lockfile } from '../../../packages/npm-client/src/index.ts';
import { reprojectShadowLockfile } from '../../../packages/npm-client/src/internal/index.ts';
import { lockTier } from '../../../tests/registry-locks/locks.ts';
import { internalsShims } from '../../shadow-registry/src/index.ts';
import { builtinShadowSubstitutionCatalog } from '../../shadow-registry/src/internal/index.ts';
import { lockText, locksUnder } from './lock-tarballs.ts';
import { LANE_LOCK_ROOTS, REPO_ROOT, readAllowlistEntries } from './registry-mode.ts';

/** Installed names whose replay under an npm lock reads a packument: substitution triggers, companion owners. */
const TRIGGERS = new Set([
  ...builtinShadowSubstitutionCatalog.recipes.map((recipe) => recipe.trigger.name),
  ...Object.entries(internalsShims)
    .filter(([, shim]) => (shim.companions?.length ?? 0) > 0)
    .map(([name]) => name),
]);

const locks = LANE_LOCK_ROOTS.flatMap(locksUnder).map((file) => ({
  file: relative(REPO_ROOT, file),
  lock: JSON.parse(lockText(file)) as Lockfile & { rifty?: unknown },
}));
const triggersOf = (lock: Lockfile) =>
  Object.keys(lock.packages).filter((key) =>
    TRIGGERS.has(key.slice(key.lastIndexOf('node_modules/') + 13)),
  );
const declaredNpmLocks = new Set(
  [...readAllowlistEntries().values()].flatMap((entry) => entry.locks),
);

describe('gate locks with a shadow trigger Contract (ADR-0586 §Allowlist)', () => {
  it('the trigger set is the catalog’s (no silent empty)', () => {
    expect([...TRIGGERS].sort()).toEqual(['esbuild', 'lightningcss', 'rollup', 'sass-embedded']);
  });

  it('every npm-written lock naming a trigger is an allowlist entry’s declared subject, and only those', () => {
    const npmWithTrigger = locks
      .filter(({ lock }) => lock.rifty === undefined && triggersOf(lock).length > 0)
      .map(({ file }) => file);
    expect(npmWithTrigger.sort()).toEqual([...declaredNpmLocks].sort());
  });

  const registryLocks = locks.filter(
    ({ file, lock }) => file.startsWith('tests/registry-locks/') && lock.rifty !== undefined,
  );
  it.each(registryLocks.map(({ file, lock }) => [file, lock] as const))(
    '%s: already the projection of its lane’s tier (replay rewrites nothing)',
    (file, lock) => {
      const scenario = file.split('/')[2]!;
      const { replacements } = reprojectShadowLockfile(lock, lockTier(scenario));
      expect(
        replacements.map((replacement) => replacement.installPath),
        `regenerate: pnpm exec tsx tests/registry-locks/write-locks.ts ${scenario}`,
      ).toEqual([]);
    },
  );
});
