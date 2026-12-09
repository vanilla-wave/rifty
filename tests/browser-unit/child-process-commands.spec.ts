import { expect, test } from '@playwright/test';
import {
  SCRIPT_RUNNER_FILES,
  nodeScriptRunnerOutput,
} from '../fixtures/script-runner-acceptance.ts';
import { bootOwner, closeOwner, execLine, gotoHarness, writeOwnerFile } from './fixtures.ts';

// COI Workbench terminal: a guest runs `sh -c '<script>'` with `.bin` on PATH (ADR-0595).
test('a script runner guest runs sh -c with PATH bins as Node does', async ({ page }) => {
  test.setTimeout(120_000);
  const expected = nodeScriptRunnerOutput();
  await gotoHarness(page);
  await bootOwner(page, {
    workspaceId: 'child-process-commands',
    template: 'hidden-empty',
    persistence: 'ephemeral',
  });
  try {
    for (const [path, body] of Object.entries(SCRIPT_RUNNER_FILES)) {
      await writeOwnerFile(page, `/scratch/${path}`, body);
    }
    const result = await execLine(page, 'node runner.cjs');
    expect(result.exit, result.out).toBe(0);
    expect(result.out.replaceAll('\r\n', '\n')).toBe(expected);
  } finally {
    await closeOwner(page);
  }
});
