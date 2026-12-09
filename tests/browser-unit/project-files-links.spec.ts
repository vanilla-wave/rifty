import { expect, test } from '@playwright/test';
import {
  bootOwner,
  closeOwner,
  execLine,
  gotoHarness,
  sealedWorkbenchFixtureUrl,
} from './fixtures.ts';

/**
 * ADR-0596 acceptance: the page's project reads (editor open, agent read/list) follow a link the
 * guest wrote, in the guest namespace, as the guest's own Node fs does; a save through one is a
 * named gap at the owner (the public boundary sanitizes it to a failed operation), never a version
 * conflict that tells the editor the file changed.
 */
const SETUP = [
  'const fs=require("fs"),path=require("path");',
  'fs.mkdirSync("lib/sub",{recursive:true});',
  'fs.writeFileSync("lib/a.js","a-body");',
  'fs.writeFileSync("lib/sub/b.js","b-body");',
  'fs.symlinkSync("lib","alias");',
  'fs.symlinkSync("lib/a.js","a-link");',
  'fs.symlinkSync(path.resolve("lib"),"abs");',
  'fs.symlinkSync("nope","dangling");',
  'console.log("SETUP-"+"DONE");',
].join('');

test('project reads follow a guest link; a save through one is a named gap', async ({ page }) => {
  test.setTimeout(120_000);
  await gotoHarness(page);
  await bootOwner(page, {
    workspaceId: 'bu-files-links',
    template: 'hidden-empty',
    persistence: 'ephemeral',
  });
  try {
    const setup = await execLine(page, `node -e '${SETUP}'`);
    expect(setup.out).toContain('SETUP-DONE');

    const result = await page.evaluate(async (fixtureUrl) => {
      const fixture = await import(/* @vite-ignore */ fixtureUrl);
      const files = fixture.currentProject().files;
      const text = async (path: string) => {
        try {
          return new TextDecoder().decode((await files.readFile(path)).bytes);
        } catch (error) {
          return `error: ${(error as Error).message}`;
        }
      };
      const names = async (path: string) =>
        (await files.readdir(path)).map((entry: { path: string }) => entry.path).sort();
      const through = await files.readFile('/alias/a.js');
      let save = '';
      try {
        await files.writeFile('/alias/a.js', new TextEncoder().encode('edited'), {
          expectedVersion: through.version,
        });
        save = 'saved';
      } catch (error) {
        save = `${(error as Error).name}: ${(error as { mutationOutcome?: string }).mutationOutcome}`;
      }
      return {
        dirLink: await text('/alias/a.js'),
        fileLink: await text('/a-link'),
        absLink: await text('/abs/sub/b.js'),
        dangling: await text('/dangling'),
        listed: await names('/alias'),
        save,
        afterSave: await text('/lib/a.js'),
      };
    }, sealedWorkbenchFixtureUrl);

    expect(result).toEqual({
      dirLink: 'a-body',
      fileLink: 'a-body',
      absLink: 'b-body',
      dangling: 'error: ProjectFileOperationError: readFile /dangling failed (read)',
      listed: ['/alias/a.js', '/alias/sub'],
      save: 'ProjectFileOperationError: unknown',
      afterSave: 'a-body',
    });
  } finally {
    await closeOwner(page);
  }
});
