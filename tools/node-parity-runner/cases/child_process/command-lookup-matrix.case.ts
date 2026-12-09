import type { ParityCase } from '../../src/types.ts';

/**
 * How a command name is found (class matrix, PR #729 review r7): route × name ×
 * PATH situation, every cell against Node + dash on Linux.
 * - routes: `/bin/sh -c`, `exec`, `shell: true`, `/usr/bin/env` under sh, and the routes that
 *   search without a shell (`spawn`, `execFile`, `spawnSync`) for the names they
 *   run here (files, absent names — a program command spawned directly is a
 *   named refusal, `child_process.spawn.shell-command`, so not a cell);
 * - names: a program file (`cat`), a dash builtin (`echo`), `node`, a guest
 *   file (`tool`), an absent name, absolute program paths, `process.execPath`,
 *   the runtime's own programs (`kill` — a dash builtin too —, `ps`) by name and by
 *   path, `/bin/sh` inside the line; `node`, `kill`, `ps` also spawned directly;
 * - PATH: own dir before / after the program dirs, empty, absent dir, a file
 *   whose `#!` interpreter is absent first, a directory first, a CRLF `#!`,
 *   the own dir alone (no `node` for `#!/usr/bin/env node`), a directory alone (execvp's EACCES:
 *   dash 127, env 126 «Permission denied»), node's dir alone (it holds no other program).
 * `node` lives in the program dirs here (`/usr/local/bin`); on the Node side its
 * real dir is appended last, so `#!/usr/bin/env node` files run on both sides.
 */

const SITUATIONS = [
  'own-first',
  'own-last',
  'empty',
  'absent-dir',
  'no-interpreter-first',
  'directory-first',
  'crlf-shebang',
  'own-only',
  'directory-only',
  'node-dir-only',
] as const;
type Situation = (typeof SITUATIONS)[number];

const LINES = {
  cat: 'cat payload.txt',
  echo: 'echo ARG',
  node: 'node -p 6*7',
  tool: 'tool ARG',
  absent: 'no-such-command-xyz ARG',
  '/bin/echo': '/bin/echo ARG',
  '/usr/bin/cat': '/usr/bin/cat payload.txt',
  execPath: 'EXEC_PATH -p 6*7',
  // A pid no process has: a found kill exits 1 (ESRCH), a missing one 127 / ENOENT.
  // ps's rows are reduced to 'listed'.
  kill: 'kill -USR2 2147483646',
  '/bin/kill': '/bin/kill -USR2 2147483646',
  ps: 'ps -A -o ppid,pid',
  '/bin/ps': '/bin/ps -A -o ppid,pid',
  '/bin/sh': '/bin/sh -c "echo NESTED"',
} as const;
type Name = keyof typeof LINES;

const SHELL_ROUTES = ['sh-c', 'exec', 'shell-true'] as const;

function routesOf(name: Name): readonly string[] {
  const routes: string[] = [...SHELL_ROUTES];
  if (!name.startsWith('/') && name !== 'node' && name !== 'execPath') routes.push('env');
  if (name === '/bin/sh') return routes;
  if (!['cat', 'echo', '/bin/echo', '/usr/bin/cat', 'execPath'].includes(name))
    routes.push('spawn', 'execFile');
  return routes;
}

/** Whether Linux starts a Node process for this cell (the harness counts each). */
function startsNode(situation: Situation, route: string, name: Name): boolean {
  // PATH holds the own dir before any dir with a program of that name.
  const ownFirst = ['own-first', 'no-interpreter-first', 'directory-first'].includes(situation);
  switch (name) {
    case 'execPath':
      return true;
    case 'node':
      return !['empty', 'absent-dir', 'own-only', 'directory-only'].includes(situation);
    case 'tool':
      return ownFirst || situation === 'own-last';
    case 'cat':
      return ownFirst;
    case 'echo':
      // dash's builtin wins under sh; env's execvp finds the own file first.
      return ownFirst && route === 'env';
    default:
      return false;
  }
}

/**
 * `#!` forms (the kernel passes the rest of the line as ONE argument; `env -S`
 * splits it; the kernel reads 256 bytes). Not here: `#!/usr/bin/env NAME=v node`
 * (GNU env re-runs the file without end) and an interpreter the 256 bytes cut
 * (ENOEXEC → a shell script file, a named refusal in rifty): unit rows.
 */
