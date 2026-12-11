import { execFileSync } from 'node:child_process';
import {
  ABORT_SIGNAL_DECLARED_CS,
  ABORT_SIGNAL_DECLARED_NODE,
  ABORT_SIGNAL_DECLARED_PROGRAM,
  ABORT_SIGNAL_ENGINE_FACTS_PROGRAM,
  ABORT_SIGNAL_PARITY_PROGRAM,
} from '../browser-unit/fixtures/abort-signal-patch-programs.ts';
import { expect, test } from './fixtures/test.ts';

function runNodeJson(code: string): Record<string, unknown> {
  const stdout = execFileSync(process.execPath, ['-e', code], {
    encoding: 'utf8',
    env: {},
    timeout: 30_000,
  });
  return JSON.parse(stdout.trim()) as Record<string, unknown>;
}

test('Cs AbortSignal.prototype patch: engine facts, parity rows, and declared divergences (no-COI SDK)', async ({
  page,
}) => {
  test.setTimeout(180_000);
  const root = process.cwd().replaceAll('\\', '/');
  const parityOracle = runNodeJson(ABORT_SIGNAL_PARITY_PROGRAM);
  const declaredOracle = runNodeJson(ABORT_SIGNAL_DECLARED_PROGRAM);
  expect(declaredOracle).toEqual(ABORT_SIGNAL_DECLARED_NODE);

  await page.goto('/no-coi-harness.html');
  const observed = await page.evaluate(
    async ({ root, engineFacts, parity, declared }) => {
      const { createSandbox } = await import(`/@fs${root}/packages/rifty/src/index.ts`);
      const sandbox = await createSandbox({
        requireCrossOriginIsolation: false,
        skipServiceWorker: true,
        toolchain: {
          workerUrl: `/@fs${root}/packages/workbench/src/workers/no-coi-toolchain-worker.ts`,
        },
      });
      try {
        await sandbox.fs.writeFile('/as/engine-facts.cjs', engineFacts);
        await sandbox.fs.writeFile('/as/parity.cjs', parity);
        await sandbox.fs.writeFile('/as/declared.cjs', declared);
        const project = sandbox.project({ root: '/as' });
        const run = async (file: string) => {
          const done = await project.run(`node ${file}`).completion;
          return { stdout: done.stdout, stderr: done.stderr, exitCode: done.exitCode };
        };
        return {
          facts: await run('engine-facts.cjs'),
          parity: await run('parity.cjs'),
          declared: await run('declared.cjs'),
        };
      } finally {
        sandbox.dispose();
      }
    },
    {
      root,
      engineFacts: ABORT_SIGNAL_ENGINE_FACTS_PROGRAM,
      parity: ABORT_SIGNAL_PARITY_PROGRAM,
      declared: ABORT_SIGNAL_DECLARED_PROGRAM,
    },
  );

  expect(observed.facts.exitCode, observed.facts.stderr).toBe(0);
  expect(JSON.parse(observed.facts.stdout.trim())).toEqual({
    atTargetRegistrationOrder: true,
    stopFlagPersistsOnNonDom: true,
    stopPropagationDoesNotStopSameTarget: true,
    reportErrorRoutesRescuedThrow: true,
  });

  expect(observed.parity.exitCode, observed.parity.stderr).toBe(0);
  expect(JSON.parse(observed.parity.stdout.trim())).toEqual(parityOracle);

  expect(observed.declared.exitCode, observed.declared.stderr).toBe(0);
  expect(JSON.parse(observed.declared.stdout.trim())).toEqual(ABORT_SIGNAL_DECLARED_CS);
});
