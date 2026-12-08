/**
 * Rifty-written gate locks (ADR-0586 §Allowlist): `tsx tests/registry-locks/write-locks.ts <scenario…>`
 * runs rifty's own `install()` of `<scenario>/package.json` in the tier of the lane that seeds it
 * (`lockTier`), replaying the committed lock (an npm lock's tree stays: only the shadow entries
 * change), and commits the lock it leaves. A tree with a shadow trigger needs one: an npm lock
 * records no substitute, so its replay reads the substitute's packument. Never hand-edit a lock.
 * New scenario or refresh (a deliberate bump of its package.json): write npm's lock first (the
 * npm command in `locks.ts`), then run this on it — the non-shadow tree stays npm's. That is a
 * fresh resolution: review its name@version diff as a behaviour change of the scenario. Rerun on
 * a rifty lock: replay, no change.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RegistryClient, install } from '@riftydev/npm-client';
import { createMemoryFs } from '@riftydev/vfs/internal';
import { collectLockTarballs } from '../../tools/registry/src/lock-tarballs.ts';
import { registryUpstream } from '../../tools/registry/src/registry-mode.ts';
import { lockTier } from './locks.ts';

const ROOT = '/workspace';
/** The manifest fields npm records in the lock's root entry (`overrides` it does not record). */
const ROOT_FIELDS = [
  'dependencies',
  'devDependencies',
  'optionalDependencies',
  'peerDependencies',
] as const;
const rootRanges = (entry: Record<string, unknown>) =>
  JSON.stringify(
    ROOT_FIELDS.map((field) =>
      Object.entries((entry[field] ?? {}) as Record<string, string>).sort(([a], [b]) =>
        a < b ? -1 : 1,
      ),
    ),
  );

/** Write `<dir>/package-lock.json` (dir named `<tier prefix><scenario>`) by replaying the committed one. */
export async function writeLock(dir: URL): Promise<string> {
  const scenario = basename(fileURLToPath(dir));
  const runtimeTier = lockTier(scenario);
  const manifest = readFileSync(new URL('package.json', dir), 'utf8');
  // Replayed, as `npm install` keeps a lock: its tree stays, rifty adds its facts. Never rifty's
  // own fresh resolution (a root the lock lacks resolves live): its tree is not npm's.
  const target = new URL('package-lock.json', dir);
  if (!existsSync(target)) {
    throw new Error(`${scenario}: no package-lock.json — write npm's first (locks.ts), then this`);
  }
  const lock = readFileSync(target, 'utf8');
  const root = (JSON.parse(lock) as { packages?: Record<string, Record<string, unknown>> })
    .packages?.[''];
  if (root === undefined || rootRanges(root) !== rootRanges(JSON.parse(manifest))) {
    throw new Error(
      `${scenario}: package-lock.json is not this package.json's — write npm's first (locks.ts), then this`,
    );
  }
  const { vfs } = createMemoryFs();
  await vfs.mkdir(ROOT, { recursive: true });
  await vfs.writeFile(`${ROOT}/package.json`, manifest);
  await vfs.writeFile(`${ROOT}/package-lock.json`, lock);
  // D-004: the lane upstream (`.npmrc` / RIFTY_REGISTRY_UPSTREAM) unless REGISTRY_BASE_URL says otherwise.
  const upstream = registryUpstream(process.env);
  const registry = new RegistryClient({
    baseUrl: process.env.REGISTRY_BASE_URL ?? upstream,
    fetch: (input, init) => fetch(input, init),
  });
  const result = await install({ vfs, cwd: ROOT, registry, runtimeTier });
  writeFileSync(target, new TextDecoder().decode(await vfs.readFile(`${ROOT}/package-lock.json`)));
  // Lane start fails closed on an entry without integrity or outside the upstream.
  collectLockTarballs([fileURLToPath(target)], upstream);
  return `${scenario} (${runtimeTier}): ${result.packages.length} packages → ${fileURLToPath(target)}`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const scenarios = process.argv.slice(2);
  if (scenarios.length === 0) throw new Error('name the scenario(s) to write');
  for (const scenario of scenarios) {
    console.log(await writeLock(new URL(`./${scenario}/`, import.meta.url)));
  }
}
