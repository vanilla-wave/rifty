/** Env → `/npm-registry` route config (ADR-0586). One explicit switch: `RIFTY_REGISTRY`. */
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
/** Local, never committed: verified copies of lock-named tarballs. */
export const TARBALL_CACHE_DIR = join(REPO_ROOT, 'node_modules/.cache/rifty-registry/tarballs');
export const ALLOWLIST_PATH = join(REPO_ROOT, 'tools/registry/metadata-allowlist.json');
/**
 * Gate locks: every `package-lock.json` under these dirs, or the named lock file
 * (child-fs keeps its scenario lock beside its bench). Their tarballs are fetched at lane start.
 */
export const LANE_LOCK_ROOTS = [
  'tests/e2e/fixtures',
  'tests/registry-locks',
  // Baked snapshots' `lockfile` (ADR-0135): committed locks, not registry answers.
  'apps/playground/public/snapshots',
  'tools/perf/child-fs/scenario-lock.json',
].map((root) => join(REPO_ROOT, root));

/**
 * Whole lock-lane start (prefetch included): past it a slow registry fails as a
 * named LaneStartError. CI 2026-12-06: ~16 s unfiltered, so ≥2× headroom.
 */
export const LANE_START_BUDGET_MS = 60_000;

/**
 * lock: tarballs named by a committed lock only (fetched, verified, at start);
 *       metadata red unless its package is on the committed allowlist.
 * live: pass-through to the upstream registry.
 */
export type RegistryMode = 'lock' | 'live';

type Env = Readonly<Record<string, string | undefined>>;

/**
 * Unset is `live` only off CI (a human's `pnpm dev`); on CI every lane names
 * its mode, so a new lane cannot reach live by omission.
 */
export function registryMode(env: Env): RegistryMode {
  const mode = env.RIFTY_REGISTRY;
  if (mode === 'lock' || mode === 'live') return mode;
  if (mode === undefined && env.CI === undefined) return 'live';
  throw new Error(
    `RIFTY_REGISTRY must be lock | live${mode === undefined ? ' on CI' : `, got ${JSON.stringify(mode)}`}`,
  );
}

/** Upstream from env, else the repo's npm config (`.npmrc` `registry=`); never a literal here (D-004). */
export function registryUpstream(env: Env): string {
  const fromEnv = env.RIFTY_REGISTRY_UPSTREAM;
  const value =
    fromEnv !== undefined && fromEnv !== ''
      ? fromEnv
      : /^registry=(.+)$/m.exec(readFileSync(join(REPO_ROOT, '.npmrc'), 'utf8'))?.[1]?.trim();
  if (value === undefined) throw new Error('no RIFTY_REGISTRY_UPSTREAM and no registry= in .npmrc');
  return value.endsWith('/') ? value : `${value}/`;
}

/** Package names whose packuments pass live in lock mode, with why (ADR-0586 §Allowlist). */
/** One allowlist entry: why its packument passes live, and the only tests whose install reads it. */
export interface AllowlistEntry {
  readonly why: string;
  /** The npm-written gate locks whose replay reads it (repo-relative). */
  readonly locks: readonly string[];
  /** `<spec file under its lane's testDir> › <test title>`: each must read it, nothing else may. */
  readonly subjects: readonly string[];
}

export function readAllowlistEntries(path = ALLOWLIST_PATH): ReadonlyMap<string, AllowlistEntry> {
  const parsed = JSON.parse(readFileSync(path, 'utf8')) as {
    packuments: Record<string, AllowlistEntry>;
  };
  return new Map(Object.entries(parsed.packuments));
}

export function readAllowlist(path = ALLOWLIST_PATH): ReadonlySet<string> {
  return new Set(readAllowlistEntries(path).keys());
}
