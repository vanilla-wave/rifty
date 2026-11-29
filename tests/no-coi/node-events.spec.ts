import { writeFileSync } from 'node:fs';
import {
  BARE_HEADERS,
  DECLARED,
  DECLARED_ROWS,
  NOT_RUN,
  ROW_PROGRAMS,
  RUN,
  STACK_HEADER_PROGRAM,
  SUITE_DIR,
  inNodeProgram,
  inNodeSuite,
  masked,
  rowProgram,
  stackHeaderRows,
  suiteFiles,
} from '../../packages/isolate-host/tests/node-events-suite.ts';
import { expect, test } from './fixtures/test.ts';

// Unit E carrier, no-COI SDK host (backlog runtime-js/events-static-surface, ADR-0580): Node
// v24.16.0's own events tests (`node parallel/<file>` in one project root holding the suite) and the
// unit's events parity programs, against live Node over the same files. COI twin:
// tests/browser-unit/node-events.spec.ts; isolate: packages/isolate-host/tests/node-events-*.test.ts.

const root = process.cwd().replaceAll('\\', '/');
const SUITE_ROOT = '/ev';
const ROOT = `${SUITE_ROOT}/`;

test("node:events: Node's own tests and the unit's programs (no-COI SDK)", async ({ page }) => {
  test.setTimeout(900_000);
  const files = [...suiteFiles()].map(([path, bytes]) => [path, new TextDecoder().decode(bytes)]);
  const programs = await Promise.all(
    ROW_PROGRAMS.map(async (name) => [name, await rowProgram(name)] as const),
  );
  const extra = [
    ['stack-header', STACK_HEADER_PROGRAM],
    ...Object.entries(DECLARED_ROWS)
      .filter(([, r]) => r.hosts?.includes('browser') ?? true)
      .map(([name, row]) => [`declared-${name}`, row.code]),
  ] as const;
  await page.goto('/no-coi-harness.html');
  const observed = await page.evaluate(
    async ({ root, files, programs, run, suiteRoot }) => {
      const { createSandbox } = await import(`/@fs${root}/packages/rifty/src/index.ts`);
      const sandbox = await createSandbox({
        requireCrossOriginIsolation: false,
        skipServiceWorker: true,
        toolchain: {
          workerUrl: `/@fs${root}/packages/workbench/src/workers/no-coi-toolchain-worker.ts`,
        },
      });
      try {
        for (const [path, content] of files)
          await sandbox.fs.writeFile(`${suiteRoot}/${path}`, content);
        for (const [name, code] of programs) await sandbox.fs.writeFile(`/rows/${name}.cjs`, code);
        const suite = sandbox.project({ root: suiteRoot });
        const rows = sandbox.project({ root: '/rows' });
        const out: Record<string, { stdout: string; stderr: string; exitCode: number | null }> = {};
        for (const file of run) {
          const done = await suite.run(`node parallel/${file}`).completion;
          out[`suite:${file}`] = {
            stdout: done.stdout,
            stderr: done.stderr,
            exitCode: done.exitCode,
          };
        }
        for (const [name] of programs) {
          const done = await rows.run(`node ${name}.cjs`).completion;
          out[`row:${name}`] = {
            stdout: done.stdout,
            stderr: done.stderr,
            exitCode: done.exitCode,
          };
        }
        return out;
      } finally {
        sandbox.dispose();
      }
    },
    { root, files, programs: [...programs, ...extra], run: RUN, suiteRoot: SUITE_ROOT },
  );
  const summary = {
    equal: 0,
    declared: 0,
    notRun: Object.keys(NOT_RUN).length,
    differs: [] as string[],
  };
  for (const file of RUN) {
    const guest = observed[`suite:${file}`];
    if (guest === undefined) throw new Error(`missing ${file}`);
    const declared = DECLARED.sdk[file];
    if (declared !== undefined) {
      expect.soft(guest.exitCode, `${file}: ${declared.owner}`).not.toBe(0);
      expect.soft(guest.stderr, `${file}: ${declared.owner}`).toContain(declared.stderr);
      if (declared.stdout !== undefined)
        expect.soft(guest.stdout, `${file}: ${declared.owner}`).toContain(declared.stdout);
      summary.declared += 1;
      continue;
    }
    expect
      .soft(masked(guest, file, ROOT), file)
      .toEqual(masked(inNodeSuite(file), file, SUITE_DIR));
    const node = masked(inNodeSuite(file), file, SUITE_DIR);
    if (JSON.stringify(masked(guest, file, ROOT)) === JSON.stringify(node)) summary.equal += 1;
    else summary.differs.push(file);
  }
  for (const [name, code] of programs) {
    const guest = observed[`row:${name}`];
    const node = inNodeProgram(name, code);
    expect.soft({ stdout: guest?.stdout, exitCode: guest?.exitCode }, name).toEqual({
      stdout: node.stdout,
      exitCode: node.exitCode,
    });
  }
  // Stack-header guard (declared; owner runtime-js/realm-default-prepare-stack-trace).
  {
    const guest = stackHeaderRows(observed['row:stack-header']?.stdout ?? '');
    const node = stackHeaderRows(inNodeProgram('stack-header', STACK_HEADER_PROGRAM).stdout);
    expect
      .soft(
        guest.map((r) => r.slice(1)),
        'stack-header: message, code, context',
      )
      .toEqual(node.map((r) => r.slice(1)));
    expect
      .soft(
        guest.map((r) => r[0]),
        'stack-header: pinned bare header',
      )
      .toEqual(BARE_HEADERS);
  }
  // Declared rows (owner outside node:events): rifty's stdout pinned, Node's checked live.
  for (const [name, row] of Object.entries(DECLARED_ROWS).filter(
    ([, r]) => r.hosts?.includes('browser') ?? true,
  )) {
    const guest = observed[`row:declared-${name}`];
    expect.soft(inNodeProgram(name, row.code).stdout, `${name}: Node`).toBe(row.node);
    expect
      .soft({ stdout: guest?.stdout, exitCode: guest?.exitCode }, `${name}: ${row.owner}`)
      .toEqual({ stdout: row.rifty, exitCode: 0 });
  }
  const report = JSON.stringify({ summary, observed }, null, 2);
  writeFileSync(test.info().outputPath('node-events.json'), report);
  await test.info().attach('node-events', { body: report, contentType: 'application/json' });
});
