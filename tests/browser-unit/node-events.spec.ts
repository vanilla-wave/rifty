import { writeFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import {
  BARE_HEADERS,
  DECLARED,
  DECLARED_ROWS,
  NOT_RUN,
  ROW_PROGRAMS,
  RUN,
  STACK_HEADER_PROGRAM,
  SUITE_DIR,
  type SuiteOutcome,
  inNodeProgram,
  inNodeSuite,
  masked,
  rowProgram,
  stackHeaderRows,
  suiteFiles,
} from '../../packages/isolate-host/tests/node-events-suite.ts';
import { bootOwner, closeOwner, execLine, gotoHarness, writeOwnerFile } from './fixtures.ts';

// Unit E carrier, COI Workbench host (kernel child `node`; backlog
// runtime-js/events-static-surface, ADR-0580): Node v24.16.0's own events tests and the unit's
// events parity programs, each spawned as `node <file>` with piped stdio by a rifty `node` runner,
// against live Node over the same files. no-COI twin: tests/no-coi/node-events.spec.ts.

const ROOT = '/home/project/ev/suite/';
const RUNNER = `const { spawn } = require('node:child_process');
const [dir, ...argv] = process.argv.slice(2);
const cwd = require('node:path').resolve(dir);
const child = spawn('node', argv, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
let stdout = '';
let stderr = '';
child.stdout.setEncoding('utf8').on('data', (chunk) => { stdout += chunk; });
child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk; });
child.on('close', (exitCode) => {
  process.stdout.write('@@EV' + JSON.stringify({ stdout, stderr, exitCode }) + 'EV@@\\n');
});
`;

test("node:events: Node's own tests and the unit's programs (COI Workbench)", async ({ page }) => {
  test.setTimeout(900_000);
  await gotoHarness(page);
  await bootOwner(page, {
    workspaceId: 'bu-node-events',
    template: 'hidden-empty',
    persistence: 'ephemeral',
  });
  const observed: Record<string, SuiteOutcome> = {};
  try {
    const install = await execLine(page, 'npm install');
    expect(install.exit, install.out).toBe(0);
    await writeOwnerFile(page, '/scratch/ev/package.json', '{}\n');
    await writeOwnerFile(page, '/scratch/ev/runner.cjs', RUNNER);
    for (const [path, bytes] of suiteFiles())
      await writeOwnerFile(page, `/scratch/ev/suite/${path}`, new TextDecoder().decode(bytes));
    const run = async (dir: string, argv: string): Promise<SuiteOutcome> => {
      const r = await execLine(page, `node ev/runner.cjs ${dir} ${argv}`);
      const json = /@@EV(.*)EV@@/su.exec(r.out)?.[1];
      if (json === undefined) throw new Error(`${argv}: runner printed no result\n${r.out}`);
      return JSON.parse(json) as SuiteOutcome;
    };
    for (const file of RUN) observed[`suite:${file}`] = await run('ev/suite', `parallel/${file}`);
    for (const name of ROW_PROGRAMS) {
      await writeOwnerFile(page, `/scratch/ev/rows/${name}.cjs`, await rowProgram(name));
      observed[`row:${name}`] = await run('ev/rows', `${name}.cjs`);
    }
    await writeOwnerFile(page, '/scratch/ev/rows/stack-header.cjs', STACK_HEADER_PROGRAM);
    observed['row:stack-header'] = await run('ev/rows', 'stack-header.cjs');
    for (const [name, row] of Object.entries(DECLARED_ROWS).filter(
      ([, r]) => r.hosts?.includes('browser') ?? true,
    )) {
      await writeOwnerFile(page, `/scratch/ev/rows/declared-${name}.cjs`, row.code);
      observed[`row:declared-${name}`] = await run('ev/rows', `declared-${name}.cjs`);
    }
  } finally {
    await closeOwner(page);
  }
  const summary = {
    equal: 0,
    declared: 0,
    notRun: Object.keys(NOT_RUN).length,
    differs: [] as string[],
  };
  for (const file of RUN) {
    const guest = observed[`suite:${file}`] as SuiteOutcome;
    const declared = DECLARED.workbench[file];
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
  for (const name of ROW_PROGRAMS) {
    const guest = observed[`row:${name}`] as SuiteOutcome;
    const node = inNodeProgram(name, await rowProgram(name));
    expect.soft({ stdout: guest.stdout, exitCode: guest.exitCode }, name).toEqual({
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
