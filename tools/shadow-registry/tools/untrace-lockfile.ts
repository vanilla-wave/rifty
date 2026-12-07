/**
 * Repo tooling only (not reachable from `packages/*`): ADR-0543 keeps no migration of a lock traced
 * under an older shadow catalog. This rewrites the repo's own traced locks after a catalog change:
 * `tsx tools/shadow-registry/tools/untrace-lockfile.ts <package-lock.json…>` turns each back into
 * the plain lock its trace was taken from, then the lock's writer replays it under the current
 * catalog (`tests/registry-locks/write-locks.ts`, the preset-lock writer, the snapshot bake).
 *
 * Drops the trace (`rifty`), each registry twin with everything under it, and each trigger's
 * materialization marker; the trigger entry becomes `trigger@version` (the traced version) with its
 * registry `resolved`/`integrity`. Every other entry stays byte-identical. Prints each restored
 * trigger, for the comparison with the lock history.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { registryUpstream } from '../../registry/src/registry-mode.ts';

type Entry = Record<string, unknown>;
export interface TracedLock {
  readonly packages: Record<string, Entry>;
  readonly rifty?: { readonly shadowSubstitutions: { readonly applied: readonly unknown[] } };
  readonly [field: string]: unknown;
}
export interface RegistryDist {
  readonly resolved: string;
  readonly integrity: string;
}
export interface UntracedTrigger extends RegistryDist {
  readonly installPath: string;
  readonly name: string;
  readonly version: string;
}
interface AppliedFact {
  readonly trigger: { readonly name: string; readonly version: string };
  readonly acquisition: { readonly kind: string; readonly name?: string };
  readonly materialization: { readonly installPath: string };
}

export async function untraceLockfile(
  lock: TracedLock,
  dist: (name: string, version: string) => Promise<RegistryDist>,
): Promise<{ readonly lockfile: TracedLock; readonly triggers: readonly UntracedTrigger[] }> {
  const applied = (lock.rifty?.shadowSubstitutions.applied ?? []) as readonly AppliedFact[];
  const packages = { ...lock.packages };
  const triggers: UntracedTrigger[] = [];
  for (const { trigger, acquisition, materialization } of applied) {
    const at = materialization.installPath;
    const entry = packages[at];
    if (entry?.riftyShadowRecipe === undefined) throw new Error(`${at}: no traced trigger entry`);
    if (acquisition.kind === 'registry') {
      const twin = `${at.slice(0, at.lastIndexOf('node_modules/'))}node_modules/${acquisition.name}`;
      if (packages[twin] === undefined) throw new Error(`${twin}: traced twin not in the lock`);
      for (const key of Object.keys(packages)) {
        if (key === twin || key.startsWith(`${twin}/`)) delete packages[key];
      }
    }
    const { riftyShadowRecipe: _marker, ...rest } = entry;
    const registry = await dist(trigger.name, trigger.version);
    packages[at] = { ...rest, version: trigger.version, ...registry };
    triggers.push({ installPath: at, name: trigger.name, version: trigger.version, ...registry });
  }
  const { rifty: _trace, ...plain } = lock;
  return { lockfile: { ...plain, packages }, triggers };
}

/** `trigger@version`'s registry `resolved`/`integrity`, read from `base` (D-004: the caller's upstream). */
export const registryDist =
  (base: string) =>
  async (name: string, version: string): Promise<RegistryDist> => {
    const response = await fetch(
      `${base.endsWith('/') ? base : `${base}/`}${name.replace('/', '%2f')}`,
    );
    if (!response.ok) throw new Error(`packument ${name}: ${response.status}`);
    const packument = (await response.json()) as {
      versions: Record<string, { dist: { tarball: string; integrity: string } }>;
    };
    const found = packument.versions[version];
    if (found === undefined) throw new Error(`${name}@${version} is not published`);
    return { resolved: found.dist.tarball, integrity: found.dist.integrity };
  };

/** A lock's tree without its shadow trace, key order ignored: what an untraced replay must keep. */
export function lockTree(lockfile: string): string {
  const { rifty: _trace, packages, ...rest } = JSON.parse(lockfile) as TracedLock;
  const entries = Object.entries(packages).map(([path, entry]) => {
    const { riftyShadowRecipe: _marker, ...pin } = entry;
    return [path, pin] as const;
  });
  return JSON.stringify({ ...rest, packages: Object.fromEntries(entries) }, (_key, value) =>
    value !== null && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)))
      : value,
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const files = process.argv.slice(2);
  if (files.length === 0) throw new Error('name the traced package-lock.json file(s)');
  for (const file of files) {
    const { lockfile, triggers } = await untraceLockfile(
      JSON.parse(readFileSync(file, 'utf8')) as TracedLock,
      registryDist(registryUpstream(process.env)),
    );
    writeFileSync(file, `${JSON.stringify(lockfile, null, 2)}\n`);
    for (const t of triggers) {
      console.log(
        `${file}\t${t.installPath}\t${t.name}@${t.version}\t${t.resolved}\t${t.integrity}`,
      );
    }
  }
}
