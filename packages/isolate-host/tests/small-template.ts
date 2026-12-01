/**
 * A small `produceDependencySnapshot` envelope, built here (the producer's own is
 * `template-artifact.ts`): a template of given files, its tar times the epoch, as the producer's.
 */
import { gzipSync } from 'node:zlib';

const BLOCK = 512;

function header(path: string, size: number, type: string): Buffer {
  const h = Buffer.alloc(BLOCK);
  h.write(path.slice(0, 100), 0, 100, 'utf8');
  h.write('0000644\0', 100, 'latin1');
  h.write('0000000\0', 108, 'latin1');
  h.write('0000000\0', 116, 'latin1');
  h.write(`${size.toString(8).padStart(11, '0')}\0`, 124, 'latin1');
  h.write('00000000000\0', 136, 'latin1');
  h.write(type, 156, 'latin1');
  h.write('ustar\x0000', 257, 'latin1');
  h.fill(' ', 148, 156);
  const sum = h.reduce((a, b) => a + b, 0);
  h.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 'latin1');
  return h;
}

const padding = (data: Buffer): Buffer => Buffer.alloc((BLOCK - (data.length % BLOCK)) % BLOCK);
/** A PAX `path` record: its own length is in its first field. */
function paxPath(path: string): Buffer {
  const body = ` path=${path}\n`;
  let length = body.length;
  while (String(length).length + body.length !== length)
    length = String(length).length + body.length;
  return Buffer.from(`${length}${body}`, 'utf8');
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
      // A long path's directories are left to the decoder, as a tar may.
      if (!dirs.has(dir) && path.length <= 200) entries.push([`payload/node_modules/${dir}`, null]);
      dirs.add(dir);
    }
    entries.push([`payload/node_modules/${path}`, files[path] as string]);
  }
  const out: Buffer[] = [];
  for (const [path, text] of entries) {
    const data = Buffer.from(text ?? '', 'utf8');
    const name = text === null ? `${path}/` : path;
    if (name.length > 100) {
      const record = paxPath(name);
      out.push(header('pax', record.length, 'x'), record, padding(record));
    }
    out.push(header(name.length > 100 ? 'long' : name, data.length, text === null ? '5' : '0'));
    out.push(data, padding(data));
  }
  return gzipSync(Buffer.concat([...out, Buffer.alloc(2 * BLOCK)]));
}
