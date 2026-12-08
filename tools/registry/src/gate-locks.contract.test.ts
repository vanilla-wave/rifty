/**
 * Gate locks vs the allowlist (ADR-0586 §Allowlist): a lock naming a shadow trigger is
 * rifty-written in its lane's tier — replay then reads no packument and rewrites nothing —
 * unless an allowlist entry declares it as an npm-lock subject.
 */
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { Lockfile } from '../../../packages/npm-client/src/index.ts';
import { reprojectShadowLockfile } from '../../../packages/npm-client/src/internal/index.ts';
import { lockTier, registryLock } from '../../../tests/registry-locks/locks.ts';
import { writeLock } from '../../../tests/registry-locks/write-locks.ts';
import { internalsShims } from '../../shadow-registry/src/index.ts';
import { builtinShadowSubstitutionCatalog } from '../../shadow-registry/src/internal/index.ts';
import { collectLockTarballs, lockText, locksUnder, registryPath } from './lock-tarballs.ts';
import {
  LANE_LOCK_ROOTS,
  REPO_ROOT,
  readAllowlistEntries,
  registryUpstream,
} from './registry-mode.ts';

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

  it('every substitute a rifty lock records is a tarball lane start prefetches (its `packages` entry)', () => {
    const upstream = registryUpstream({});
    const prefetched = collectLockTarballs(LANE_LOCK_ROOTS, upstream);
    const unserved = locks.flatMap(({ file, lock }) => {
      const applied =
        (
          lock.rifty as {
            shadowSubstitutions?: { applied?: { acquisition?: Record<string, string> }[] };
          }
        )?.shadowSubstitutions?.applied ?? [];
      return applied
        .map((fact) => fact.acquisition)
        .filter((acquisition) => acquisition?.kind === 'registry')
        .filter((acquisition) => {
          const path = registryPath(acquisition!.resolved!, upstream);
          return path === undefined || prefetched.get(path)?.integrity !== acquisition!.integrity;
        })
        .map((acquisition) => `${file}: ${acquisition!.name}@${acquisition!.version}`);
    });
    expect(unserved).toEqual([]);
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

  it('the writer refuses a lock written for another package.json (a root it lacks would resolve live): nothing written', async () => {
    const dir = join(mkdtempSync(join(tmpdir(), 'write-locks-')), 'e2e-cowsay');
    cpSync(join(REPO_ROOT, 'tests/registry-locks/e2e-cowsay'), dir, { recursive: true });
    const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
    manifest.dependencies['is-number'] = '7.0.0';
    writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest));
    const lock = readFileSync(join(dir, 'package-lock.json'), 'utf8');
    await expect(writeLock(pathToFileURL(`${dir}/`))).rejects.toThrow(
      "e2e-cowsay: package-lock.json is not this package.json's — write npm's first (locks.ts), then this",
    );
    expect(readFileSync(join(dir, 'package-lock.json'), 'utf8')).toBe(lock);
  });

  describe('a lane seeds only rifty locks of its own tier', () => {
    const inLane = <T>(tier: string | undefined, run: () => T): T => {
      const saved = { mode: process.env.RIFTY_REGISTRY, tier: process.env.RIFTY_LANE_TIER };
      process.env.RIFTY_REGISTRY = 'lock';
      if (tier === undefined) Reflect.deleteProperty(process.env, 'RIFTY_LANE_TIER');
      else process.env.RIFTY_LANE_TIER = tier;
      try {
        return run();
      } finally {
        for (const [key, value] of [
          ['RIFTY_REGISTRY', saved.mode],
          ['RIFTY_LANE_TIER', saved.tier],
        ] as const) {
          if (value === undefined) Reflect.deleteProperty(process.env, key);
          else process.env[key] = value;
        }
      }
    };

    it('its own tier: seeded', () => {
      expect(inLane('coi', () => registryLock('bu-vite-8.4.1'))).toContain('"rifty"');
      expect(inLane('no-coi', () => registryLock('nocoi-vite8'))).toContain('"rifty"');
    });

    it('the other tier, or a lane without one: refused, naming the fix', () => {
      expect(() => inLane('no-coi', () => registryLock('bu-vite-8.4.1'))).toThrow(
        "bu-vite-8.4.1 is a coi lock, seeded in a no-coi lane: write this lane's own (tests/registry-locks/write-locks.ts)",
      );
      expect(() => inLane('coi', () => registryLock('nocoi-esbuild'))).toThrow(
        /no-coi lock, seeded in a coi lane/,
      );
      expect(() => inLane(undefined, () => registryLock('bu-vite-8.4.1'))).toThrow(/tierless lane/);
    });

    it('an npm-written lock (no shadow facts) has no tier: seeded in any lane', () => {
      expect(inLane('coi', () => registryLock('nocoi-kleur'))).toBeDefined();
      expect(inLane('no-coi', () => registryLock('bu-express'))).toBeDefined();
    });
  });
});