const FORMS = {
  'env-node': '#!/usr/bin/env node',
  space: '#! /usr/bin/env node',
  tab: '#!/usr/bin/env\tnode',
  trailing: '#!/usr/bin/env node  ',
  'ts-node': '#!/usr/bin/env ts-node',
  'env-S': '#!/usr/bin/env -S node',
  'env-S-flags': '#!/usr/bin/env -S node -C matrix',
  'node-18': '#!/usr/bin/node-18',
  'crlf-env': '#!/usr/bin/env node\r',
  'two-words': '#!/usr/bin/env node --no-warnings',
  'long-argument': `#!/usr/bin/env node ${'a'.repeat(300)}`,
  'long-cut': `#!/usr/bin/env -S node -C matrix${' '.repeat(250)}x`,
  // No newline in the first 256 bytes: the line ends at byte 255 (Linux's terminating NUL).
  'long-name': `#!/usr/bin/env ${'x'.repeat(300)}`,
  // env -S: \r is whitespace, a word starting '#' ends the line, a name with '/' is not searched.
  'env-S-comment': '#!/usr/bin/env -S node # comment',
  'env-S-crlf': '#!/usr/bin/env -S node\r',
  'env-S-slash': '#!/usr/bin/env -S ./helper',
  'env-slash': '#!/usr/bin/env ./helper',
  // The whole file, no newline: the NUL padding ends the line, trailing spaces kept;
  // a separator before it passes an empty argument.
  'eof-trailing': '#!/usr/bin/env node  ',
  'eof-empty-argument': '#!/usr/bin/env  ',
} as const;
/** Forms whose file is the line alone. */
const EOF_FORMS = new Set(['eof-trailing', 'eof-empty-argument']);
const FORM_ROUTES = ['sh-c', 'spawn'] as const;
const FORM_STARTS = new Set([
  'env-node',
  'space',
  'tab',
  'trailing',
  'env-S',
  'env-S-flags',
  'long-cut',
  'env-S-comment',
  'env-S-crlf',
  'env-S-slash',
  'env-slash',
]);
const FORM_BODY =
  'console.log("FORM", JSON.stringify(process.execArgv), process.argv.slice(2).join(" "));\n';

const cells = SITUATIONS.flatMap((situation) =>
  (Object.keys(LINES) as Name[]).flatMap((name) =>
    routesOf(name).map((route) => ({ situation, route, name })),
  ),
);

