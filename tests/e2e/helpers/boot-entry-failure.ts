import { type Page, expect } from '@playwright/test';

/** The `<script type="module" src>` the served `index.html` boots from (dev: `/src/main.tsx`; build: hashed). */
export async function servedEntryPath(page: Page): Promise<string> {
  const html = await (await page.request.get('/')).text();
  const sources = [...html.matchAll(/<script\b[^>]*type="module"[^>]*\ssrc="([^"]+)"/gu)]
    .map((match) => match[1] ?? '')
    .filter((src) => src !== '/@vite/client');
  expect(sources, 'index.html must carry exactly one entry module script').toHaveLength(1);
  return sources[0] ?? '';
}

/**
 * #627: a cold tab whose entry module cannot be fetched shows a visible error with
 * a Reload action — never the endless `Booting rifty…` skeleton. The fetch fails at
 * the network boundary (a fresh context has no service worker yet, so the route
 * sees the request).
 */
export async function expectEntryFetchFailureIsVisible(page: Page): Promise<void> {
  const entry = await servedEntryPath(page);
  await page.route(`**${entry}`, (route) => route.abort('failed'));
  await page.goto('/');
  const boot = page.locator('#rf-boot');
  await expect(boot).toHaveAttribute('data-boot', 'entry-failed');
  await expect(boot).toHaveAttribute('role', 'alert');
  await expect(boot).toContainText(`rifty failed to load: ${new URL(entry, page.url()).href}`);
  await expect(boot).not.toContainText('Booting rifty');
  await page.unroute(`**${entry}`);
  await Promise.all([
    page.waitForEvent('load'),
    boot.getByRole('button', { name: 'Reload' }).click(),
  ]);
  await expect(page.locator('[data-testid="launcher"]')).toBeVisible({ timeout: 90_000 });
}
