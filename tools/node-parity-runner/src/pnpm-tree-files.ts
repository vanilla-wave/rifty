/**
 * A pnpm-produced `node_modules` as parity `setup.files` + `setup.links`. The
 * layout (`layout.json`, captured from a real install by `capture-pnpm-layout.ts`)
 * says which package sits where and every link target verbatim; each package
 * is its original registry tarball, checked against the pnpm lock's integrity
 * and the recorded SRI + size, unpacked by system `tar`. Text-only, as npmTreeFiles.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { PnpmLayout } from './capture-pnpm-layout.ts';
import { type ProvenanceEntry, readJson, unpackOriginal } from './npm-tree-files.ts';

/** `name@version` → integrity, from a pnpm v9 lock's `packages:` section. */
function lockIntegrities(lock: string): Map<string, string> {
  if (!lock.startsWith("lockfileVersion: '9.0'\n")) throw new Error('expected a pnpm v9 lock');
  const out = new Map<string, string>();
  for (const m of lock.matchAll(/^ {2}'?([^\s']+)'?:\n {4}resolution: \{integrity: (\S+)\}$/gm)) {
    out.set(m[1] as string, m[2] as string);
  }
  return out;
}

/** `fixture` = directory holding `layout.json`, `pnpm-lock.yaml`, `provenance.json` and `packages/`. */
export function pnpmTreeFiles(fixture: URL): {
  files: Record<string, string>;
  links: Record<string, string>;
} {
  const layout = readJson<PnpmLayout>(new URL('layout.json', fixture));
  const { packages: provenance } = readJson<{ packages: ProvenanceEntry[] }>(
    new URL('provenance.json', fixture),
  );
  const lock = lockIntegrities(readFileSync(new URL('pnpm-lock.yaml', fixture), 'utf8'));
  const placed = new Set(layout.packages.map((p) => `${p.name}@${p.version}`));
  for (const key of lock.keys()) {
    if (!placed.has(key)) throw new Error(`pnpm layout: locked ${key} has no directory`);
  }
  const files: Record<string, string> = {
    'package.json': readFileSync(new URL('package.json', fixture), 'utf8'),
  };
  const scratch = mkdtempSync(join(tmpdir(), 'rifty-pnpm-tree-'));
  try {
    for (const { name, version, dir } of layout.packages) {
      const source = provenance.find((p) => p.name === name && p.version === version);
      if (!source || source.integrity !== lock.get(`${name}@${version}`)) {
        throw new Error(`pnpm layout: ${dir} has no matching original archive`);
      }
      unpackOriginal(fixture, source, scratch, 'pnpm', dir, files);
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  return { files, links: { ...layout.links } };
}
