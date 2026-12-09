/**
 * Deep equality in the isolate guest (ADR-0593): the shapes table
 * (`runtime-js/tests/fixtures/deep-equal/shapes.cjs`; the in-process lane is the parity runner,
 * the Workbench lane browser-unit `deep-equal.spec.ts`) run by `runCode` and by `node -e` of this
 * Node: stdout and exit code equal. The guest's `URL` and `Blob` are Node's classes. The declared
 * rows (`declared.cjs`): Node's and the guest's answers each as pinned in `declared.json`. Long
 * values: two equal 16 MiB `Buffer`s and 4M-element arrays compare at the default `memoryLimitMb`.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createSandbox, runCode } from '../src/index.ts';
import { nodeEval } from './support.ts';

const fixture = (name: string): string =>
  readFileSync(
    new URL(`../../runtime-js/tests/fixtures/deep-equal/${name}`, import.meta.url),
    'utf8',
  );
const SHAPES = fixture('shapes.cjs');
const DECLARED = fixture('declared.cjs');
const PINNED = JSON.parse(fixture('declared.json')) as { node: string[]; rifty: string[] };
const lines = (stdout: string): string[] => stdout.split('\n').filter((line) => line !== '');

/** Two equal long values per kind, each compared by `assert.deepStrictEqual` and `util.isDeepStrictEqual`. */
const LONG = `const assert = require('assert');
const util = require('util');
const fill = (a) => { for (let i = 0; i < a.length; i++) a[i] = i & 255; return a; };
for (const [name, make] of [
  ['buffer-16MiB', () => fill(Buffer.alloc(16 * 1024 * 1024))],
  ['array-4M', () => fill(new Array(4 * 1024 * 1024))],
]) {
  const a = make();
  const b = make();
  assert.deepStrictEqual(a, b);
  console.log(name, util.isDeepStrictEqual(a, b));
}
`;

describe('deep equality: the isolate equals node -e', () => {
  it('every row of the shapes table', { timeout: 120_000 }, async () => {
    expect(process.version).toBe('v24.16.0');
    const node = await nodeEval(SHAPES);
    const guest = await runCode(SHAPES);
    expect({ stdout: guest.stdout, exitCode: guest.exitCode }).toEqual({
      stdout: node.stdout,
      exitCode: node.code,
    });
  });

  it('the declared rows: each side as pinned', { timeout: 60_000 }, async () => {
    const node = await nodeEval(DECLARED);
    const guest = await runCode(DECLARED);
    expect(lines(node.stdout)).toEqual(PINNED.node);
    expect({ stdout: lines(guest.stdout), exitCode: guest.exitCode }).toEqual({
      stdout: PINNED.rifty,
      exitCode: 0,
    });
  });

  it(
    'long buffers and arrays compare at the default memoryLimitMb: runCode and exec',
    {
      timeout: 120_000,
    },
    async () => {
      const expected = { stdout: 'buffer-16MiB true\narray-4M true\n', exitCode: 0 };
      const run = await runCode(LONG);
      expect({ stdout: run.stdout, exitCode: run.exitCode, termination: run.termination }).toEqual(
        expected,
      );
      const sandbox = await createSandbox();
      try {
        await sandbox.writeFile('long.js', LONG);
        const exec = await sandbox.exec('long.js');
        expect({
          stdout: exec.stdout,
          exitCode: exec.exitCode,
          termination: exec.termination,
        }).toEqual(expected);
      } finally {
        await sandbox.destroy();
      }
    },
  );
});
