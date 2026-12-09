/**
 * Deep equality in the isolate guest (ADR-0593): the shapes table
 * (`runtime-js/tests/fixtures/deep-equal/shapes.cjs`; the in-process lane is the parity runner,
 * the Workbench lane browser-unit `deep-equal.spec.ts`) run by `runCode` and by `node -e` of this
 * Node: stdout and exit code equal. The guest's `URL` and `Blob` are Node's classes.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { runCode } from '../src/index.ts';
import { nodeEval } from './support.ts';

const SHAPES = readFileSync(
  new URL('../../runtime-js/tests/fixtures/deep-equal/shapes.cjs', import.meta.url),
  'utf8',
);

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
});
