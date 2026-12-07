import { expect, test } from '@playwright/test';
import {
  expectTerminalContains,
  expectViteDevServerReady,
  openShellTerminal,
  presetLockQuery,
  runTerminalLineSettled,
  terminalBuffer,
} from './helpers/playground.ts';

// The `?preset=<id>&autorun=1` deep-link (shareable launch URL + the perf
// harness, docs/backlog/perf/cold-start-and-install-benchmark): a cold tab boots
// straight into the preset and, with autorun=1, runs its boot lines.
//
// `real-vite` is a from-scratch preset → its boot lines run `npm install && npm
// run dev`. The DEFAULT preset (`project-files`, setup:'instant') never installs,
// so `npm install` in the terminal proves BOTH that the deep-link applied
// real-vite AND that autorun fired — i.e. without the deep-link wiring this page
// would boot the default and never print `npm install` (the RED state).
test(
  '?preset=real-vite&autorun=1 cold-boots real-vite and auto-installs',
  { tag: '@registry-lock-ceiling' },
  async ({ page }) => {
    test.setTimeout(180_000);
    await page.goto(`/?preset=real-vite&autorun=1${presetLockQuery('real-vite')}`);
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null, undefined, {
      timeout: 20_000,
    });
    await expectTerminalContains(page, /npm install/u, 90_000);
    // The tile identity, not just "some from-scratch Vite": the installer's own
    // per-package line for React 19 and the issue-tracker dashboard in the preview.
    await expectTerminalContains(page, /npm: \+ react@19\./u, 120_000);
    await expectViteDevServerReady(page, 5174, 120_000);
    await expect(
      page.locator('.rf-livepill[data-state="running"]', { hasText: 'LIVE :5174' }),
    ).toBeVisible({ timeout: 30_000 });
    await expect(
      page
        .frameLocator('iframe[title="Preview port 5174"]')
        .locator('.stat-card--total .stat-card__value'),
    ).toHaveText('25', { timeout: 60_000 });

    await openShellTerminal(page);
    await runTerminalLineSettled(page, 'git status --porcelain && echo STATUS_DONE', 60_000);
    const statusOutput = await terminalBuffer(page);
    const statusBlock = statusOutput.slice(statusOutput.lastIndexOf('git status --porcelain'));
    expect(statusBlock).toContain('STATUS_DONE');
    expect(statusBlock).not.toContain('package-lock.json');
    expect(statusBlock).not.toMatch(/^\?\?/mu);

    const gitTab = page.getByRole('tab', { name: 'GIT', exact: true });
    await gitTab.click();
    await expect(gitTab).toHaveAttribute('aria-selected', 'true', { timeout: 30_000 });
    const filesTab = page.getByRole('tab', { name: 'Files', exact: true });
    await filesTab.click();
    await expect(filesTab).toHaveAttribute('aria-selected', 'true', { timeout: 30_000 });
    const packageLockRow = page.getByRole('treeitem', { name: /^package-lock\.json/u });
    await expect(packageLockRow).toBeVisible();
    await expect.poll(() => packageLockRow.getAttribute('data-git')).toBeNull();

    await page.getByRole('treeitem', { name: 'package.json', exact: true }).click();
    const packageJsonTab = page
      .locator('[role="tablist"][aria-label="Open editors"] [role="tab"]')
      .filter({ hasText: /^package\.json/u });
    await expect(packageJsonTab).toBeVisible();
    await expect(packageJsonTab).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('.rf-toast[data-tone="error"]')).toHaveCount(0);
  },
);

// `&lock=` (ADR-0586): every refusal is a visible error and the starter does not
// open — never a cold install instead. Row 1 is what a user typing `lock=` on the
// Netlify deploy gets: no `/__e2e-fixtures` route, the SPA fallback answers index.html.
for (const [name, search, message] of [
  [
    'missing lock (index.html fallback)',
    '?preset=hono-api&lock=/__e2e-fixtures/preset-locks/missing/package-lock.json',
    /lock=\/__e2e-fixtures\/preset-locks\/missing\/package-lock\.json \(https?:\/\/[^/]+\/__e2e-fixtures\/preset-locks\/missing\/package-lock\.json\) is not an npm package-lock: not JSON/u,
  ],
  [
    'cross-origin lock',
    '?preset=hono-api&lock=//evil.test/package-lock.json',
    /lock= must be a same-origin path starting with one "\/": "\/\/evil\.test\/package-lock\.json"/u,
  ],
  [
    'lock of another preset',
    '?preset=hono-api&lock=/__e2e-fixtures/preset-locks/koa-api/package-lock.json',
    /does not satisfy the plan's package\.json: dependencies\.@hono\/node-server is "\^1\.13\.0" in package\.json, absent in the lock/u,
  ],
  [
    'lock on an instant preset',
    '?preset=project-files&lock=/__e2e-fixtures/preset-locks/hono-api/package-lock.json',
    /a lockfile applies to from-scratch starters only; project-files opens a baked snapshot/u,
  ],
] as const) {
  test(`?lock= refusal: ${name} is a visible error and opens nothing`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.goto(`/${search}`);
    await expect(page.locator('.rf-toast[data-tone="error"]')).toContainText(message, {
      timeout: 90_000,
    });
    await expect(page.locator('.rf-app')).toHaveAttribute('data-workspace-owner', 'chooser');
    await expect(page.locator('[data-testid="launcher"]')).toBeVisible();
  });
}
