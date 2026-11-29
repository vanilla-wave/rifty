import { writeFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import {
  DECLARED,
  NOT_RUN,
  ROW_PROGRAMS,
  RUN,
  SUITE_DIR,
  type SuiteOutcome,
  inNodeProgram,
  inNodeSuite,
  masked,
  rowProgram,
  suiteFiles,
} from '../../packages/isolate-host/tests/node-events-suite.ts';
import { bootOwner, closeOwner, execLine, gotoHarness, writeOwnerFile } from './fixtures.ts';

// Unit E carrier, COI Workbench host (kernel child `node`; backlog
// runtime-js/events-static-surface, ADR-0580): Node v24.16.0's own events tests and the unit's
// events parity programs, each spawned as `node <file>` with piped stdio by a rifty `node` runner,
// against live Node over the same files. no-COI twin: tests/no-coi/node-events.spec.ts.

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
  } finally {
    await closeOwner(page);
  }
  const summary = { equal: 0, declared: 0, notRun: Object.keys(NOT_RUN).length };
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
      .soft(masked(guest, file, '/home/project/ev/suite/'), file)
      .toEqual(masked(inNodeSuite(file), file, SUITE_DIR));
    summary.equal += 1;
  }
  for (const name of ROW_PROGRAMS) {
    const guest = observed[`row:${name}`] as SuiteOutcome;
    const node = inNodeProgram(name, await rowProgram(name));
    expect.soft({ stdout: guest.stdout, exitCode: guest.exitCode }, name).toEqual({
      stdout: node.stdout,
      exitCode: node.exitCode,
    });
  }
  const report = JSON.stringify({ summary, observed }, null, 2);
  writeFileSync(test.info().outputPath('node-events.json'), report);
  await test.info().attach('node-events', { body: report, contentType: 'application/json' });
});
