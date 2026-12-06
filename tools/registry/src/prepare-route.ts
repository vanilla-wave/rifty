/** Mode from env → a ready route. Lock mode fetches and verifies every lock tarball first (ADR-0586). */
import { type FetchPolicy, collectLockTarballs, prefetchLockTarballs } from './lock-tarballs.ts';
import {
  LANE_LOCK_ROOTS,
  TARBALL_CACHE_DIR,
  readAllowlist,
  registryMode,
  registryUpstream,
} from './registry-mode.ts';
import { type RegistryRoute, createRegistryRoute } from './registry-route.ts';

type Env = Readonly<Record<string, string | undefined>>;

export interface PrepareOverrides {
  readonly lockRoots?: readonly string[];
  readonly cacheDir?: string;
  readonly allowlistPath?: string;
  /** Lane-start network clocks; tests shrink them. */
  readonly fetchPolicy?: FetchPolicy;
}

/** A bad mode, a broken lock or an unreachable tarball fails the server here, not a test. */
export async function prepareRoute(
  env: Env,
  overrides: PrepareOverrides = {},
): Promise<{ route: RegistryRoute; mode: string }> {
  const mode = registryMode(env);
  const upstream = registryUpstream(env);
  const refusalLog = env.RIFTY_REGISTRY_REFUSALS;
  // live logs only outages (the lane reporter prints them as the registry's, not the test's)
  if (mode === 'live') return { route: createRegistryRoute({ mode, upstream, refusalLog }), mode };
  const cacheDir = overrides.cacheDir ?? TARBALL_CACHE_DIR;
  const tarballs = collectLockTarballs(overrides.lockRoots ?? LANE_LOCK_ROOTS, upstream);
  const { fetched } = await prefetchLockTarballs(
    tarballs,
    upstream,
    cacheDir,
    overrides.fetchPolicy,
  );
  console.log(`[rifty-registry] lock lane: ${tarballs.size} lock tarball(s), ${fetched} fetched`);
  const route = createRegistryRoute({
    mode,
    upstream,
    tarballs,
    cacheDir,
    allowlist: readAllowlist(overrides.allowlistPath),
    refusalLog,
  });
  return { route, mode };
}
