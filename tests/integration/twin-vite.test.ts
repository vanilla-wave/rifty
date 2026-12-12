import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

// Release the kernel and Rolldown's shared memory before starting the next tree.
const driver = fileURLToPath(new URL('./fixtures/twin-vite.mts', import.meta.url));
for (const tree of ['vite7-npm', 'vite7-pnpm', 'vite8-npm', 'vite8-pnpm']) {
  it(`matches the native awaited build on ${tree}`, () => {
    const result = execFileSync(process.execPath, ['--import', 'tsx', driver, tree], {
      encoding: 'utf8',
      timeout: 90_000,
    });
    expect(result.trim()).toBe(`${tree} matched 3 files`);
  }, 100_000);
}
