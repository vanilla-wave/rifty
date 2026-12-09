import { expect, test } from '@playwright/test';
import {
  bootProjectFiles,
  expectViteDevServerReady,
  openShellTerminal,
  runTerminalLineSettled,
  terminalBuffer,
  terminalHistoryExitCode,
} from '../e2e/helpers/playground.ts';

/**
 * PROD-build acceptance: `exec` runs `/bin/sh -c` in a `node` program (ADR-0595). The shell is a
 * lazy chunk of the node-entry worker bundle that imports that bundle's shared code: were the
 * program its entry module's top-level await, the chunk would wait for the program — `exec` never
 * calls back (nodemon's `exec('ps')` / `exec('kill …')` sh processes stayed). Dev serves one module
 * graph and hides it. Node v24.16.0, dash: `EXEC_DONE null "hi\n" ""`, exit 0.
 */
test('production build — exec in a node program runs /bin/sh -c and calls back', async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'workspace owner is COI/SAB-gated — chromium only');
  test.setTimeout(300_000);
  await bootProjectFiles(page);
  await expectViteDevServerReady(page, 5173, 120_000);
  await openShellTerminal(page);
  await runTerminalLineSettled(
    page,
    `echo 'require("node:child_process").exec("echo hi", (e, o, s) => console.log("EXEC_DONE", e, JSON.stringify(o), JSON.stringify(s)));' > exec-shell.cjs`,
  );
  const line = 'node exec-shell.cjs';
  await runTerminalLineSettled(page, line);
  expect(await terminalBuffer(page)).toContain('EXEC_DONE null "hi\\n" ""');
  expect(await terminalHistoryExitCode(page, line)).toBe(0);
});
