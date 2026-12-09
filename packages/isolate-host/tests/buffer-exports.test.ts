/**
 * `node:buffer`'s export list, `constants`, `kMaxLength`/`kStringMaxLength`, `transcode` and the
 * allocation refusals in the isolate guest = live Node: the parity cases' programs (the in-process run
 * is the parity runner's), the ES module form, and the two measured consumers over their installed
 * closures — tar@8.1.3 `extractSync` of a gzip archive, jimp@2.3.0 reading a PNG (CommonJS and ESM).
 */
import { readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import allocMaxLength from '../../../tools/node-parity-runner/cases/buffer/alloc-max-length.case.ts';
import exportListEsm from '../../../tools/node-parity-runner/cases/buffer/module-export-list-esm.case.ts';
import exportList from '../../../tools/node-parity-runner/cases/buffer/module-export-list.case.ts';
import transcode from '../../../tools/node-parity-runner/cases/buffer/transcode.case.ts';
import { runCode } from '../src/index.ts';
import { type Outcome, closureFiles, inNode, inSandbox, inSandboxRuns } from './package-closure.ts';
import { nodeEval } from './support.ts';

const here = dirname(fileURLToPath(import.meta.url));
const fromHost = createRequire(join(here, '../package.json'));
const pkgDir = (name: string): string =>
  realpathSync(dirname(fromHost.resolve(`${name}/package.json`)));
const encode = (text: string) => new TextEncoder().encode(text);

for (const [name, code] of [
  ['the export list and constants', exportList.code],
  ['transcode', transcode.code],
  ['allocations at and past kMaxLength', allocMaxLength.code],
] as const) {
  it(`runCode: ${name} = node -e`, { timeout: 60_000 }, async () => {
    const oracle = await nodeEval(code);
    expect(oracle, oracle.stderr).toMatchObject({ code: 0, stderr: '' });
    const result = await runCode(code, { timeoutMs: 30_000 });
    expect({ stdout: result.stdout, stderr: result.stderr, exitCode: result.exitCode }).toEqual({
      stdout: oracle.stdout,
      stderr: '',
      exitCode: 0,
    });
  });
}

it('sandbox exec: node:buffer as an ES module = node main.mjs', { timeout: 60_000 }, async () => {
  const files = new Map([['main.mjs', encode(exportListEsm.code)]]);
  const oracle = inNode(files, 'main.mjs', 'unused');
  expect(oracle, oracle.stderr).toMatchObject({ exitCode: 0, stderr: '' });
  const [guest] = await inSandboxRuns(files, 'main.mjs', [[]]);
  expect(guest).toEqual({ stdout: oracle.stdout, stderr: '', exitCode: 0 });
});

const withFixture = (pkg: string, gen: string): Map<string, Uint8Array> =>
  new Map(closureFiles(pkg, pkgDir(pkg))).set(
    gen,
    readFileSync(join(here, 'fixtures/buffer-consumers', gen)),
  );

describe('consumers of buffer.constants (isolate guest = node <file>)', () => {
  for (const [pkg, gen, out] of [
    ['tar', 'tar-extract.cjs', 'out.tgz'],
    ['jimp', 'jimp-png.cjs', 'out.png'],
    ['jimp', 'jimp-png.mjs', 'out.png'],
  ] as const) {
    it(`${pkg}: ${gen}`, { timeout: 180_000 }, async () => {
      const files = withFixture(pkg, gen);
      const oracle = inNode(files, gen, out);
      expect(oracle, oracle.stderr).toMatchObject({ exitCode: 0, stderr: '' });
      const guest = await inSandbox(files, gen, out);
      const bytes = (o: Outcome) => ({ ...o, file: o.file && Buffer.from(o.file).toString('hex') });
      expect(bytes(guest)).toEqual(bytes(oracle));
    });
  }
});
