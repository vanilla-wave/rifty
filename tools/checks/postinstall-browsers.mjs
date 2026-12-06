#!/usr/bin/env node
// Root postinstall: which Playwright browsers `pnpm install` downloads.
// - PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD (Playwright's own switch) → none: the job
//   installs what it launches itself.
// - CI → chromium only (the only engine the gate launches); a failed download
//   fails the install.
// - local → chromium firefox webkit (cross-browser scripts); a failure warns and
//   the install goes on: Playwright refuses hosts missing an engine's system libs
//   (WSL without WebKit's), and the engine's own launch then names the gap.
import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

/** Playwright's env boolean: unset, '', '0', 'false' → false. */
function flag(value) {
  return Boolean(value) && value !== '0' && value !== 'false';
}

/** @returns {{ browsers: string[], strict: boolean } | null} */
export function browserPlan(env) {
  if (flag(env.PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD)) return null;
  if (flag(env.CI)) return { browsers: ['chromium'], strict: true };
  return { browsers: ['chromium', 'firefox', 'webkit'], strict: false };
}

function main() {
  const plan = browserPlan(process.env);
  if (!plan) {
    console.log('postinstall: PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD set — no browser downloaded');
    return;
  }
  let cause;
  try {
    const cli = createRequire(import.meta.url).resolve('@playwright/test/cli');
    const result = spawnSync(process.execPath, [cli, 'install', ...plan.browsers], {
      stdio: 'inherit',
    });
    if (result.status === 0) return;
    cause = result.error?.message ?? `exit ${result.status ?? result.signal}`;
  } catch (error) {
    cause = error instanceof Error ? error.message : String(error);
  }
  const what = `playwright install ${plan.browsers.join(' ')} failed (${cause})`;
  if (plan.strict) {
    console.error(`postinstall: ${what}`);
    process.exit(1);
  }
  console.warn(
    `\npostinstall: WARNING ${what}; pnpm install continues. Browser tests on a missing engine fail at launch — see the Playwright output above.\n`,
  );
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) main();
