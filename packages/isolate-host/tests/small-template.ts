/**
 * A small `produceDependencySnapshot` envelope, built here (the producer's own is
 * `template-artifact.ts`): a template of given files, its tar times the epoch, as the producer's.
 */
import { gzipSync } from 'node:zlib';

const BLOCK = 512;

function header(path: string, size: number, dir: boolean): Buffer {
  const h = Buffer.alloc(BLOCK);
  h.write(path, 0, 100, 'utf8');
  h.write('0000644\0', 100, 'latin1');
  h.write('0000000\0', 108, 'latin1');
  h.write('0000000\0', 116, 'latin1');
  h.write(`${size.toString(8).padStart(11, '0')}\0`, 124, 'latin1');
  h.write('00000000000\0', 136, 'latin1');
  h.write(dir ? '5' : '0', 156, 'latin1');
  h.write('ustar\x0000', 257, 'latin1');
  h.fill(' ', 148, 156);
  const sum = h.reduce((a, b) => a + b, 0);
  h.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 'latin1');
  return h;
}

/** The artifact of a template holding `files` (path under `node_modules` → text). */
export function smallArtifact(files: Readonly<Record<string, string>>, id = 'small'): Uint8Array {
  const manifest = {
    version: 5,
    profile: 'frozen',
    templateId: id,
    packages: {},
    deps: {},
    installArtifactIdentity: 'x',
  };
  const entries: [string, string | null][] = [
    ['payload/package.json', '{}'],
    ['payload/package-lock.json', '{}'],
    ['rifty/manifest.json', JSON.stringify(manifest)],
    ['payload/node_modules', null],
  ];
  const dirs = new Set<string>();
  for (const path of Object.keys(files).sort()) {
    const parts = path.split('/');
    for (let i = 1; i < parts.length; i++) {
      const dir = parts.slice(0, i).join('/');
      if (!dirs.has(dir)) entries.push([`payload/node_modules/${dir}`, null]);
      dirs.add(dir);
    }
    entries.push([`payload/node_modules/${path}`, files[path] as string]);
  }
  const out: Buffer[] = [];
  for (const [path, text] of entries) {
    const data = Buffer.from(text ?? '', 'utf8');
    out.push(header(text === null ? `${path}/` : path, data.length, text === null), data);
    out.push(Buffer.alloc((BLOCK - (data.length % BLOCK)) % BLOCK));
  }
  return gzipSync(Buffer.concat([...out, Buffer.alloc(2 * BLOCK)]));
}
