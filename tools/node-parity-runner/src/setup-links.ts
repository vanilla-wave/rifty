import type { FsSync } from '@riftydev/vfs';

/** `setup.files` keyed by absolute path in the fs mirror. */
export function rootedFiles(
  files: Readonly<Record<string, string>> | undefined,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(files ?? {}).map(([rel, content]) => [`/${rel}`, content]),
  );
}

/** `setup.links` (case-relative path → target, verbatim) into each store under its root (`''` = `/`). */
export function writeSetupLinks(
  links: Readonly<Record<string, string>> | undefined,
  ...stores: ReadonlyArray<readonly [FsSync, string]>
): void {
  for (const [rel, target] of Object.entries(links ?? {})) {
    for (const [store, root] of stores) {
      const at = `${root}/${rel}`;
      store.mkdirSync(at.slice(0, at.lastIndexOf('/')) || '/', { recursive: true });
      store.symlinkSync(target, at);
    }
  }
}
