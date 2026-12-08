/**
 * Preset gate locks (ADR-0586): for each from-scratch preset with a dir under
 * `tests/e2e/fixtures/preset-locks/` (or named on argv), run rifty's own `install()`
 * of the exact package.json the Workbench writes for the preset's plan and commit
 * the lock it leaves. e2e opens the preset with `?lock=`, so a lock lane replays it.
 * A committed lock is replayed (its pins stay, as `npm install` keeps a lock); delete it for a
 * fresh resolution after a template's dependency ranges change, and review its name@version diff.
 * Run `pnpm --filter @riftydev/playground preset-locks:write [id…]`. Never hand-edit a lock.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RegistryClient, install } from '@riftydev/npm-client';
import { createMemoryFs } from '@riftydev/vfs/internal';
import {
  definePlaygroundProject,
  inspectPlaygroundProjectDefinition,
} from '../../../packages/workbench/src/workbench/internal/playground-project-definition.ts';
import { collectLockTarballs } from '../../../tools/registry/src/lock-tarballs.ts';
import { registryUpstream } from '../../../tools/registry/src/registry-mode.ts';
import { toPlaygroundProjectPlan } from '../src/adapters/playground-project-plan.ts';
import { starterById } from '../src/glue/starter.ts';
import { PRESETS } from '../src/presets.ts';

const ROOT = '/workspace';
const PRESET_LOCKS_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../../tests/e2e/fixtures/preset-locks',
);
// The plan's package.json does not depend on the page URL; any captured context defines it.
const URL_CONTEXT = Object.freeze({
  apiBaseUrl: 'https://playground.test/',
  clientUrl: 'https://playground.test/index.html',
});
// D-004: the lane upstream (`.npmrc` / RIFTY_REGISTRY_UPSTREAM) unless REGISTRY_BASE_URL says otherwise.
const upstream = registryUpstream(process.env);
const registryBaseUrl = process.env.REGISTRY_BASE_URL ?? upstream;

const requested = process.argv.slice(2);
const ids =
  requested.length > 0
    ? requested
    : readdirSync(PRESET_LOCKS_DIR, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name);

for (const id of ids) {
  const preset = PRESETS.find((candidate) => candidate.id === id);
  if (preset?.setup !== 'from-scratch') throw new Error(`${id} is not a from-scratch preset`);
  const plan = toPlaygroundProjectPlan({
    projectId: 'scratch',
    starter: starterById(id),
    setup: 'from-scratch',
  });
  const packageJson = inspectPlaygroundProjectDefinition(definePlaygroundProject(plan, URL_CONTEXT))
    .files['/package.json'];
  if (packageJson === undefined) throw new Error(`${id}: Workbench omitted package.json`);
  console.log(`resolving ${id} from ${registryBaseUrl}…`);

  const { vfs } = createMemoryFs();
  await vfs.mkdir(ROOT, { recursive: true });
  await vfs.writeFile(`${ROOT}/package.json`, packageJson);
  const committed = join(PRESET_LOCKS_DIR, id, 'package-lock.json');
  if (existsSync(committed))
    await vfs.writeFile(`${ROOT}/package-lock.json`, readFileSync(committed, 'utf8'));
  const registry = new RegistryClient({
    baseUrl: registryBaseUrl,
    fetch: (input, init) => fetch(input, init),
  });
  // Presets run in the COI Workbench owner: a no-COI lock would be reprojected (rewritten) on replay.
  const result = await install({ vfs, cwd: ROOT, registry, runtimeTier: 'coi' });
  const lockfile = new TextDecoder().decode(await vfs.readFile(`${ROOT}/package-lock.json`));
  // The Workbench must accept it for this plan (ADR-0586 first-install lockfile).
  definePlaygroundProject(
    { ...plan, firstMaterialization: { kind: 'install', lockfile } },
    URL_CONTEXT,
  );

  const dir = join(PRESET_LOCKS_DIR, id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'package-lock.json'), lockfile);
  // Lane start fails closed on an entry without integrity or outside the upstream.
  collectLockTarballs([dir], upstream);
  console.log(`  ${id}: ${result.packages.length} packages → ${dir}/package-lock.json`);
}
