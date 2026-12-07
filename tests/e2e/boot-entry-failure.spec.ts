import { type Route, expect, test } from '@playwright/test';
import { expectEntryFetchFailureIsVisible, servedEntryPath } from './helpers/boot-entry-failure.ts';

test.describe('entry module fetch failure (#627)', () => {
  test('a failed entry fetch ends in a visible error, Reload recovers', async ({ page }) => {
    test.setTimeout(120_000);
    await expectEntryFetchFailureIsVisible(page);
  });

  test('a slow entry fetch keeps the skeleton and never shows the error', async ({ page }) => {
    test.setTimeout(120_000);
    await page.addInitScript(() => {
      new MutationObserver(() => {
        if (document.getElementById('rf-boot')?.getAttribute('data-boot') === 'entry-failed') {
          (globalThis as { entryFailedSeen?: boolean }).entryFailedSeen = true;
        }
      }).observe(document, { subtree: true, attributes: true, attributeFilter: ['data-boot'] });
    });
    const entry = await servedEntryPath(page);
    let release: (route: Route) => void = () => {};
    const held = new Promise<Route>((resolve) => {
      release = resolve;
    });
    await page.route(`**${entry}`, (route) => release(route));
    await page.goto('/', { waitUntil: 'commit' });
    const route = await held;
    await expect(page.locator('#rf-boot')).toContainText('Booting rifty');
    await route.continue();
    await expect(page.locator('[data-testid="launcher"]')).toBeVisible({ timeout: 90_000 });
    expect(
      await page.evaluate(() => (globalThis as { entryFailedSeen?: boolean }).entryFailedSeen),
    ).toBeUndefined();
  });
});
