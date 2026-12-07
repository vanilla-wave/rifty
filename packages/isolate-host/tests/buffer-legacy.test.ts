/**
 * `Buffer` as a constructor/callable and `buf.slice` in the isolate guest = live Node: the parity
 * cases' programs (the in-process run is the parity runner's). Oracle: live `node`.
 */
import { expect, it } from 'vitest';
import nodeModules from '../../../tools/node-parity-runner/cases/buffer/legacy-constructor-node-modules.case.ts';
import legacy from '../../../tools/node-parity-runner/cases/buffer/legacy-constructor.case.ts';
import slice from '../../../tools/node-parity-runner/cases/buffer/slice-view.case.ts';
import { runCode } from '../src/index.ts';
import { inNode, inSandboxRuns } from './package-closure.ts';
import { nodeEval } from './support.ts';

for (const [name, code] of [
  ['the legacy constructor', legacy.code],
  ['buf.slice is a view', slice.code],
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

const files = (code: string, extra: Readonly<Record<string, string>> = {}) =>
  new Map(
    Object.entries({ 'main.js': code, ...extra }).map(([k, v]) => [k, new TextEncoder().encode(v)]),
  );

it('sandbox exec: a package calling the legacy constructor = node <file>, no DEP0005', async () => {
  const program = files(nodeModules.code, nodeModules.setup?.files);
  const oracle = inNode(program, 'main.js', 'unused');
  expect(oracle, oracle.stderr).toMatchObject({ exitCode: 0, stderr: '' });
  const [guest] = await inSandboxRuns(program, 'main.js', [[]]);
  expect(guest).toEqual({ stdout: oracle.stdout, stderr: '', exitCode: 0 });
});

// Declared (compat buffer.md row `new Buffer`): Node warns once per process for a caller outside
// node_modules (a stack walk); rifty has no caller test and never warns (ADR-0574 §Corrections:
// the manager's 2026-12-06 extension of the DEP0169 ceiling; the user may overturn).
it('declared: no DEP0005 for a caller outside node_modules (pinned: runtime-js/node-modules-caller-detection)', async () => {
  const code = `new Buffer('x'); Buffer(1); console.log('ok')`;
  const oracle = await nodeEval(code);
  expect(oracle.stdout).toBe('ok\n');
  expect(oracle.stderr).toContain(
    '[DEP0005] DeprecationWarning: Buffer() is deprecated due to security and usability issues.',
  );
  const result = await runCode(code);
  expect({ stdout: result.stdout, stderr: result.stderr, exitCode: result.exitCode }).toEqual({
    stdout: 'ok\n',
    stderr: '',
    exitCode: 0,
  });
});
