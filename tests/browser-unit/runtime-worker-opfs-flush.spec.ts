import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url)).replace(/\/$/u, '');

// The runtime worker's fs receipt drains the OPFS store under the link view (ADR-0596): the view
// itself has no `flush`, so asking it reported `memory` and skipped the drain.
test('runtime worker on OPFS reports a flushed fs receipt', async ({ page }) => {
  await page.goto('/unit-harness.html');

  const effects = await page.evaluate(
    async ({ root, namespace }) => {
      const host = (await import(
        /* @vite-ignore */ `/@fs${root}/packages/runtime-js/src/host.ts`
      )) as {
        spawnRuntime(options: {
          readonly workerUrl: string;
          readonly storage: { readonly namespace: string; readonly persistence: 'required' };
        }): {
          readonly fs: {
            writeFile(path: string, data: string): Promise<void>;
            flush(): Promise<unknown>;
          };
          dispose(): void;
        };
      };
      const runtime = host.spawnRuntime({
        workerUrl: `/@fs${root}/packages/runtime-js/src/worker-entry.ts`,
        storage: { namespace, persistence: 'required' },
      });
      try {
        await runtime.fs.writeFile('/flush-probe.txt', 'kept');
        return await runtime.fs.flush();
      } finally {
        runtime.dispose();
      }
    },
    { root: repoRoot, namespace: `runtime-flush-${Date.now()}` },
  );

  expect(effects).toEqual({ applied: 'yes', persistence: 'flushed' });
});
