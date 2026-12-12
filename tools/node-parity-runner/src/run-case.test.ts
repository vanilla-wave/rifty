import { expect, it } from 'vitest';
import { runCase } from './run-case.ts';

const oracleFailure = `
  if (!require('node:process').versions.rifty) throw new Error('oracle-only');
`;

it('reports an oracle failure after the concurrent guest releases the console', async () => {
  const warn = console.warn;
  const result = await runCase('oracle', {
    code: `${oracleFailure}setTimeout(() => {}, 300);`,
  });
  expect(console.warn).toBe(warn);
  expect(result.error).toContain('oracle-only');
});

it('preserves both failures when an accessor-backed global also leaks', async () => {
  const original = globalThis.Buffer;
  try {
    await expect(
      runCase('both', {
        code: `${oracleFailure}
        globalThis.Buffer = class Replacement extends globalThis.Buffer {};
        throw new Error('rifty-only');
      `,
      }),
    ).rejects.toThrow(/both.*leaked.*oracle-only.*rifty-only/s);
  } finally {
    globalThis.Buffer = original;
  }
});
