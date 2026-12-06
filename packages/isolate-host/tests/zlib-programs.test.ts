/**
 * ADR-0573 unit 3, isolate half: real programs over `node:zlib`, each run by the sandbox (`exec`) and
 * by live Node over the same files; stdout (every output file's size and sha256), stderr and the exit
 * code compared whole. Programs: fixtures/zlib-programs.
 */
import { readFileSync, readdirSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { closureFiles, inNode, inSandbox, inSandboxRuns } from './package-closure.ts';

const here = dirname(fileURLToPath(import.meta.url));
const DIR = join(here, 'fixtures/zlib-programs');
const fromHost = createRequire(join(here, '../package.json'));
const pkgDir = (req: NodeJS.Require, name: string): string =>
  realpathSync(dirname(req.resolve(`${name}/package.json`)));
const exceljs = pkgDir(fromHost, 'exceljs');
/** archiver 5.3.2 is exceljs 4.4.0's; pdfkit the host's dev dependency. */
const PACKAGES: Readonly<Record<string, string>> = {
  archiver: pkgDir(createRequire(join(exceljs, 'package.json')), 'archiver'),
  pdfkit: pkgDir(fromHost, 'pdfkit'),
};
const PROGRAMS: Readonly<Record<string, readonly string[]>> = {
  'archive.js': ['archiver'],
  'pdf.js': ['pdfkit'],
  'fs-pipes.js': [],
  'pipeline.js': [],
  'large.js': [],
  'one-shots.js': [],
  'errors.js': [],
  'dictionary.js': [],
  'surface.js': [],
};
/**
 * Not compared whole: one row a run (`members.js`, `scheduling.js`), a cost row (`concurrent.js`), pinned
 * gaps (`gaps.js`, `kmaxlength.js`).
 */
const OWN = ['members.js', 'scheduling.js', 'concurrent.js', 'gaps.js', 'kmaxlength.js'];

const shape = (o: { stdout: string; stderr: string; exitCode: number | null }) => ({
  exitCode: o.exitCode,
  stdout: o.stdout,
  stderr: o.stderr,
});

/**
 * A run with its fatal report cut to the error's own lines (name, code, message): the report's source
 * header, frames (Node's are `node:` builtins) and `Node.js` trailer are the report's, on every host
 * (backlog runtime-js/fatal-report-node-shape, runtime-js/process-versions-node-honesty), not zlib's.
 */
const fatalShape = (o: { stdout: string; stderr: string; exitCode: number | null }) => ({
  ...shape(o),
  stderr:
    o.exitCode === 0
      ? o.stderr
      : (/^\w*Error \[\w+\]: [^\n]*(?:\n(?!\n| {4}at | \{)[^\n]*)*/m.exec(o.stderr)?.[0] ??
        o.stderr),
});
const FATAL = [
  'Error [ERR_INTERNAL_ASSERTION]: zlib binding closed',
  'This is caused by either a bug in Node.js or incorrect usage of Node.js internals.',
  'Please open an issue with this stack trace at https://github.com/nodejs/node/issues',
].join('\n');

function filesOf(program: string): Map<string, Uint8Array> {
  const files = new Map<string, Uint8Array>();
  for (const name of PROGRAMS[program] ?? [])
    for (const [path, data] of closureFiles(name, PACKAGES[name] as string)) files.set(path, data);
  files.set('lib.js', readFileSync(join(DIR, 'lib.js')));
  files.set(program, readFileSync(join(DIR, program)));
  files.set('package.json', new TextEncoder().encode('{}\n'));
  files.set('out/.keep', new Uint8Array());
  return files;
}

describe('node:zlib programs vs Node (isolate host)', () => {
  it('every fixture program is listed', () => {
    expect(
      readdirSync(DIR)
        .filter((f) => f !== 'lib.js')
        .sort(),
    ).toEqual([...Object.keys(PROGRAMS), ...OWN].sort());
  });
  for (const program of Object.keys(PROGRAMS))
    it(`${program} = Node`, { timeout: 180_000 }, async () => {
      const files = filesOf(program);
      const node = inNode(files, program, 'out/none');
      expect(node.exitCode, node.stderr).toBe(0);
      const rifty = await inSandbox(files, program, 'out/none');
      expect(shape(rifty)).toEqual(shape(node));
    });
});

describe('flush, params, reset, close in every state vs Node (isolate host)', () => {
  it('every row = Node', { timeout: 300_000 }, async () => {
    const files = filesOf('members.js');
    const rows = inNode(files, 'members.js', '').stdout.trim().split('\n');
    expect(rows.length).toBe(35);
    const node = rows.map((row) => fatalShape(inNode(files, 'members.js', row)));
    const rifty = (
      await inSandboxRuns(
        files,
        'members.js',
        rows.map((r) => [r]),
      )
    ).map(fatalShape);
    expect(rifty).toEqual(node);
    // Two rows end in Node's own uncaught ERR_INTERNAL_ASSERTION (params' flush callback after close).
    expect(node.filter((r) => r.exitCode !== 0).map((r) => r.stderr)).toEqual([FATAL, FATAL]);
  });
});

/**
 * An async write takes async fs's turns (`fs-io-turn.ts`): its work in an immediate, its callback in the
 * next I/O completion turn, as Node's pool round trip. Serial, no pool: pinned rows, with their owners.
 */
describe('async completion order vs Node (isolate host)', () => {
  const PINNED: Readonly<Record<string, string>> = {
    // backlog runtime-js/isolate-guest-no-thread-pool
    'concurrent one-shots': 'long short\n',
    // backlog runtime-js/fs-async-op-io-rounds: readFile is one round here
    'gzip beside readFile': 'readFile gzip\n',
  };
  it('every row = Node, but the pinned ones', { timeout: 120_000 }, async () => {
    const files = filesOf('scheduling.js');
    const rows = inNode(files, 'scheduling.js', '').stdout.trim().split('\n');
    expect(rows).toEqual(['deflate beside immediates', ...Object.keys(PINNED)]);
    const node = rows.map((row) => shape(inNode(files, 'scheduling.js', row)));
    const rifty = (
      await inSandboxRuns(
        files,
        'scheduling.js',
        rows.map((r) => [r]),
      )
    ).map(shape);
    rows.forEach((row, i) => {
      const pinned = PINNED[row];
      if (pinned === undefined) expect(rifty[i], row).toEqual(node[i]);
      else {
        expect(rifty[i], row).toEqual({ exitCode: 0, stdout: pinned, stderr: '' });
        expect(node[i]?.stdout, row).not.toBe(pinned);
      }
    });
  });
});

/**
 * Every queued write's state is alive before the first completes (no pool; backlog
 * runtime-js/isolate-guest-no-thread-pool): many concurrent one-shots slow down superlinearly. Measured
 * 2026-12-06, linux-x64, approximate: 500 at about 0.6 s (Node 0.09), 1000 at 1.8 s (Node 0.11; 2.4–31 s
 * under a load average of 40–80), 2000 at 21 s. Here 500, below that knee; the bound catches a tenfold
 * worsening, not the edge.
 */
describe('many concurrent one-shots (isolate host): Node bytes, cost watched', () => {
  it('concurrent.js 500: = Node, under 5 s', { timeout: 120_000 }, async () => {
    const files = filesOf('concurrent.js');
    const node = inNode(files, 'concurrent.js', '500');
    expect(node.exitCode, node.stderr).toBe(0);
    const started = Date.now();
    const rifty = await inSandbox(files, 'concurrent.js', '500');
    const ms = Date.now() - started;
    expect(shape(rifty)).toEqual(shape(node));
    // physical: observed 900ms, margin 5× (2026-12-06 linux-x64, this row three runs 862–982 ms)
    expect(ms).toBeLessThan(5_000);
  });
});

// Node's option validation runs first (ERR_BROTLI_INVALID_PARAM as Node); the handle is the gap.
describe('brotli and zstd (isolate host): named gaps, pinned', () => {
  it(
    'gaps.js: NotImplementedError at the handle, owner runtime-js/zlib-brotli-zstd',
    { timeout: 60_000 },
    async () => {
      const rifty = await inSandbox(filesOf('gaps.js'), 'gaps.js', 'out/none');
      expect(shape(rifty)).toEqual({
        exitCode: 0,
        stderr: '',
        stdout: [
          'brotliCompressSync threw NotImplementedError undefined undefined "Not implemented: isolate-host.zlib.BrotliCompress (no engine; backlog runtime-js/zlib-brotli-zstd)" isolate-host.zlib.BrotliCompress',
          'brotliDecompressSync threw NotImplementedError undefined undefined "Not implemented: isolate-host.zlib.BrotliDecompress (no engine; backlog runtime-js/zlib-brotli-zstd)" isolate-host.zlib.BrotliDecompress',
          'zstdCompressSync threw NotImplementedError undefined undefined "Not implemented: isolate-host.zlib.ZstdCompress (no engine; backlog runtime-js/zlib-brotli-zstd)" isolate-host.zlib.ZstdCompress',
          'zstdDecompressSync threw NotImplementedError undefined undefined "Not implemented: isolate-host.zlib.ZstdDecompress (no engine; backlog runtime-js/zlib-brotli-zstd)" isolate-host.zlib.ZstdDecompress',
          'createBrotliCompress threw NotImplementedError undefined undefined "Not implemented: isolate-host.zlib.BrotliCompress (no engine; backlog runtime-js/zlib-brotli-zstd)" isolate-host.zlib.BrotliCompress',
          'createBrotliDecompress threw NotImplementedError undefined undefined "Not implemented: isolate-host.zlib.BrotliDecompress (no engine; backlog runtime-js/zlib-brotli-zstd)" isolate-host.zlib.BrotliDecompress',
          'createZstdCompress threw NotImplementedError undefined undefined "Not implemented: isolate-host.zlib.ZstdCompress (no engine; backlog runtime-js/zlib-brotli-zstd)" isolate-host.zlib.ZstdCompress',
          'createZstdDecompress threw NotImplementedError undefined undefined "Not implemented: isolate-host.zlib.ZstdDecompress (no engine; backlog runtime-js/zlib-brotli-zstd)" isolate-host.zlib.ZstdDecompress',
          'new BrotliCompress threw NotImplementedError undefined undefined "Not implemented: isolate-host.zlib.BrotliCompress (no engine; backlog runtime-js/zlib-brotli-zstd)" isolate-host.zlib.BrotliCompress',
          'new ZstdDecompress threw NotImplementedError undefined undefined "Not implemented: isolate-host.zlib.ZstdDecompress (no engine; backlog runtime-js/zlib-brotli-zstd)" isolate-host.zlib.ZstdDecompress',
          'brotliCompress invalid param threw RangeError ERR_BROTLI_INVALID_PARAM undefined "9999 is not a valid Brotli parameter" ',
          'brotliCompress threw NotImplementedError undefined undefined "Not implemented: isolate-host.zlib.BrotliCompress (no engine; backlog runtime-js/zlib-brotli-zstd)"',
          '',
        ].join('\n'),
      });
    },
  );
});

/**
 * Node's zlib reads `kMaxLength` from `require('buffer')` at load, so a patch made before bounds its
 * output (test-zlib-kmaxlength-rangeerror). The guest's zlib reads the stream core's `buffer` binding
 * (2^53 - 1, Node's value) and rifty's `buffer` has no `kMaxLength` (backlog runtime-js/buffer-pending-statics).
 */
describe('a patched buffer.kMaxLength (isolate host): pinned', () => {
  it(
    'kmaxlength.js: not read by zlib, owner runtime-js/buffer-pending-statics',
    { timeout: 60_000 },
    async () => {
      const files = filesOf('kmaxlength.js');
      const rifty = shape(await inSandbox(files, 'kmaxlength.js', 'out/none'));
      expect(rifty).toEqual({
        exitCode: 0,
        stderr: '',
        stdout: 'kMaxLength undefined\ngunzipSync 256\ngunzip 256\n',
      });
      expect(rifty).not.toEqual(shape(inNode(files, 'kmaxlength.js', 'out/none')));
    },
  );
});
