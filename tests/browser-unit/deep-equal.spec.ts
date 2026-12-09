import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { bootOwner, closeOwner, execLine, gotoHarness, writeOwnerFile } from './fixtures.ts';

// ADR-0593, COI Workbench host (kernel child `node`): the deep equality shapes table
// (`runtime-js/tests/fixtures/deep-equal/shapes.cjs`; in-process lane: parity
// `assert/deep-equal-shapes`; isolate: `isolate-host/tests/deep-equal.test.ts`) against live Node
// over the same file. The host's own classes: `URL` (Chromium's) equals Node; `Blob` and
// `CryptoKey` are declared rows, pinned and each still unlike Node, as is a `node:vm` context array
// (its `constructor` is the host's). The declared rows of every host
// (`declared.cjs`): each side as pinned in `declared.json`. Two equal 64 MiB `Buffer`s compare.

const SHAPES_FILE = new URL(
  '../../packages/runtime-js/tests/fixtures/deep-equal/shapes.cjs',
  import.meta.url,
);
const SHAPES = readFileSync(SHAPES_FILE, 'utf8');
const DECLARED = readFileSync(new URL('declared.cjs', SHAPES_FILE), 'utf8');
const PINNED = JSON.parse(readFileSync(new URL('declared.json', SHAPES_FILE), 'utf8')) as {
  node: string[];
  rifty: string[];
};
/** Declared (`backlog/runtime-js/vm-membrane-array-host-constructor`): a context array's `constructor` is the host's. */
const VM_ARRAY = `const vm = require('vm');
const util = require('util');
const a = vm.runInNewContext('[1]');
console.log(a.constructor === Array, util.isDeepStrictEqual(a, [1]));
const ctx = vm.createContext();
console.log(util.isDeepStrictEqual(vm.runInContext('[1]', ctx), vm.runInContext('[1]', ctx)));
`;
const LONG = `const a = Buffer.alloc(64 * 1024 * 1024, 7);
const b = Buffer.alloc(64 * 1024 * 1024, 7);
require('assert').deepStrictEqual(a, b);
console.log('buffer-64MiB', require('util').isDeepStrictEqual(a, b));
`;
/**
 * Declared (compat modules.md, `backlog/runtime-js/deep-equal-host-web-classes`): Node's `Blob`
 * keeps its size and type in own enumerable symbol keys, the strict and partial comparisons read
 * them; the host's `Blob` has no own keys. Node's line → the Workbench's.
 */
const BLOB_ROWS: Readonly<Record<string, string>> = {
  'blob-size T F F F': 'blob-size T T T T',
  'blob-type T F F F': 'blob-type T T T T',
};
/** Two distinct `CryptoKey`s: a host key's material is not readable synchronously (compat ❌). */
const CRYPTO_KEY = `const { subtle } = globalThis.crypto;
const util = require('util');
const key = () => subtle.generateKey({ name: 'HMAC', hash: 'SHA-256' }, true, ['sign']);
(async () => {
  const a = await key();
  const b = await key();
  try { console.log(util.isDeepStrictEqual(a, b)); } catch (e) { console.log(e.name, e.message); }
  console.log(util.isDeepStrictEqual(a, a), util.isDeepStrictEqual({ k: a }, { k: a }));
})();
`;
const RUNNER = `const { spawn } = require('node:child_process');
const child = spawn('node', process.argv.slice(2), { cwd: require('node:path').resolve('de'), stdio: ['ignore', 'pipe', 'pipe'] });
let stdout = '';
let stderr = '';
child.stdout.setEncoding('utf8').on('data', (chunk) => { stdout += chunk; });
child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk; });
child.on('close', (exitCode) => {
  process.stdout.write('@@DE' + JSON.stringify({ stdout, stderr, exitCode }) + 'DE@@\\n');
});
`;

const live = (code: string): { stdout: string; exitCode: number | null } => {
  expect(process.version).toBe('v24.16.0');
  const r = spawnSync(process.execPath, ['-e', code], { encoding: 'utf8', env: {} });
  return { stdout: r.stdout, exitCode: r.status };
};

test('deep equality: the shapes table and the host classes (COI Workbench)', async ({ page }) => {
  test.setTimeout(300_000);
  const node = live(SHAPES);
  const nodeKey = live(CRYPTO_KEY);
  const nodeDeclared = live(DECLARED);
  const nodeVmArray = live(VM_ARRAY);
  await gotoHarness(page);
  await bootOwner(page, {
    workspaceId: 'bu-deep-equal',
    template: 'hidden-empty',
    persistence: 'ephemeral',
  });
  const run = async (file: string) => {
    const r = await execLine(page, `node de-runner.cjs ${file}`);
    const json = /@@DE(.*)DE@@/su.exec(r.out)?.[1];
    if (json === undefined) throw new Error(`${file}: runner printed no result\n${r.out}`);
    return JSON.parse(json) as { stdout: string; stderr: string; exitCode: number | null };
  };
  let shapes: Awaited<ReturnType<typeof run>>;
  let cryptoKey: Awaited<ReturnType<typeof run>>;
  let declared: Awaited<ReturnType<typeof run>>;
  let long: Awaited<ReturnType<typeof run>>;
  let vmArray: Awaited<ReturnType<typeof run>>;
  try {
    await writeOwnerFile(page, '/scratch/de-runner.cjs', RUNNER);
    await writeOwnerFile(page, '/scratch/de/shapes.cjs', SHAPES);
    await writeOwnerFile(page, '/scratch/de/crypto-key.cjs', CRYPTO_KEY);
    shapes = await run('shapes.cjs');
    await writeOwnerFile(page, '/scratch/de/declared.cjs', DECLARED);
    await writeOwnerFile(page, '/scratch/de/long.cjs', LONG);
    await writeOwnerFile(page, '/scratch/de/vm-array.cjs', VM_ARRAY);
    cryptoKey = await run('crypto-key.cjs');
    declared = await run('declared.cjs');
    long = await run('long.cjs');
    vmArray = await run('vm-array.cjs');
  } finally {
    await closeOwner(page);
  }
  const nodeLines = node.stdout.split('\n');
  for (const line of Object.keys(BLOB_ROWS)) expect(nodeLines, line).toContain(line);
  const expected = nodeLines.map((line) => BLOB_ROWS[line] ?? line).join('\n');
  expect({ stdout: shapes.stdout, stderr: shapes.stderr, exitCode: shapes.exitCode }).toEqual({
    stdout: expected,
    stderr: '',
    exitCode: node.exitCode,
  });
  expect(nodeKey).toEqual({ stdout: 'false\ntrue true\n', exitCode: 0 });
  expect(cryptoKey).toEqual({
    stdout: 'NotImplementedError Not implemented: util.isDeepStrictEqual.CryptoKey\ntrue true\n',
    stderr: '',
    exitCode: 0,
  });
  const lines = (stdout: string) => stdout.split('\n').filter((line) => line !== '');
  expect(lines(nodeDeclared.stdout)).toEqual(PINNED.node);
  expect({
    stdout: lines(declared.stdout),
    stderr: declared.stderr,
    exitCode: declared.exitCode,
  }).toEqual({
    stdout: PINNED.rifty,
    stderr: '',
    exitCode: 0,
  });
  expect(long).toEqual({ stdout: 'buffer-64MiB true\n', stderr: '', exitCode: 0 });
  expect(nodeVmArray).toEqual({ stdout: 'false false\ntrue\n', exitCode: 0 });
  expect(vmArray).toEqual({ stdout: 'true true\ntrue\n', stderr: '', exitCode: 0 });
});
