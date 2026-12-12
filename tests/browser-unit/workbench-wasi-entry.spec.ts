import { expect, test } from '@playwright/test';

// (module (import "wasi_snapshot_preview1" "proc_exit" (func (param i32)))
//   (func (export "_start") (call 0 (i32.const 42))))
const PROC_EXIT_42 =
  'AGFzbQEAAAABCAJgAX8AYAAAAiQBFndhc2lfc25hcHNob3RfcHJldmlldzEJcHJvY19leGl0AAADAgEBBwoBBl9zdGFydAABCggBBgBBKhAACw==';

test('Workbench kernel runs a WASI entry without installing Node globals', async ({ page }) => {
  await page.goto('/unit-harness.html');
  const result = await page.evaluate(
    async ({ packages, hostAssets, wasm }) => {
      const { workbenchViteHostAssets } = await import(/* @vite-ignore */ hostAssets);
      const kernel = await import(/* @vite-ignore */ `${packages}/kernel/src/index.ts`);
      const wasi: typeof import('@riftydev/runtime-wasi') = await import(
        /* @vite-ignore */ `${packages}/runtime-wasi/src/index.ts`
      );
      kernel.setKernelWorkerUrl(workbenchViteHostAssets.workers.kernel);
      const entry = new URL(`${packages}/runtime-wasi/src/worker-entry.ts`, location.href);
      const source = `
        if ("Buffer" in globalThis || "global" in globalThis) throw Error("Node globals in WASI");
        await import(${JSON.stringify(entry.href)});
      `;
      const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
      try {
        wasi.setWasiWorkerUrl(url);
        const child = wasi.createWasiProcess({ wasm: `data:application/wasm;base64,${wasm}` });
        if (child.kind !== 'worker') throw new Error('Expected a WASI worker');
        let stderr = '';
        child.stderr().on('data', (chunk: unknown) => {
          stderr += chunk instanceof Uint8Array ? new TextDecoder().decode(chunk) : String(chunk);
        });
        await new Promise<void>((resolve) => child.on('close', () => resolve()));
        return { code: child.exitCode, stderr };
      } finally {
        URL.revokeObjectURL(url);
        kernel.clearKernelDispatcher();
      }
    },
    {
      packages: `/@fs${process.cwd().replaceAll('\\', '/')}/packages`,
      hostAssets: '/src/browser-unit/workbench-vite-host-assets.ts',
      wasm: PROC_EXIT_42,
    },
  );
  expect(result).toEqual({ code: 42, stderr: '' });
});
