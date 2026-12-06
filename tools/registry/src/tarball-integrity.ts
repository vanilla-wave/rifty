/** Record-time proof that a tarball is the one its packument names (ADR-0584). */
import { createHash } from 'node:crypto';

export type TarballVerdict =
  | { readonly kind: 'not-a-tarball' }
  | { readonly kind: 'verified'; readonly integrity: string }
  | { readonly kind: 'mismatch'; readonly detail: string };

interface PackumentShape {
  readonly versions?: Record<
    string,
    { dist?: { tarball?: string; integrity?: string; shasum?: string } }
  >;
}

/** `/<name>/-/<file>.tgz` or `/@scope/<name>/-/<file>.tgz` → packument path, else undefined. */
export function tarballPackumentPath(path: string): string | undefined {
  const match = /^\/((?:@[^/]+\/)?[^/@][^/]*)\/-\/[^/]+\.tgz$/.exec(path.split('?')[0] ?? '');
  if (match?.[1] === undefined) return undefined;
  return `/${match[1].replace('/', '%2f')}`;
}

export async function verifyTarball(
  path: string,
  bytes: Uint8Array,
  loadPackument: (packumentPath: string) => Promise<unknown>,
): Promise<TarballVerdict> {
  const packumentPath = tarballPackumentPath(path);
  if (packumentPath === undefined) return { kind: 'not-a-tarball' };
  const packument = (await loadPackument(packumentPath)) as PackumentShape;
  const tarballPath = path.split('?')[0];
  const dist = Object.values(packument.versions ?? {})
    .map((v) => v.dist)
    .find((d) => d?.tarball !== undefined && new URL(d.tarball).pathname === tarballPath);
  if (dist === undefined) {
    return { kind: 'mismatch', detail: `no version of ${packumentPath} names ${tarballPath}` };
  }
  if (dist.integrity !== undefined) {
    const [algorithm, expected] = dist.integrity.split('-', 2);
    if (algorithm === undefined || expected === undefined) {
      return { kind: 'mismatch', detail: `unreadable integrity ${dist.integrity}` };
    }
    const actual = createHash(algorithm).update(bytes).digest('base64');
    return actual === expected
      ? { kind: 'verified', integrity: dist.integrity }
      : { kind: 'mismatch', detail: `${algorithm} ${actual} ≠ ${expected}` };
  }
  if (dist.shasum !== undefined) {
    const actual = createHash('sha1').update(bytes).digest('hex');
    return actual === dist.shasum
      ? { kind: 'verified', integrity: `sha1-${Buffer.from(actual, 'hex').toString('base64')}` }
      : { kind: 'mismatch', detail: `sha1 ${actual} ≠ ${dist.shasum}` };
  }
  return { kind: 'mismatch', detail: `${packumentPath} names ${tarballPath} with no integrity` };
}
