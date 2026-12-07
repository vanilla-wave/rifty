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
import { RegistryClient, install } from '@riftydev/npm-client';
import { createMemoryFs } from '@riftydev/vfs/internal';
import { collectLockTarballs } from '../../tools/registry/src/lock-tarballs.ts';
import { registryUpstream } from '../../tools/registry/src/registry-mode.ts';
import { lockTier } from './locks.ts';

const ROOT = '/workspace';
// D-004: the lane upstream (`.npmrc` / RIFTY_REGISTRY_UPSTREAM) unless REGISTRY_BASE_URL says otherwise.
const upstream = registryUpstream(process.env);
const registryBaseUrl = process.env.REGISTRY_BASE_URL ?? upstream;

const scenarios = process.argv.slice(2);
if (scenarios.length === 0) throw new Error('name the scenario(s) to write');
for (const scenario of scenarios) {
  const dir = new URL(`./${scenario}/`, import.meta.url);
  const runtimeTier = lockTier(scenario);
  const { vfs } = createMemoryFs();
  await vfs.mkdir(ROOT, { recursive: true });
  await vfs.writeFile(`${ROOT}/package.json`, readFileSync(new URL('package.json', dir), 'utf8'));
  // Replayed, as `npm install` keeps a lock: its tree stays, rifty adds its facts. Never rifty's
  // own fresh resolution: its tree is not the one npm users get.
  const target = new URL('package-lock.json', dir);
  if (!existsSync(target)) {
    throw new Error(`${scenario}: no package-lock.json — write npm's first (locks.ts), then this`);
  }
  await vfs.writeFile(`${ROOT}/package-lock.json`, readFileSync(target, 'utf8'));
  const registry = new RegistryClient({
    baseUrl: registryBaseUrl,
    fetch: (input, init) => fetch(input, init),
  });
  const result = await install({ vfs, cwd: ROOT, registry, runtimeTier });
  const lockfile = new TextDecoder().decode(await vfs.readFile(`${ROOT}/package-lock.json`));
  writeFileSync(target, lockfile);
  // Lane start fails closed on an entry without integrity or outside the upstream.
  collectLockTarballs([target.pathname], upstream);
  console.log(
    `${scenario} (${runtimeTier}): ${result.packages.length} packages → ${target.pathname}`,
  );
}
