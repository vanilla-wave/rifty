import {
  LINKS_BIN_LINE,
  LINKS_BIN_OUTPUT,
  LINKS_CHECK_LINE,
  LINKS_EXPECTED,
  LINKS_SETUP_LINE,
  LINKS_SETUP_MARKER,
  parseLinksResult,
  runLinksOracle,
} from '../e2e/helpers/links-modes-scenario.ts';
import { type Page, expect, test } from './fixtures/test.ts';

const root = process.cwd().replaceAll('\\', '/');
const PROJECT = '/links-project';
const binRan = { status: 'exited', exitCode: 0, stdout: `${LINKS_BIN_OUTPUT}\n`, stderr: '' };

interface Opened {
  readonly coi: boolean;
  readonly backend: string;
  readonly entries: readonly { name: string; isSymbolicLink: boolean }[];
  readonly secret: string;
  readonly runs: readonly {
    status: string;
    exitCode: number | null;
    stdout: string;
    stderr: string;
    persistence: string;
    feature: string | null;
  }[];
}

/**
 * One page lifetime of the no-COI host: open the project's persisted sandbox and run `lines` in its
 * shell (`project.run`, the tier's terminal). A command settles only after its writes flush.
 */
function openAndRun(page: Page, namespace: string, lines: readonly string[]): Promise<Opened> {
  return page.evaluate(
    async ({ root, namespace, project, lines }) => {
      const { createSandbox } = await import(`/@fs${root}/packages/rifty/src/index.ts`);
      const sandbox = await createSandbox({
        requireCrossOriginIsolation: false,
        skipServiceWorker: true,
        storage: { namespace, persistence: 'required' },
        startupTimeoutMs: 30_000,
        toolchain: {
          workerUrl: `/@fs${root}/packages/workbench/src/workers/no-coi-toolchain-worker.ts`,
        },
      });
      try {
        while (!sandbox.runtime.isReady()) await new Promise((resolve) => setTimeout(resolve, 10));
        await sandbox.fs.mkdir(project, { recursive: true });
        const shell = sandbox.project({ root: project });
        const runs = [];
        for (const line of lines) {
          const outcome = await shell.run(line).completion;
          runs.push({
            status: outcome.status,
            exitCode: outcome.exitCode,
            stdout: outcome.stdout,
            stderr: outcome.stderr,
            persistence: outcome.effects.persistence,
            feature: (outcome.error as { feature?: string } | undefined)?.feature ?? null,
          });
        }
        const listed: readonly { name: string; isSymbolicLink?: boolean }[] =
          await shell.fs.readdir('.');
        const entries = listed
          .map((entry) => ({ name: entry.name, isSymbolicLink: entry.isSymbolicLink === true }))
          .sort((a, b) => (a.name < b.name ? -1 : 1));
        return {
          coi: crossOriginIsolated,
          backend: sandbox.vfs.backend,
          entries,
          secret: await shell.fs.readFile('secret.txt', 'utf8'),
          runs,
        };
      } finally {
        sandbox.dispose();
      }
    },
    { root, namespace, project: PROJECT, lines },
  );
}

/**
 * ADR-0596 acceptance, no-COI tier. Playground/Workbench refuse to boot without COI (README
 * §Workbench requires cross-origin isolation), so the tier's IDE-equivalent is the SDK project:
 * its shell writes links + modes, the page reloads, a fresh sandbox reopens the persisted tree.
 */
test('links and permission bits survive reload in the no-COI project', async ({ page }) => {
  test.setTimeout(240_000);
  const oracle = runLinksOracle();
  expect(oracle).toEqual({ check: LINKS_EXPECTED, bin: LINKS_BIN_OUTPUT });
  const namespace = `links-modes-${crypto.randomUUID()}`;

  await page.goto('/no-coi-harness.html');
  const before = await openAndRun(page, namespace, [
    LINKS_SETUP_LINE,
    LINKS_CHECK_LINE,
    LINKS_BIN_LINE,
  ]);
  expect(before).toMatchObject({ coi: false, backend: 'opfs' });
  expect(before.runs[0]).toMatchObject({ status: 'exited', exitCode: 0, persistence: 'flushed' });
  expect(before.runs[0]?.stdout).toContain(LINKS_SETUP_MARKER);
  expect(parseLinksResult(before.runs[1]?.stdout ?? '')).toEqual(LINKS_EXPECTED);
  // Soft: a bin failure before reload is no persistence loss; the post-reload run judges it.
  expect.soft(before.runs[2]).toMatchObject(binRan);

  await page.reload();
  await expect(page.locator('#no-coi-harness')).toHaveAttribute('data-status', 'ready');
  const after = await openAndRun(page, namespace, [LINKS_CHECK_LINE, LINKS_BIN_LINE]);
  expect(after).toMatchObject({ coi: false, backend: 'opfs', secret: 'secret-body\n' });
  expect(after.entries).toEqual(
    expect.arrayContaining([
      { name: 'dangling', isSymbolicLink: true },
      { name: 'node_modules', isSymbolicLink: false },
      { name: 'secret.txt', isSymbolicLink: false },
    ]),
  );
  expect(after.runs[0]).toMatchObject({ status: 'exited', exitCode: 0 });
  expect(parseLinksResult(after.runs[0]?.stdout ?? '')).toEqual(LINKS_EXPECTED);
  expect(after.runs[1]).toMatchObject(binRan);
});
