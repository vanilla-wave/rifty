import { type Page, expect, test } from '@playwright/test';
import {
  LINKS_BIN_LINE,
  LINKS_BIN_OUTPUT,
  LINKS_CHECK_LINE,
  LINKS_EXPECTED,
  LINKS_SETUP_LINE,
  LINKS_SETUP_MARKER,
  parseLinksResult,
  runLinksOracle,
} from './helpers/links-modes-scenario.ts';
import {
  type TerminalSessionTarget,
  openShellTerminal,
  pickStarter,
  runTerminalLine,
  terminalBuffer,
} from './helpers/playground.ts';

const OWNER_TIMEOUT = 90_000;

async function expectLinksResult(page: Page, shell: TerminalSessionTarget): Promise<void> {
  await runTerminalLine(page, LINKS_CHECK_LINE, shell);
  await expect
    .poll(async () => parseLinksResult(await terminalBuffer(page, shell)), { timeout: 30_000 })
    .toEqual(LINKS_EXPECTED);
}

/**
 * ADR-0596 acceptance, COI tier: a plain node program gives the project npm/pnpm-shaped links and
 * mode bits; after Saved + reload the IDE reopens on them and the shell answers as Linux Node.
 */
test('links and permission bits survive reload in the IDE (COI)', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'workspace owner is COI/SAB-gated — chromium only');
  test.setTimeout(240_000);
  const oracle = runLinksOracle();
  expect(oracle).toEqual({ check: LINKS_EXPECTED, bin: LINKS_BIN_OUTPUT });

  await page.goto('/');
  await pickStarter(page, 'project-files');
  await expect(page.getByText(/LIVE :/)).toBeVisible({ timeout: 60_000 });
  const shell = await openShellTerminal(page);
  await runTerminalLine(page, LINKS_SETUP_LINE, shell);
  await expect
    .poll(() => terminalBuffer(page, shell), { timeout: 30_000 })
    .toContain(LINKS_SETUP_MARKER);
  await expectLinksResult(page, shell);
  // Soft: a bin failure before reload is no persistence loss; the post-reload run judges it.
  await runTerminalLine(page, LINKS_BIN_LINE, shell);
  await expect
    .configure({ soft: true })
    .poll(() => terminalBuffer(page, shell), { timeout: 15_000 })
    .toContain(LINKS_BIN_OUTPUT);
  const dangling = page.locator('.rf-row[role="treeitem"][data-kind="link"]', {
    hasText: 'dangling',
  });
  await expect(dangling).toBeVisible({ timeout: 15_000 });
  await page.keyboard.press('ControlOrMeta+KeyS');
  await expect(
    page.locator('.rf-toast[data-tone="success"]').filter({ hasText: /^Saved$/ }),
  ).toBeVisible({ timeout: OWNER_TIMEOUT });

  await page.reload();
  await expect(page.locator('.rf-app[data-workspace-owner="workspace"]')).toBeVisible({
    timeout: OWNER_TIMEOUT,
  });
  await expect(page.locator('[data-testid="launcher"]')).toHaveCount(0);
  // The explorer lists no node_modules (no host passes its ADR-0080 row): root entries carry it.
  await expect(page.getByRole('treeitem', { name: /^src$/ })).toBeVisible({
    timeout: OWNER_TIMEOUT,
  });
  await expect(dangling).toBeVisible({ timeout: OWNER_TIMEOUT });
  await expect(dangling.locator('.rf-row__name')).toHaveAttribute(
    'data-target',
    LINKS_EXPECTED.dangling,
  );
  await page.getByRole('treeitem', { name: /^secret\.txt/ }).click();
  await expect(page.locator('[data-testid="editor"] .view-lines').first()).toContainText(
    'secret-body',
    { timeout: 15_000 },
  );

  const reopened = await openShellTerminal(page);
  await expectLinksResult(page, reopened);
  await runTerminalLine(page, LINKS_BIN_LINE, reopened);
  await expect
    .poll(() => terminalBuffer(page, reopened), { timeout: 30_000 })
    .toContain(LINKS_BIN_OUTPUT);
});
