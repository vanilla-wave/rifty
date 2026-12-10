/** Links and permission bits of a catalog {@link TreeImage} (ADR-0596). */
import type { OwnerVfsAuthority } from './owner-vfs-authority.ts';
import type { TreeImage } from './playground-catalog-tree.ts';

const DEFAULT_FILE_MODE = 0o644;
const DEFAULT_DIR_MODE = 0o755;

/** Record `path`'s mode under `relative` when it is not its kind's default. */
export function keepMode(
  authority: OwnerVfsAuthority,
  path: string,
  relative: string,
  modes: Record<string, number>,
): void {
  const stat = authority.lstatSync(path);
  const fallback = stat.isDirectory ? DEFAULT_DIR_MODE : DEFAULT_FILE_MODE;
  const mode = stat.mode ?? fallback;
  if (mode !== fallback) modes[relative] = mode;
}

/** After the image's files and directories exist: create its links, set its modes. */
export function applyTreeLinksAndModes(
  authority: OwnerVfsAuthority,
  root: string,
  image: TreeImage,
): void {
  for (const link of image.links ?? []) {
    const target = `${root}/${link.path}`;
    const parent = target.slice(0, target.lastIndexOf('/'));
    authority.mkdirSync(parent, { recursive: true });
    authority.symlinkSync(link.target, target);
  }
  for (const [relative, mode] of Object.entries(image.modes ?? {})) {
    authority.chmodSync(relative === '' ? root : `${root}/${relative}`, mode);
  }
}

/** `actual`'s links and modes are `expected`'s (a subset of them when `allowSubset`). */
export function sameLinksAndModes(
  actual: TreeImage,
  expected: TreeImage,
  allowSubset: boolean,
): boolean {
  const links = new Map((expected.links ?? []).map((link) => [link.path, link.target]));
  const actualLinks = actual.links ?? [];
  if (actualLinks.some((link) => links.get(link.path) !== link.target)) return false;
  const modes = expected.modes ?? {};
  const actualModes = actual.modes ?? {};
  // An entry absent from a mode table has its kind's default.
  for (const path of new Set([...Object.keys(modes), ...Object.keys(actualModes)])) {
    if (allowSubset && !Object.hasOwn(actualModes, path)) continue;
    if (modes[path] !== actualModes[path]) return false;
  }
  return allowSubset || actualLinks.length === links.size;
}
