import { expect, test } from '@playwright/test';
import { bootOwner, closeOwner, execLine, gotoHarness, writeOwnerFile } from './fixtures.ts';
import {
  type NodeFileProgram,
  builtinPrograms,
  coiBuiltinPrograms,
  entryPrograms,
  fatalPrograms,
  nodeFileDump,
  nodeFileExpected,
  nodeFileNormalized,
  nodeFileRoot,
  nodeFileVerdict,
  runNodeFileOracle,
} from './fixtures/node-file-programs.ts';
import {
  stackHookFatalPrograms,
  stackHookPrograms,
  stackHookRealmPrograms,
} from './fixtures/stack-hook-programs.ts';

// ADR-0571 acceptance carrier, COI Workbench host (kernel
// child): each program in its own project dir `nf/<name>`. The shell has no
// `2>`, so a rifty `node` runner spawns `node <argv>` there with piped stdio
// (as the oracle) and prints both streams, status and its root as one JSON
// line. Normalization: `nodeFileExpected`. no-COI twin:
// tests/no-coi/node-file-parity.spec.ts.

// Three tests, each its own page and owner. Measured: 134 programs on one page, the last 14
// `WebAssembly.Instance(): Out of memory` (PR #494 CI, `97f7ceffe`); split into pages, green. On one
// dev machine (27 GB) one page for both of main's lists ran out, and main's list alone (PR #487).
// Cause not established: backlog kernel/coi-page-wasm-out-of-memory-after-many-children.
const programs = [...entryPrograms, ...builtinPrograms];
const fatalRows = [...coiBuiltinPrograms, ...fatalPrograms];
const stackPrograms = [...stackHookPrograms, ...stackHookFatalPrograms, ...stackHookRealmPrograms];
const RUNNER = `const { spawn } = require('node:child_process');
const [dir, ...rest] = process.argv.slice(2);
// \`--nf-witness=<file>\`: read back after the child closed (\`NodeFileProgram.witness\`).
const witness = rest[0]?.startsWith('--nf-witness=') ? rest.shift().slice(13) : undefined;
const argv = rest;
const cwd = require('node:path').resolve(dir);
const child = spawn('node', argv, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
let stdout = '';
let stderr = '';
child.stdout.setEncoding('utf8').on('data', (chunk) => { stdout += chunk; });
child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk; });
child.on('close', (exitCode) => {
  if (witness !== undefined) {
    let w = 'absent';
    try { w = require('node:fs').readFileSync(require('node:path').join(cwd, witness), 'utf8'); } catch {}
    stdout += 'witness=' + w + '\\n';
  }
  process.stdout.write('@@NF' + JSON.stringify({ root: cwd, stdout, stderr, exitCode }) + 'NF@@\\n');
});
`;

function carrier(title: string, workspaceId: string, programs: readonly NodeFileProgram[]) {
  test(title, async ({ page }) => {
    test.setTimeout(900_000);
    const oracles = new Map<string, Awaited<ReturnType<typeof runNodeFileOracle>>>();
    for (const program of programs) oracles.set(program.name, await runNodeFileOracle(program));
    await gotoHarness(page);
    await bootOwner(page, {
      workspaceId,
      template: 'hidden-empty',
      persistence: 'ephemeral',
    });
    try {
      // `node` needs the package-tree readiness stamp that an install publishes.
      const install = await execLine(page, 'npm install');
      expect(install.exit, install.out).toBe(0);
      const version = await execLine(page, 'node -p process.version');
      const riftyVersion = version.out.match(/v\d+\.\d+\.\d+/u)?.[0] ?? version.out;
      // The template root is `"type": "module"`; a typeless nearest package.json
      // restores the oracle's no-package.json semantics (CJS with ESM syntax detection).
      await writeOwnerFile(page, '/scratch/nf/package.json', '{}\n');
      await writeOwnerFile(page, '/scratch/nf/runner.cjs', RUNNER);
      for (const program of programs) {
        const oracle = oracles.get(program.name);
        if (oracle === undefined) throw new Error(`missing oracle for ${program.name}`);
        const name = nodeFileRoot('/home/project/nf/', program.name, oracle.root).slice(
          '/home/project/nf/'.length,
        );
        const dir = `/scratch/nf/${name}`;
        await writeOwnerFile(page, `${dir}/.keep`, '');
        for (const [path, content] of Object.entries(program.files)) {
          await writeOwnerFile(page, `${dir}/${path}`, content);
        }
        let observed: { root: string; stdout: string; stderr: string; exitCode: number | null };
        if (program.line !== undefined) {
          if (program.witness !== undefined)
            throw new Error(`${program.name}: a shell row reads no witness`);
          // A spawned `node -e` loads `-e` as a module here (backlog
          // runtime-js/coi-spawn-node-eval-flag): run the line in the shell. Without
          // `2>` its output is one stream, so such a row writes nothing to stdout.
          expect(oracle.stdout, `${program.name}: a shell row writes stderr only`).toBe('');
          const root = `/home/project/nf/${name}`;
          const run = await execLine(page, `cd ${root} && node ${program.line}`);
          await execLine(page, 'cd /home/project');
          observed = { root, stdout: '', stderr: run.out, exitCode: run.exit };
        } else {
          const witness = program.witness === undefined ? '' : ` --nf-witness=${program.witness}`;
          const run = await execLine(
            page,
            `node nf/runner.cjs nf/${name}${witness} ${program.argv.join(' ')}`,
          );
          const json = /@@NF(.*)NF@@/su.exec(run.out)?.[1];
          if (json === undefined)
            throw new Error(`${program.name}: runner printed no result\n${run.out}`);
          observed = JSON.parse(json) as typeof observed;
        }
        const expected = nodeFileExpected(oracle, riftyVersion);
        const actual = nodeFileNormalized(observed, observed.root);
        dump.push({ program, expected, actual });
        nodeFileVerdict(expect.soft, 'COI', { program, expected, actual });
      }
    } finally {
      nodeFileDump('COI', dump);
      await closeOwner(page);
    }
  });
}

const dump: unknown[] = [];
carrier('node <file> matches Node (COI Workbench)', 'bu-node-file-parity', programs);
carrier('node <file> fatal rows match Node (COI Workbench)', 'bu-node-file-fatal', fatalRows);
carrier(
  'node <file> stack rows match Node (COI Workbench, ADR-0581)',
  'bu-node-file-stack',
  stackPrograms,
);
