import { isAbsolute, joinPath, normalizePath } from '@riftydev/vfs/path';

export const INSTALL_STAMP_BASENAME = '.rifty-install-stamp.json';

/** The dependency tree the stamp attests durable: `<root>/node_modules`. */
export function installTreeDir(root: string): string {
  return joinPath(root, 'node_modules');
}

export function installStampPath(root: string): string {
  return joinPath(installTreeDir(root), INSTALL_STAMP_BASENAME);
}

/** True for a reserved claim location or anything structurally below it. */
export function isInstallStampPath(path: string): boolean {
  if (!isAbsolute(path)) return false;
  const normalized = normalizePath(path);
  const suffix = `/node_modules/${INSTALL_STAMP_BASENAME}`;
  return normalized === suffix || normalized.endsWith(suffix) || normalized.includes(`${suffix}/`);
}
