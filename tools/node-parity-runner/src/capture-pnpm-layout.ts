/**
 * Records the layout a real pnpm install produced: which package (name@version)
 * sits at which real directory, and every symlink under `node_modules` with its
 * target verbatim. Usage: `npx tsx src/capture-pnpm-layout.ts <install-dir> <out.json>`.
 *
 * Not recorded: `.bin` dirs (sh shims carrying host-absolute paths, not links),
 * `.modules.yaml`, `.pnpm-workspace-state*.json`, `.pnpm/lock.yaml`. Anything
 * else outside a package root throws, so the record never drops an entry.
 */
import { lstatSync, readFileSync, readdirSync, readlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export interface PnpmLayout {
  readonly pnpm: string;
  readonly nodeLinker: string;
  readonly packages: readonly {
    readonly name: string;
    readonly version: string;
    readonly dir: string;
  }[];
  readonly links: Readonly<Record<string, string>>;
}

const PACKAGE_ROOT = /^node_modules\/\.pnpm\/[^/]+\/node_modules\/(@[^/]+\/)?[^/]+$/;

function skipped(rel: string, name: string): boolean {
  return (
    name === '.bin' ||
    rel === 'node_modules/.modules.yaml' ||
    rel === 'node_modules/.pnpm/lock.yaml' ||
    /^node_modules\/\.pnpm-workspace-state.*\.json$/.test(rel)
  );
}

export function capturePnpmLayout(installDir: string): PnpmLayout {
  const modules = JSON.parse(
    readFileSync(join(installDir, 'node_modules/.modules.yaml'), 'utf8'),
  ) as {
    packageManager: string;
    nodeLinker: string;
  };
  const packages: { name: string; version: string; dir: string }[] = [];
  const links: Record<string, string> = {};
  const walk = (rel: string): void => {
    for (const name of readdirSync(join(installDir, rel))) {
      const child = `${rel}/${name}`;
      if (skipped(child, name)) continue;
      const stat = lstatSync(join(installDir, child));
      if (stat.isSymbolicLink()) {
        links[child] = readlinkSync(join(installDir, child));
      } else if (stat.isDirectory() && PACKAGE_ROOT.test(child)) {
        const manifest = JSON.parse(
          readFileSync(join(installDir, child, 'package.json'), 'utf8'),
        ) as {
          name: string;
          version: string;
        };
        packages.push({ name: manifest.name, version: manifest.version, dir: child });
        // Package contents come from its tarball; only pnpm's own `node_modules` inside is layout.
        if (readdirSync(join(installDir, child)).includes('node_modules'))
          walk(`${child}/node_modules`);
      } else if (stat.isDirectory()) {
        walk(child);
      } else {
        throw new Error(`${child}: unexpected file outside a package root`);
      }
    }
  };
  walk('node_modules');
  packages.sort((a, b) => a.dir.localeCompare(b.dir));
  return {
    pnpm: modules.packageManager,
    nodeLinker: modules.nodeLinker,
    packages,
    links: Object.fromEntries(Object.entries(links).sort(([a], [b]) => a.localeCompare(b))),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [installDir, out] = process.argv.slice(2);
  if (!installDir || !out) throw new Error('usage: capture-pnpm-layout <install-dir> <out.json>');
  writeFileSync(out, `${JSON.stringify(capturePnpmLayout(installDir), null, 2)}\n`);
}
