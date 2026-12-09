/**
 * Node's `process.reallyExit`: own data property, native shape; ends the process with its
 * argument, no `'exit'`. `process.exit()` ends in it, looked up at call time, so a guest's
 * replacement (signal-exit) sees `exitCode || 0`, and one that returns lets `exit()` return.
 */
import type { ParityCase } from '../../src/types.ts';

const OUT = "const out = (s) => process.stdout.write(s + '\\n');";
const EXIT_ROW = "process.on('exit', (c) => out('exit ' + c + ' ' + process.exitCode));";
const PATCH = `const orig = process.reallyExit;
process.reallyExit = function (code) { out('patched ' + code + ' ' + process.exitCode); return orig.call(this, code); };`;

const children: Readonly<Record<string, string>> = {
  'shape.js': `const d = Object.getOwnPropertyDescriptor(process, 'reallyExit');
out([typeof d.value, d.value.length, d.value.name, d.writable, d.enumerable, d.configurable].join(' '));
out('keys ' + Object.keys(process).includes('reallyExit'));`,
  'named.mjs': `import process, { reallyExit } from 'node:process';
out('named ' + (reallyExit === process.reallyExit));`,
  'direct.js': `${EXIT_ROW}\nprocess.reallyExit(3);\nout('after');`,
  'direct-wrap.js': `${EXIT_ROW}\nprocess.reallyExit(258);`,
  'direct-string.js': `${EXIT_ROW}\nprocess.exitCode = 9;\nprocess.reallyExit('7');`,
  'direct-none.js': `${EXIT_ROW}\nprocess.exitCode = 9;\nprocess.reallyExit();`,
  'direct-bigint.js': `${EXIT_ROW}\nprocess.exitCode = 9;\nprocess.reallyExit(1n);\nout('after');`,
  'direct-symbol.js': `${EXIT_ROW}\nprocess.exitCode = 9;\nprocess.reallyExit(Symbol());\nout('after');`,
  'direct-valueof-throws.js': `${EXIT_ROW}
process.reallyExit({ valueOf() { out('valueOf'); throw new Error('x'); } });
out('after');`,
  'patched-code.js': `${EXIT_ROW}\n${PATCH}\nprocess.exitCode = 4;\nprocess.exit();`,
  'patched-arg.js': `${EXIT_ROW}\n${PATCH}\nprocess.exit(6);`,
  'patched-zero.js': `${EXIT_ROW}\n${PATCH}\nprocess.exit();`,
  'patched-unbound.js': `${PATCH}\nconst { exit } = process;\nexit(2);`,
  'patched-throws.js': `${EXIT_ROW}
process.reallyExit = (c) => { throw new Error('no-exit ' + c); };
try { process.exit(5); } catch (e) { out('caught ' + e.message); }
delete process.reallyExit;
out('typeof ' + typeof process.reallyExit);`,
};

export default {
  kind: 'child-worker',
  expectedPhysicalWorkers: Object.keys(children).length,
  cwd: '/project',
  setup: {
    files: Object.fromEntries(
      Object.entries(children).map(([name, source]) => [`project/${name}`, `${OUT}\n${source}`]),
    ),
  },
  code: `
    const { fork } = require('node:child_process');
    const cwd = require('node:process').cwd();
    const files = ${JSON.stringify(Object.keys(children))};
    const run = (file) => new Promise((resolve) => {
      const child = fork(file, [], { cwd, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
      let stdout = '';
      let stderr = '';
      child.stdout.setEncoding('utf8').on('data', (chunk) => { stdout += chunk; });
      child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk; });
      child.once('close', (code, signal) => resolve({
        file,
        stdout: stdout.split('\\n').filter(Boolean),
        code,
        signal,
        stderr: stderr.split('\\n').filter((l) => /Error|not a function/.test(l)),
      }));
    });
    (async () => {
      for (const file of files) console.log(JSON.stringify(await run(file)));
    })();
  `,
} satisfies ParityCase;
