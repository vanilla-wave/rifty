/**
 * ADR-0445 fault-class sweep: a throw from an async-API callback (fs, zlib,
 * `util.callbackify`) is an uncaught exception — `uncaughtException` with
 * origin `uncaughtException`, never an `unhandledRejection` — and the program
 * continues. One forked child per source, so rows carry no cross-source order.
 * Each child holds its loop with an interval until the throw is reported (caught
 * or, on a wrong host, unhandled), then arms `after`: no window raced against the
 * I/O, and the callback's own loop hold is not this case's fact — rifty's gzip
 * holds none (`runtime-js/zlib-gzip-stream-lost-output-at-exit`); a host that never
 * reports the throw hangs into the runner's bound.
 */
import type { ParityCase } from '../../src/types.ts';

const HEAD = `const out = (s) => process.stdout.write(s + '\\n');
process.on('exit', (c) => out('exit ' + c + ' ' + process.exitCode));
const hold = setInterval(() => {}, 1000);
const reported = (line) => {
  out(line);
  clearInterval(hold);
  // The program continues: a turn armed after the report still runs.
  setTimeout(() => out('after'), 0);
};
process.on('unhandledRejection', (r) => reported('unhandled ' + (r && r.message)));
process.on('uncaughtException', (e, o) => reported('caught ' + e.message + ' ' + o));`;

const children: Readonly<Record<string, string>> = {
  'fs-stat.js': "require('node:fs').stat(__filename, () => { throw new Error('fs-stat'); });",
  'fs-read-file.js':
    "require('node:fs').readFile(__filename, () => { throw new Error('fs-read-file'); });",
  'callbackify.js':
    "require('node:util').callbackify(async () => 1)(() => { throw new Error('callbackify'); });",
  'zlib-gzip.js': "require('node:zlib').gzip('x', () => { throw new Error('zlib-gzip'); });",
};

const c: ParityCase = {
  kind: 'child-worker',
  expectedPhysicalWorkers: Object.keys(children).length,
  cwd: '/project',
  setup: {
    files: Object.fromEntries(
      Object.entries(children).map(([name, source]) => [`project/${name}`, `${HEAD}\n${source}`]),
    ),
  },
  code: `
    const { fork } = require('node:child_process');
    const cwd = require('node:process').cwd();
    const files = ${JSON.stringify(Object.keys(children))};
    const run = (file) => new Promise((resolve) => {
      const child = fork(file, [], { cwd, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
      let stdout = '';
      child.stdout.setEncoding('utf8').on('data', (chunk) => { stdout += chunk; });
      child.stderr.resume();
      child.once('close', (code, signal) => resolve({
        file,
        stdout: stdout.split('\\n').filter(Boolean),
        code,
        signal,
      }));
    });
    (async () => {
      for (const file of files) console.log(JSON.stringify(await run(file)));
    })();
  `,
};

export default c;
