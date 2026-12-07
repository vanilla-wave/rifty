/**
 * sha512/sha384 `createHash`/`createHmac`/`crypto.hash` in the isolate guest = live Node: the
 * parity cases' programs (the in-process run is the parity runner's). Oracle: live `node`.
 */
import { expect, it } from 'vitest';
import digests from '../../../tools/node-parity-runner/cases/crypto/sha512-digests.case.ts';
import api from '../../../tools/node-parity-runner/cases/crypto/sha512-hash-api.case.ts';
import hmac from '../../../tools/node-parity-runner/cases/crypto/sha512-hmac.case.ts';
import { runCode } from '../src/index.ts';
import { nodeEval } from './support.ts';

for (const [name, code] of [
  ['digests', digests.code],
  ['HMAC', hmac.code],
  ['the Hash/Hmac surface', api.code],
] as const) {
  it(`runCode: sha512/sha384 ${name} = node -e`, { timeout: 60_000 }, async () => {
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
