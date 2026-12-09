import type { ParityCase } from '../../src/types.ts';

/**
 * Node's `normalizeSpawnArguments` (class matrix, PR #729 review r7): call
 * form × `shell` × `env` value, against Node. Forms: `spawn(file, args, opts)`
 * and `spawn(line, opts)` (no args array). `shell` is a truthiness test (`''`
 * is false); `env` values become `${value}` once (a `toString` runs once), an `undefined` one is
 * left out, an own `__proto__` key and an inherited enumerable key are entries;
 * DEP0190 (args with `shell`) is warned once per process.
 */
const FORMS = ['file-args', 'line-options'] as const;
const SHELLS = {
  absent: undefined,
  false: false,
  true: true,
  empty: '',
  'bin-sh': '/bin/sh',
} as const;
const ENVS = {
  string: 's',
  number: 1,
  undefined: undefined,
  counted: 'toString',
  proto: '__proto__',
  inherited: 'prototype',
} as const;

/** Whether Linux starts node for this cell (the harness counts each). */
function startsNode(form: string, shell: unknown): boolean {
  return form === 'file-args' || Boolean(shell);
}

const cells = FORMS.flatMap((form) =>
  Object.entries(SHELLS).flatMap(([shellName, shell]) =>
    Object.keys(ENVS).map((envName) => ({ form, shellName, shell, envName })),
  ),
);

export default {
  setup: {
    files: {
      'project/probe.js':
        "const own = Object.prototype.hasOwnProperty.call(process.env, '__proto__');\n" +
        "console.log(JSON.stringify([process.env.X, 'X' in process.env, own && process.env.__proto__]));\n",
    },
  },
  cwd: '/project',
  code: `
const cp = require('node:child_process');
const SHELLS = ${JSON.stringify(Object.keys(SHELLS))};
const shellOf = (name) => ({ absent: undefined, false: false, true: true, empty: '', 'bin-sh': '/bin/sh' })[name];
const envOf = (name) => ({ string: 's', number: 1, undefined: undefined })[name];
let deprecations = 0;
process.on('warning', (w) => { if (w.code === 'DEP0190') deprecations++; });
const run = (form, shellName, envName) => new Promise((resolve) => {
  const counter = { calls: 0 };
  let env;
  if (envName === 'proto') {
    env = JSON.parse('{"__proto__":"kept"}');
    env.PATH = process.env.PATH;
    env.X = 'p';
  } else if (envName === 'inherited') {
    env = Object.create({ X: 'inh' });
    env.PATH = process.env.PATH;
  } else {
    const X = envName === 'counted' ? { toString: () => String(++counter.calls) } : envOf(envName);
    env = { PATH: process.env.PATH, X };
  }
  const opts = { env };
  const tail = () => (envName === 'counted' ? ' calls=' + counter.calls : '');
  if (shellName !== 'absent') opts.shell = shellOf(shellName);
  let child;
  try {
    child = form === 'file-args'
      ? cp.spawn('node', ['probe.js'], opts)
      : cp.spawn('node probe.js', opts);
  } catch (e) {
    resolve('throw ' + e.code + tail());
    return;
  }
  let out = '';
  child.stdout?.on('data', (d) => (out += d));
  child.on('error', (e) => resolve('error ' + e.code + tail()));
  child.on('close', (code) => resolve('code=' + code + ' ' + JSON.stringify(out.trim()) + tail()));
});
(async () => {
  for (const { form, shellName, envName } of ${JSON.stringify(cells)}) {
    console.log(form, shellName, envName, await run(form, shellName, envName));
  }
  for (const [label, call] of [
    ['args-number', () => cp.spawn('node', 5)],
    ['options-null', () => cp.spawn('node', [], null)],
    ['shell-number', () => cp.spawn('node', [], { shell: 1 })],
    ['sync-args-number', () => cp.spawnSync('node', 5)],
  ]) {
    try {
      call();
      console.log(label, 'no throw');
    } catch (e) {
      console.log(label, e.code, e.message);
    }
  }
  setTimeout(() => console.log('DEP0190 warnings', deprecations), 20);
})();
`,
  kind: 'child-worker',
  expectedPhysicalWorkers: cells.filter((cell) => startsNode(cell.form, cell.shell)).length,
} satisfies ParityCase;
