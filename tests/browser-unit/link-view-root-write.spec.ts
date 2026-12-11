import { expect, test } from '@playwright/test';
import { gotoHarness } from './fixtures.ts';

// The link view's root write: `open(O_CREAT)` of `/` is `EISDIR` (a store's own `EINVAL` there
// read as it), never a store's other refusal masked — a closed OPFS replica stays `EPERM`.
test('link view writeFileSync("/") keeps a closed OPFS store refusal', async ({ page }) => {
  await gotoHarness(page);
  const rows = await page.evaluate(async (url) => {
    const module = await import(/* @vite-ignore */ url);
    const worker = new Worker(module.default, { type: 'module' });
    try {
      return await new Promise<string[][]>((resolve, reject) => {
        worker.onmessage = ({ data }) =>
          data.error ? reject(new Error(data.error)) : resolve(data.result);
        worker.onerror = (event) => reject(new Error(event.message));
        worker.postMessage({});
      });
    } finally {
      worker.terminate();
    }
  }, `/@fs${process.cwd()}/tests/browser-unit/fixtures/link-view-root-write-worker.ts?worker&url`);
  expect(rows).toEqual([
    ['open', 'store', '/', 'EISDIR'],
    ['open', 'store', '/child', 'ok'],
    ['open', 'view', '/', 'EISDIR'],
    ['open', 'view', '/child', 'ok'],
    ['closed', 'store', '/', 'EPERM'],
    ['closed', 'store', '/child', 'EPERM'],
    ['closed', 'view', '/', 'EPERM'],
    ['closed', 'view', '/child', 'EPERM'],
  ]);
});
