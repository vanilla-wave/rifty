/**
 * exceljs 4.4.0 in a sandbox (PR #438,
 * Acceptance 4): its installed closure laid out as `/workspace/node_modules` in the state
 * and in the oracle's temp dir — the same files — each fixture run as `node <file> <out>`
 * on both sides. The modules that load `node:zlib` load as in Node; the streaming writer
 * deflates with Node's zlib (ADR-0573), its entries Node's; the CSV writer gives Node's bytes; the main entry
 * writes Node's xlsx (PR #440); `worksheet.protect` (SHA-512) writes the protection Node writes.
 */
import { readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createModuleLoader } from '@riftydev/runtime-js/loader';
import { MemoryFsSync } from '@riftydev/vfs/internal';
import { describe, expect, it, vi } from 'vitest';
import { closureFiles, inNode, inSandbox } from './package-closure.ts';

const here = dirname(fileURLToPath(import.meta.url));
const closure = closureFiles('exceljs', realpathSync(join(here, '../node_modules/exceljs')));
/** The loader every host shares, in this process, over `files` under `/w`. */
function sharedLoader(files: Map<string, Uint8Array>): ReturnType<typeof createModuleLoader> {
  const vfs = new MemoryFsSync();
  for (const [rel, data] of files) {
    vfs.mkdirSync(dirname(`/w/${rel}`), { recursive: true });
    vfs.writeFileSync(`/w/${rel}`, data);
  }
  return createModuleLoader(vfs);
}
interface ZipEntry {
  readonly dir: boolean;
  async(type: 'nodebuffer'): Promise<Buffer>;
}
// exceljs's own JSZip: the reader the library writes with, in real Node.
const JSZip = createRequire(realpathSync(join(here, '../node_modules/exceljs/package.json')))(
  'jszip',
) as {
  loadAsync(data: Uint8Array): Promise<{ readonly files: Readonly<Record<string, ZipEntry>> }>;
};
/** Part name → text (XML, `docProps/core.xml` timestamps masked) or base64 (binary). */
async function xlsxParts(bytes: Uint8Array): Promise<Record<string, string>> {
  const zip = await JSZip.loadAsync(bytes);
  const out: Record<string, string> = {};
  for (const [name, entry] of Object.entries(zip.files)) {
    if (entry.dir) continue;
    const data = await entry.async('nodebuffer');
    out[name] = /\.(xml|rels|vml)$/.test(name)
      ? data
          .toString('utf8')
          .replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z/g, (t) =>
            name === 'docProps/core.xml' ? '<time>' : t,
          )
      : data.toString('base64');
  }
  return out;
}
// exceljs's own password hash, run by this (real) Node.
const Encryptor = createRequire(join(here, '../node_modules/exceljs/package.json'))(
  'exceljs/lib/utils/encryptor',
) as { convertPasswordToHash(pw: string, alg: string, salt: string, spin: number): string };
const withFixture = (gen: string): Map<string, Uint8Array> =>
  new Map(closure)
    .set(gen, readFileSync(join(here, 'fixtures/xlsx', gen)))
    .set('out/.keep', new Uint8Array());

