import { expect, test } from '@playwright/test';
import { bootOwner, closeOwner, execLine, gotoHarness, writeOwnerFile } from './fixtures.ts';
import * as nodeFile from './fixtures/node-file-programs.ts';
import {
  type NodeFileProgram,
  nodeFileDump,
  nodeFileExpected,
  nodeFileNormalized,
  nodeFileRoot,
  nodeFileVerdict,
  runNodeFileOracle,
} from './fixtures/node-file-programs.ts';
import * as stackHook from './fixtures/stack-hook-programs.ts';

// ADR-0571 acceptance carrier, COI Workbench host (kernel
// child): each program in its own project dir `nf/<name>`. The shell has no
// `2>`, so a rifty `node` runner spawns `node <argv>` there with piped stdio
// (as the oracle) and prints both streams, status and its root as one JSON
// line. Normalization: `nodeFileExpected`. no-COI twin:
// tests/no-coi/node-file-parity.spec.ts.

// One list, in pages of at most `PAGE_PROGRAMS`, each page its own test, browser page and owner: one
// page for the list runs out of Wasm memory (cause not established, backlog
// kernel/coi-page-wasm-out-of-memory-after-many-children). Earliest failing program seen: the 105th of
// a page (main `59b6399e6`, 119 programs); pages of 67 and 68 were green (PR #494).
const PAGE_PROGRAMS = 60;
const programs: readonly NodeFileProgram[] = [
  ...nodeFile.entryPrograms,
  ...nodeFile.builtinPrograms,
  ...nodeFile.coiBuiltinPrograms,
  ...nodeFile.fatalPrograms,
  ...stackHook.stackHookPrograms,
  ...stackHook.stackHookFatalPrograms,
  ...stackHook.stackHookRealmPrograms,
];
const pages: (readonly NodeFileProgram[])[] = [];
for (let at = 0; at < programs.length; at += PAGE_PROGRAMS)
  pages.push(programs.slice(at, at + PAGE_PROGRAMS));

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

const names = (list: readonly NodeFileProgram[]) => list.map((program) => program.name);
/** Every page registered below, its programs. */
const registered: (readonly NodeFileProgram[])[] = [];

function carrier(title: string, workspaceId: string, programs: readonly NodeFileProgram[]) {
  registered.push(programs);
  test(title, async ({ page }) => {
    const executed: string[] = [];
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
        executed.push(program.name);
      }
      expect(executed, 'every program of the page ran, once').toEqual(names(programs));
    } finally {
      nodeFileDump('COI', dump);
      await closeOwner(page);
    }
  });
}

const dump: unknown[] = [];
for (const [index, list] of pages.entries())
  carrier(
    `node <file> matches Node (COI Workbench, page ${index + 1} of ${pages.length})`,
    `bu-node-file-parity-${index + 1}`,
    list,
  );

// The registered pages are the fixtures' programs, each once (each page checks what it ran); the pages
// may run in other workers, so nothing here reads another test's state.
test('the pages hold every program of the fixtures, once (COI Workbench)', () => {
  const fixtures = [...Object.values(nodeFile), ...Object.values(stackHook)]
    .filter((value): value is readonly NodeFileProgram[] => Array.isArray(value))
    .flat();
  expect(names(registered.flat()).sort()).toEqual(names(fixtures).sort());
  expect(new Set(names(fixtures)).size).toBe(fixtures.length);
  expect(Math.max(...registered.map((list) => list.length))).toBeLessThanOrEqual(PAGE_PROGRAMS);
});
