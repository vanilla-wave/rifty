/**
 * ADR-0586 first-install lock: the root sections npm compares against
 * package.json must equal it exactly, else npm silently re-resolves (cold install).
 */
const SECTIONS = [
  'dependencies',
  'devDependencies',
  'optionalDependencies',
  'peerDependencies',
] as const;

export type FirstInstallLockfileProblem =
  | { readonly kind: 'invalid'; readonly detail: string }
  | { readonly kind: 'mismatch'; readonly detail: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

const own = (record: Record<string, unknown>, key: string): unknown =>
  Object.hasOwn(record, key) ? record[key] : undefined;

function section(owner: Record<string, unknown>, name: string): Record<string, unknown> | null {
  const value = own(owner, name);
  if (value === undefined) return {};
  return isRecord(value) ? value : null;
}

const shown = (value: unknown): string => (value === undefined ? 'absent' : JSON.stringify(value));

/** First problem of `lockfile` against `packageJsonText`, or null when it satisfies it. */
export function firstInstallLockfileProblem(
  lockfile: string,
  packageJsonText: string,
): FirstInstallLockfileProblem | null {
  let lock: unknown;
  try {
    lock = JSON.parse(lockfile);
  } catch {
    return { kind: 'invalid', detail: 'not JSON' };
  }
  if (!isRecord(lock)) return { kind: 'invalid', detail: 'not a JSON object' };
  // v3 only: rifty's installer replays no other (`npm-client.lockfile.v2` is NotImplemented).
  if (lock.lockfileVersion !== 3) {
    return { kind: 'invalid', detail: `lockfileVersion is ${shown(lock.lockfileVersion)}` };
  }
  const root = isRecord(lock.packages) ? own(lock.packages, '') : undefined;
  if (!isRecord(root)) return { kind: 'invalid', detail: 'packages[""] is absent' };
  const manifest = JSON.parse(packageJsonText) as Record<string, unknown>;
  for (const name of SECTIONS) {
    const expected = section(manifest, name);
    const actual = section(root, name);
    if (expected === null)
      return { kind: 'mismatch', detail: `package.json ${name} is not an object` };
    if (actual === null)
      return { kind: 'invalid', detail: `packages[""].${name} is not an object` };
    for (const key of [...new Set([...Object.keys(expected), ...Object.keys(actual)])].sort()) {
      const wanted = own(expected, key);
      const locked = own(actual, key);
      if (wanted === locked) continue;
      return {
        kind: 'mismatch',
        detail: `${name}.${key} is ${shown(wanted)} in package.json, ${shown(locked)} in the lock`,
      };
    }
  }
  return null;
}
