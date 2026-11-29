import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// ADR-0581, review round 3 (S1): within one command, a process that froze `Error` without
// changing a slot's value is followed by the next in-place `node` as on main (the frozen
// `Error` leaks to it, declared); one that changed a slot's value and froze it is followed
// by a named refusal. The realm retires after the command either way. Each case runs the
// real command in a fresh Node process: freezing `Error` would poison this test runner.

const here = fileURLToPath(new URL('.', import.meta.url));
const TSX = fileURLToPath(new URL('../../../../node_modules/.bin/tsx', import.meta.url));

interface Outcome {
  status: string;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  requiresTermination?: boolean;
  retire?: boolean;
}

function run(files: Record<string, string>, command: string): Outcome {
  const code = `import { riftyProcess } from '@riftydev/runtime-js/builtins/process';
import { MemoryFsSync, setSyncMirror } from '@riftydev/vfs/internal';
import { runNoCoiProjectCommand } from ${JSON.stringify(`${here}no-coi-project-command.ts`)};
void (async () => {
const fs = new MemoryFsSync();
fs.mkdirSync('/project', { recursive: true });
fs.loadFixture(${JSON.stringify(files)});
setSyncMirror(fs);
Object.defineProperty(globalThis, 'process', { configurable: true, value: riftyProcess });
let stdout = '';
let stderr = '';
const write = process.stdout.write.bind(process.stdout);
const result = await runNoCoiProjectCommand(
  { project: { root: '/project' }, command: ${JSON.stringify(command)}, cwd: '/project', env: {} },
  new AbortController().signal,
  { fs, flush: async () => 'memory', effects: () => 'unknown', onOutput(chunk, stream) { if (stream === 'stdout') stdout += chunk; else stderr += chunk; } },
);
write('@@' + JSON.stringify({ status: result.status, exitCode: result.exitCode, stdout, stderr, requiresTermination: result.requiresTermination, retire: result.retire }) + '@@');
process.exit(0);
})();
`;
  const child = spawnSync(TSX, ['--eval', code], { encoding: 'utf8', cwd: here, timeout: 60_000 });
  const json = /@@(.*)@@/su.exec(child.stdout)?.[1];
  if (json === undefined) throw new Error(`no outcome\n${child.stdout}\n${child.stderr}`);
  return JSON.parse(json) as Outcome;
}

const B = "console.log('b', new Error('ok').stack.split('\\n')[0]);\n";

describe('a later in-place node after the realm retired, in the same command', () => {
  it('only attributes or extensibility lost (Object.freeze(Error)): it runs, as on main', () => {
    const out = run(
      { '/project/a.cjs': "Object.freeze(Error);\nconsole.log('a');\n", '/project/b.cjs': B },
      'node a.cjs && node b.cjs',
    );
    expect(out).toMatchObject({ status: 'exited', exitCode: 0, stdout: 'a\nb Error: ok\n' });
    expect(out).toMatchObject({ requiresTermination: true, retire: true });
  });

  it("a slot's value lost (a hook, then Error frozen): the later node is refused by name", () => {
    const out = run(
      {
        '/project/a.cjs':
          "Error.prepareStackTrace = () => 'BAD';\nObject.freeze(Error);\nconsole.log('a');\n",
        '/project/b.cjs': B,
      },
      'node a.cjs && node b.cjs',
    );
    expect(out).toMatchObject({
      exitCode: 1,
      stdout: 'a\n',
      requiresTermination: true,
      retire: true,
    });
    expect(out.stderr).toContain('no-coi.nodeAfterRetiredRealm');
    expect(out.stderr).toContain('Error.prepareStackTrace');
  });

  it('with a frozen Error.prototype the refusal still names itself (N2)', () => {
    const out = run(
      {
        '/project/a.cjs':
          "Error.stackTraceLimit = 3;\nObject.freeze(Error);\nObject.freeze(Error.prototype);\nconsole.log('a');\n",
        '/project/b.cjs': B,
      },
      'node a.cjs; node b.cjs',
    );
    expect(out.stderr).toContain('no-coi.nodeAfterRetiredRealm');
    expect(out.stderr).toContain('Error.stackTraceLimit');
    // Not V8's `Cannot assign to read only property 'name'`, which quotes the refusal's text.
    expect(out.stderr).not.toContain('read only');
  });

  // Review round 4, N1: the value goes back alone when only the attributes cannot.
  const READ =
    "console.log('b', Object.isFrozen(Error), Error.stackTraceLimit, typeof Error.prepareStackTrace, new Error('ok').stack.split('\\n')[0]);\n";
  const NODE_B = 'b false 10 function Error: ok\n';
  it.each([
    ['sealed, slot still writable', 'Error.stackTraceLimit = 3;\nObject.seal(Error);'],
    ['a hook, then sealed', "Error.prepareStackTrace = () => 'BAD';\nObject.seal(Error);"],
    [
      'made non-configurable, still writable',
      "Error.stackTraceLimit = 3;\nObject.defineProperty(Error, 'stackTraceLimit', { configurable: false });",
    ],
  ])("%s: the later node runs and reads Node's values", (_label, guest) => {
    const out = run(
      { '/project/a.cjs': `${guest}\nconsole.log('a');\n`, '/project/b.cjs': READ },
      'node a.cjs && node b.cjs',
    );
    expect(out, out.stderr).toMatchObject({
      status: 'exited',
      exitCode: 0,
      stdout: `a\n${NODE_B}`,
    });
    expect(out).toMatchObject({ requiresTermination: true, retire: true });
  });

  it.each([
    [
      'frozen after a change',
      'Error.stackTraceLimit = 3;\nObject.freeze(Error);',
      'Error.stackTraceLimit changed and made read-only and non-configurable',
    ],
    [
      'deleted, then Error made non-extensible',
      'delete Error.prepareStackTrace;\nObject.preventExtensions(Error);',
      'Error.prepareStackTrace deleted while Error is not extensible',
    ],
    [
      // V8 reads the limit as data only: with the getter, b's error would have no stack.
      'a non-configurable getter reading the original value',
      "Object.defineProperty(Error, 'stackTraceLimit', { get: () => 10, configurable: false });",
      'Error.stackTraceLimit replaced by a non-configurable accessor',
    ],
  ])('%s: the refusal says what happened', (_label, guest, text) => {
    const out = run(
      { '/project/a.cjs': `${guest}\nconsole.log('a');\n`, '/project/b.cjs': READ },
      'node a.cjs && node b.cjs',
    );
    expect(out).toMatchObject({ exitCode: 1, stdout: 'a\n' });
    expect(out.stderr).toContain(text);
  });
});