describe('exceljs 4.4.0 loads node:zlib as in Node (Acceptance 4)', () => {
  it(
    'the streaming writer module and crc32-stream (class extends zlib.DeflateRaw) load',
    { timeout: 180_000 },
    async () => {
      const files = withFixture('writer-load.cjs');
      const oracle = inNode(files, 'writer-load.cjs', 'out/none');
      expect(oracle).toMatchObject({
        exitCode: 0,
        stdout: 'function WorkbookWriter DeflateCRC32Stream\ntrue\n',
        stderr: '',
      });
      const guest = await inSandbox(files, 'writer-load.cjs', 'out/none');
      expect(guest).toEqual({ stdout: oracle.stdout, stderr: '', exitCode: 0 });
    },
  );

  // PR #439 (ADR-0444 amendment 2026-11-24): the closure's `new global[name](…)` sites,
  // on the loader every host shares (in this process). The sandbox cannot reach them yet:
  // is-typed-array's closure first `require`s a `module-sync` ES module (test below).
  it('es-abstract IsDetachedBuffer and typed-array-* construct a computed global as in Node', () => {
    const files = withFixture('typed-arrays-result.cjs').set(
      'typed-arrays.cjs',
      readFileSync(join(here, 'fixtures/xlsx/typed-arrays.cjs')),
    );
    const oracle = inNode(files, 'typed-arrays.cjs', 'out/none');
    expect(oracle).toMatchObject({
      exitCode: 0,
      stdout: '[3,2,6,false,true,[2,3]]\n',
      stderr: '',
    });
    const result = sharedLoader(files).require('./typed-arrays-result.cjs', '/w/main.cjs');
    expect(`${JSON.stringify(result)}\n`).toBe(oracle.stdout);
  });

  it('require(exceljs) loads on the shared loader as in Node', { timeout: 60_000 }, () => {
    const files = withFixture('main-load.cjs');
    const oracle = inNode(files, 'main-load.cjs', 'out/none');
    expect(oracle).toMatchObject({ exitCode: 0, stdout: 'loaded\n', stderr: '' });
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      sharedLoader(files).require('./main-load.cjs', '/w/main.cjs');
      expect(log.mock.calls).toEqual([['loaded']]);
    } finally {
      log.mockRestore();
    }
  });

  // The canonical generator (isolate-library-probe `gen/xlsx.cjs`): `require('exceljs')` by its
  // main entry and `workbook.xlsx.writeFile` — the sandbox writes Node's file, part by part, the
  // ISO timestamps of `docProps/core.xml` masked (PR #440).
  it(
    'require(exceljs) and writeFile: the sandbox writes the xlsx Node writes',
    { timeout: 180_000 },
    async () => {
      const files = withFixture('xlsx-write.cjs');
      const out = 'out/revenue.xlsx';
      const oracle = inNode(files, 'xlsx-write.cjs', out);
      expect(oracle, oracle.stderr).toMatchObject({
        exitCode: 0,
        stdout: `wrote ${out}\n`,
        stderr: '',
      });
      const guest = await inSandbox(files, 'xlsx-write.cjs', out);
      expect({ stdout: guest.stdout, stderr: guest.stderr, exitCode: guest.exitCode }).toEqual({
        stdout: oracle.stdout,
        stderr: '',
        exitCode: 0,
      });
      const nodeParts = await xlsxParts(oracle.file ?? new Uint8Array());
      expect(Object.keys(nodeParts)).toContain('xl/worksheets/sheet1.xml');
      expect(Object.keys(nodeParts).some((name) => name.startsWith('xl/media/'))).toBe(true);
      expect(await xlsxParts(guest.file ?? new Uint8Array())).toEqual(nodeParts);
    },
  );

  // The permanent row PR #433 left to this test: fast-csv's
  // Transform subclass hooks, compared as bytes.
  it(
    'csv.writeBuffer over the workbook route gives the bytes Node gives',
    { timeout: 180_000 },
    async () => {
      const files = withFixture('csv-write.cjs');
      const out = 'out/revenue.csv';
      const oracle = inNode(files, 'csv-write.cjs', out);
      expect(oracle, oracle.stderr).toMatchObject({ exitCode: 0, stderr: '' });
      expect(oracle.file?.byteLength).toBeGreaterThan(0);
      const guest = await inSandbox(files, 'csv-write.cjs', out);
      expect({ stdout: guest.stdout, stderr: guest.stderr, exitCode: guest.exitCode }).toEqual({
        stdout: oracle.stdout,
        stderr: '',
        exitCode: 0,
      });
      expect(Buffer.from(guest.file ?? new Uint8Array()).toString('hex')).toBe(
        Buffer.from(oracle.file ?? new Uint8Array()).toString('hex'),
      );
    },
  );

  // archiver-utils 2.1.0 builds each string part with `new Buffer(string)` (the legacy constructor).
  it(
    "a streaming write deflates through Node's zlib; its entries are Node's",
    { timeout: 180_000 },
    async () => {
      const files = withFixture('stream-write.cjs');
      const out = 'out/stream.xlsx';
      const oracle = inNode(files, 'stream-write.cjs', out);
      expect(oracle, oracle.stderr).toMatchObject({
        exitCode: 0,
        stdout: `wrote ${out}\n`,
        stderr: '',
      });
      expect(oracle.file?.byteLength).toBeGreaterThan(0);
      const guest = await inSandbox(files, 'stream-write.cjs', out);
      expect(guest).toMatchObject({ exitCode: 0, stdout: `wrote ${out}\n`, stderr: '' });
      // A zip's entries (central directory): name and uncompressed size — the clock is not frozen here.
      const entries = (zip: Uint8Array | null | undefined): string[] => {
        const z = Buffer.from(zip ?? new Uint8Array());
        const eocd = z.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
        const out: string[] = [];
        for (let at = z.readUInt32LE(eocd + 16), i = 0; i < z.readUInt16LE(eocd + 10); i++) {
          const nameLen = z.readUInt16LE(at + 28);
          out.push(`${z.toString('utf8', at + 46, at + 46 + nameLen)} ${z.readUInt32LE(at + 24)}`);
          at += 46 + nameLen + z.readUInt16LE(at + 30) + z.readUInt16LE(at + 32);
        }
        return out;
      };
      // Byte equality with the clock frozen: the node:zlib carrier's step 1 (zlib-scenario.test.ts).
      expect(entries(guest.file)).toEqual(entries(oracle.file));
    },
  );

  // `worksheet.protect` hashes the password with SHA-512, `spinCount` rounds over a random salt:
  // every part equals Node's with `saltValue`/`hashValue` masked, and Node recomputes each
  // sheet's `hashValue` from the guest's own salt, spin count and password.
  it(
    'worksheet.protect: the sandbox writes the protection Node writes',
    { timeout: 180_000 },
    async () => {
      const files = withFixture('protect.cjs');
      const out = 'out/protected.xlsx';
      const oracle = inNode(files, 'protect.cjs', out);
      expect(oracle, oracle.stderr).toMatchObject({
        exitCode: 0,
        stdout: `wrote ${out}\n`,
        stderr: '',
      });
      const guest = await inSandbox(files, 'protect.cjs', out);
      expect({ stdout: guest.stdout, stderr: guest.stderr, exitCode: guest.exitCode }).toEqual({
        stdout: oracle.stdout,
        stderr: '',
        exitCode: 0,
      });
      const mask = (parts: Record<string, string>) =>
        Object.fromEntries(
          Object.entries(parts).map(([k, v]) => [
            k,
            v.replace(/ (saltValue|hashValue)="[^"]*"/g, ' $1="<masked>"'),
          ]),
        );
      const nodeParts = await xlsxParts(oracle.file ?? new Uint8Array());
      const guestParts = await xlsxParts(guest.file ?? new Uint8Array());
      expect(mask(guestParts)).toEqual(mask(nodeParts));
      const sheets = [
        ['xl/worksheets/sheet1.xml', 's3cret pässwörd ✓', '100000'],
        ['xl/worksheets/sheet2.xml', 'k', '7'],
      ] as const;
      for (const [name, password, spin] of sheets) {
        const element = /<sheetProtection [^>]*>/.exec(guestParts[name] ?? '')?.[0] ?? '';
        const attrs = Object.fromEntries(
          [...element.matchAll(/ (\w+)="([^"]*)"/g)].map((m) => [m[1], m[2]]),
        );
        expect(attrs).toMatchObject({ algorithmName: 'SHA-512', spinCount: spin });
        expect(Buffer.from(attrs.saltValue ?? '', 'base64')).toHaveLength(16);
        expect(Buffer.from(attrs.hashValue ?? '', 'base64')).toHaveLength(64);
        expect(attrs.hashValue).toBe(
          Encryptor.convertPasswordToHash(password, 'SHA512', attrs.saltValue ?? '', Number(spin)),
        );
      }
    },
  );
});