const code = `
const cp = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const root = process.cwd();
const dir = (name) => path.join(root, name);
// The VFS has no executable bit yet (declared); Node's execve needs it.
if (!process.versions.rifty) {
  for (const file of ['own/cat', 'own/echo', 'own/tool', 'noint/tool', 'crlf/tool', 'helper']) fs.chmodSync(dir(file), 0o755);
  for (const form of ${JSON.stringify(Object.keys(FORMS))}) fs.chmodSync(dir('forms/' + form + '/tool'), 0o755);
}
const NODE_DIR = process.versions.rifty ? '/usr/local/bin' : path.dirname(process.execPath);
const PATHS = {
  'own-first': [dir('own'), '/usr/bin', '/bin', NODE_DIR].join(':'),
  'own-last': ['/usr/bin', '/bin', dir('own'), NODE_DIR].join(':'),
  empty: '',
  'absent-dir': '/nonexistent-dir',
  'no-interpreter-first': [dir('noint'), dir('own'), NODE_DIR].join(':'),
  'directory-first': [dir('dirp'), dir('own'), NODE_DIR].join(':'),
  'crlf-shebang': [dir('crlf'), '/usr/bin', '/bin', NODE_DIR].join(':'),
  // \`#!/usr/bin/env node\` finds no node: env exits 127.
  'own-only': dir('own'),
  'directory-only': dir('dirp'),
  'node-dir-only': NODE_DIR,
};
const LINES = ${JSON.stringify(LINES)};
LINES.execPath = LINES.execPath.replace('EXEC_PATH', process.execPath);
const out = (s) => JSON.stringify(String(s ?? '').trim());
const listed = (s) => (/^ *PPID +PID\\n/.test(String(s)) ? 'listed' : String(s));
const settle = (child) =>
  new Promise((resolve) => {
    let stdout = '';
    child.stdout?.on('data', (c) => (stdout += c));
    child.on('error', (e) => resolve('error ' + e.code));
    child.on('close', (code, signal) => resolve('code=' + code + (signal ? ' ' + signal : '') + ' out=' + out(listed(stdout))));
  });
// A \`#!\` form's cell carries env's stderr lines too: they name what env was given
// (sh's own not-found wording is a declared difference, backlog shell/sh-not-found-diagnostic).
const settleErr = (child) =>
  new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    child.stdout?.on('data', (c) => (stdout += c));
    child.stderr?.on('data', (c) => (stderr += c));
    child.on('error', (e) => resolve('error ' + e.code));
    const envLines = () => stderr.split('\\n').filter((l) => l.startsWith('/usr/bin/env: ')).join('\\n');
    child.on('close', (code) => resolve('code=' + code + ' out=' + out(stdout) + ' err=' + out(envLines())));
  });
// A refusal is a cell's value (Node never throws here).
const run = (route, line, env) => {
  try {
    return start(route, line, env);
  } catch (error) {
    return 'throw ' + String(error.message).split(' (')[0];
  }
};
const start = (route, line, env) => {
  const [file, ...args] = line.split(' ');
  switch (route) {
    case 'sh-c': return settle(cp.spawn('/bin/sh', ['-c', line], { env }));
    case 'exec': return new Promise((resolve) => cp.exec(line, { env }, (e, stdout) => resolve('code=' + (e ? e.code : 0) + ' out=' + out(listed(stdout)))));
    case 'shell-true': return settle(cp.spawn(line, [], { env, shell: true }));
    case 'env': return settle(cp.spawn('/bin/sh', ['-c', '/usr/bin/env ' + line], { env }));
    case 'spawn': return settle(cp.spawn(file, args, { env }));
    case 'execFile': return new Promise((resolve) => cp.execFile(file, args, { env }, (e, stdout) => resolve(e ? 'error ' + e.code : 'code=0 out=' + out(listed(stdout)))));
  }
};
(async () => {
  for (const { situation, route, name } of ${JSON.stringify(cells)}) {
    console.log(situation, route, name, await run(route, LINES[name], { PATH: PATHS[situation] }));
  }
  for (const situation of Object.keys(PATHS)) {
    // A name no PATH dir holds (an existing command is a named refusal under spawnSync here).
    const sync = cp.spawnSync('no-such-command-xyz', ['ARG'], { env: { PATH: PATHS[situation] } });
    console.log(situation, 'spawnSync', 'absent', sync.error?.code, sync.status);
  }
  for (const form of ${JSON.stringify(Object.keys(FORMS))}) {
    const env = { PATH: [dir('forms/' + form), '/usr/bin', '/bin', NODE_DIR].join(':') };
    for (const route of ${JSON.stringify(FORM_ROUTES)}) {
      let cell;
      try {
        cell = await settleErr(route === 'sh-c' ? cp.spawn('/bin/sh', ['-c', 'tool ARG'], { env }) : cp.spawn('tool', ['ARG'], { env }));
      } catch (error) {
        cell = 'throw ' + String(error.message).split(' (')[0];
      }
      console.log('form', form, route, cell);
    }
  }
})();
`;

const NODE_FILE = '#!/usr/bin/env node\n';
export default {
  // Fixture files: a program child reads the fixture, not the guest's later writes (harness).
  setup: {
    files: {
      'project/package.json': '{"name":"matrix","version":"1.0.0"}',
      'project/payload.txt': 'PAYLOAD\n',
      'project/own/cat': `${NODE_FILE}console.log('OWN_CAT', process.argv.slice(2).join(' '));\n`,
      'project/own/echo': `${NODE_FILE}console.log('OWN_ECHO', process.argv.slice(2).join(' '));\n`,
      'project/own/tool': `${NODE_FILE}console.log('TOOL', process.argv.slice(2).join(' '));\n`,
      'project/noint/tool': '#!/nonexistent/interpreter\n',
      'project/dirp/tool/.keep': '',
      'project/crlf/tool': '#!/usr/bin/env node\r\nconsole.log("CRLF");\n',
      'project/helper': `${NODE_FILE}const [file, ...rest] = process.argv.slice(2);\nconsole.log('HELPER', require('node:path').basename(file), rest.join(' '));\n`,
      ...Object.fromEntries(
        Object.entries(FORMS).map(([form, head]) => [
          `project/forms/${form}/tool`,
          EOF_FORMS.has(form) ? head : `${head}\n${FORM_BODY}`,
        ]),
      ),
    },
  },
  cwd: '/project',
  code,
  kind: 'child-worker',
  expectedPhysicalWorkers:
    cells.filter((cell) => startsNode(cell.situation, cell.route, cell.name)).length +
    FORM_STARTS.size * FORM_ROUTES.length,
} satisfies ParityCase;
