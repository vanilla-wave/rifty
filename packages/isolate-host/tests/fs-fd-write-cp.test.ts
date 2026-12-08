/**
 * fd writes at a position and `cp` over an open file, in the isolate: the parity cases' programs
 * (oracle: live `node -e`), the declared fd and identity lines beside Node's, and the same over a
 * template's files (`LayeredFsSync`).
 */
import { expect, it } from 'vitest';
import {
  cpIdentity,
  cpIdentityNode,
  cpIdentityRifty,
  cpReplacedFd,
  cpReplacedFdNode,
  cpReplacedFdRifty,
} from '../../../tools/node-parity-runner/cases/fs/cp-replaced-fd-program.ts';
import cpReplacesFile from '../../../tools/node-parity-runner/cases/fs/cp-replaces-file.case.ts';
import append from '../../../tools/node-parity-runner/cases/fs/fd-append-positional-write.case.ts';
import positions from '../../../tools/node-parity-runner/cases/fs/fd-position-values.case.ts';
import offsetForms from '../../../tools/node-parity-runner/cases/fs/fd-write-offset-forms.case.ts';
import zeroLength from '../../../tools/node-parity-runner/cases/fs/fd-write-zero-length.case.ts';
import { createSandbox, registerTemplate, runCode } from '../src/index.ts';
import { smallArtifact } from './small-template.ts';
import { nodeEval } from './support.ts';

const clean = (stdout: string) => ({ stdout, stderr: '', exitCode: 0 });
const seen = ({ stdout, stderr, exitCode }: Awaited<ReturnType<typeof runCode>>) => ({
  stdout,
  stderr,
  exitCode,
});
const LONG = { timeoutMs: 30_000 };

const programs = [
  ['zero-length writes', zeroLength.code],
  ['position values', positions.code],
  ['view write offset forms', offsetForms.code],
  ['positional writes on an append fd', append.code],
  ['cp over an open file', cpReplacesFile.code],
] as const;

for (const [name, code] of programs)
  it(`${name}: as live node, in runCode and a sandbox`, async () => {
    const node = await nodeEval(code);
    expect(node.code).toBe(0);
    expect(seen(await runCode(code, LONG))).toEqual(clean(node.stdout));
    const sandbox = await createSandbox();
    try {
      await sandbox.writeFile('/workspace/main.js', code);
      expect(seen(await sandbox.exec('/workspace/main.js', LONG))).toEqual(clean(node.stdout));
    } finally {
      await sandbox.destroy();
    }
  });

it('the fd of a replaced file is ENOENT, its identity stays (declared, beside Node)', async () => {
  expect((await nodeEval(cpReplacedFd)).stdout).toBe(cpReplacedFdNode);
  expect((await nodeEval(cpIdentity)).stdout).toBe(cpIdentityNode);
  expect(seen(await runCode(cpReplacedFd, LONG))).toEqual(clean(cpReplacedFdRifty));
  expect(seen(await runCode(cpIdentity, LONG))).toEqual(clean(cpIdentityRifty));
});

it("the same over a template's files", async () => {
  const code = `const fs = require('node:fs');
process.chdir('/node_modules/pkg');
const read = (fd) => { try { return fs.readFileSync(fd, 'latin1'); } catch (e) { return e.code; } };
(async () => {
  const f = fs.openSync('t/f', 'r+');
  console.log(fs.writeSync(f, Buffer.alloc(0), 0, 0, 100), fs.statSync('t/f').size);
  const a = fs.openSync('t/f', 'a+');
  fs.readSync(a, Buffer.alloc(2), 0, 2, null);
  fs.writeSync(a, 'Z', 0);
  console.log(read(a), fs.readFileSync('t/f', 'latin1'));
  fs.writeSync(f, 'Y', NaN);
  console.log(fs.readFileSync('t/f', 'latin1'));
  const g = fs.openSync('t/g', 'r');
  const keep = fs.openSync('t/keep', 'r');
  await fs.promises.cp('s', 't', { recursive: true });
  console.log(read(f), read(a), read(g), read(keep), fs.readFileSync('t/f', 'latin1'), fs.readFileSync('t/g', 'latin1'));
})();
`;
  const template = await registerTemplate(
    smallArtifact({
      'pkg/s/f': 'NEW',
      'pkg/s/g': 'G-NEW',
      'pkg/t/f': 'OLDER',
      'pkg/t/g': 'G-OLDER',
      'pkg/t/keep': 'KEEP',
    }),
  );
  const sandbox = await createSandbox({ template });
  try {
    await sandbox.writeFile('/workspace/main.js', code);
    expect(seen(await sandbox.exec('/workspace/main.js', LONG))).toEqual(
      clean('0 5\nDERZ OLDERZ\nYLDERZ\nENOENT ENOENT ENOENT KEEP NEW G-NEW\n'),
    );
  } finally {
    await sandbox.destroy();
  }
});
