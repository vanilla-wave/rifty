import { registryLock } from '../registry-locks/locks.ts';
import { expect, test } from './fixtures/test.ts';

test('agent project runs and rebuilds installed Vite with its file policy', async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto('/no-coi-harness.html');
  const observed = await page.evaluate(
    async ({ root, packageLock }) => {
      const { createSandbox } = await import(`/@fs${root}/packages/rifty/src/index.ts`);
      const { agentInstalledBuildScenario } = await import(
        `/@fs${root}/tests/integration/fixtures/no-coi-packed-toolchain-consumer/src/agent-installed-scenario.ts`
      );
      const sandbox = await createSandbox({
        requireCrossOriginIsolation: false,
        serviceWorkerUrl: '/sw.js',
        toolchain: {
          workerUrl: `/@fs${root}/packages/workbench/src/workers/no-coi-toolchain-worker.ts`,
        },
      });
      try {
        return {
          coi: crossOriginIsolated,
          result: await agentInstalledBuildScenario(sandbox, '/npm-registry', packageLock),
        };
      } finally {
        sandbox.dispose();
      }
    },
    {
      root: process.cwd().replaceAll('\\', '/'),
      packageLock: registryLock('nocoi-vite-7.3.6'),
    },
  );
  expect(observed.coi).toBe(false);
  expect(observed.result.version).toBe('7.3.6');
  for (const result of [observed.result.first, observed.result.rebuild]) {
    expect(result).toMatchObject({
      status: 'exited',
      exitCode: 0,
      worker: 'retained',
      effects: { applied: 'yes', persistence: 'flushed' },
    });
  }
  expect(observed.result.firstOutput.join('\n')).toContain('agent-first-build');
  expect(observed.result.output.join('\n')).toContain('agent-edited-build');
  expect(observed.result.output.join('\n')).not.toContain('agent-first-build');
  expect(observed.result.stopped.status).toBe('cancelled');
  expect(observed.result.afterStop).toMatchObject({ status: 'exited', exitCode: 0 });
  expect(observed.result.afterStopOutput.join('\n')).toContain('agent-after-stop');
  expect(observed.result.afterStopOutput.join('\n')).not.toContain('agent-edited-build');
  expect(observed.result.forbidden.exitCode).not.toBe(0);
  expect(observed.result.retained).toBe('keep');
  expect(observed.result.next).toMatchObject({
    status: 'exited',
    exitCode: 0,
    stdout: '/agent-build\nafter-build\n',
  });
});
