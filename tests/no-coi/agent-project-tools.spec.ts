import { expect, test } from './fixtures/test.ts';
const root = process.cwd().replaceAll('\\', '/');

// The sandbox agent host honors `AgentFiles.read`'s non-text contract (NonTextFileError), so
// `@riftydev/agent/project-tools` grep skips binary and non-UTF-8 files over a real sandbox.
test('project-tools grep skips non-text files of the sandbox agent host', async ({ page }) => {
  await page.goto('/no-coi-harness.html');
  const value = await page.evaluate(async (root) => {
    const { createSandbox } = await import(`/@fs${root}/packages/rifty/src/index.ts`);
    const { createSandboxAgentHost } = await import(`/@fs${root}/packages/agent/src/index.ts`);
    const { grep, glob, NonTextFileError } = await import(
      `/@fs${root}/packages/agent/src/project-tools/index.ts`
    );
    const sandbox = await createSandbox({
      requireCrossOriginIsolation: false,
      skipServiceWorker: true,
      storage: { persistence: 'ephemeral' },
      toolchain: {
        workerUrl: `/@fs${root}/packages/workbench/src/workers/no-coi-toolchain-worker.ts`,
      },
    });
    try {
      await sandbox.fs.writeFile('/p/src/a.ts', 'const hit = 1;\n');
      await sandbox.fs.writeFile('/p/src/blob.bin', new Uint8Array([104, 105, 116, 0]));
      await sandbox.fs.writeFile('/p/src/latin1.txt', new Uint8Array([104, 105, 116, 0xff]));
      const host = createSandboxAgentHost({
        sandbox,
        project: { root: '/p' },
        mode: () => 'commands',
      });
      const files = host.capabilities().files;
      if (!files) throw new Error('sandbox host has no files capability');
      const project = { files, root: '/p' };
      const rejected = await Promise.all(
        ['/p/src/blob.bin', '/p/src/latin1.txt'].map((path) =>
          files.read(path).then(
            () => 'read',
            (error: unknown) => error instanceof NonTextFileError,
          ),
        ),
      );
      const found = await grep(project, { pattern: 'hit' });
      const globbed = await glob(project, 'src/*.{bin,txt}');
      await host.close();
      return { rejected, found, globbed };
    } finally {
      sandbox.dispose();
    }
  }, root);
  expect(value.rejected).toEqual([true, true]);
  expect(value.found).toEqual({
    matches: [{ path: 'src/a.ts', line: 1, text: 'const hit = 1;' }],
    capped: false,
  });
  expect(value.globbed.paths.sort()).toEqual(['src/blob.bin', 'src/latin1.txt']);
});
