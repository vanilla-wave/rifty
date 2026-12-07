import { expect, test } from '@playwright/test';

/**
 * #627: the page (`registerServiceWorker`, type module before #630) and Workbench both register
 * `/sw.js`. A type unlike the active worker's is an update, so each load installed
 * and claimed two new versions; a navigation overlapping the second failed its entry
 * assets (#627, built playground locally: 5/100 on the parent, 0/100 after).
 * Cold load + reload must keep the one installed version. CDP: Chromium only.
 */
test('a cold load and a reload keep the one installed service worker version', async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'service worker versions are read over CDP');
  test.setTimeout(120_000);
  const cdp = await page.context().newCDPSession(page);
  const versions = new Map<string, string>();
  cdp.on('ServiceWorker.workerVersionUpdated', ({ versions: updated }) => {
    for (const version of updated) versions.set(version.versionId, version.status);
  });
  await cdp.send('ServiceWorker.enable');

  const launcher = page.locator('[data-testid="launcher"]');
  await page.goto('/');
  await expect(launcher).toBeVisible({ timeout: 90_000 });
  await page.reload();
  await expect(launcher).toBeVisible({ timeout: 90_000 });

  const registration = await page.evaluate(async () => {
    const current = await navigator.serviceWorker.getRegistration();
    return {
      installing: current?.installing?.state ?? null,
      waiting: current?.waiting?.state ?? null,
      active: current?.active?.state ?? null,
    };
  });
  expect(registration).toEqual({ installing: null, waiting: null, active: 'activated' });
  expect([...versions]).toEqual([[expect.any(String), 'activated']]);
});
