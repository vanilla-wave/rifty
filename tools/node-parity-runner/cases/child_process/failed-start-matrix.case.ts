import type { ParityCase } from '../../src/types.ts';

/**
 * A child that never starts (class matrix, PR #729 review r7): failure × route
 * × stdio against Node (`spawnSync` too). Failures: an absent command, an absent `cwd` (with
 * `node` and with a command), a `cwd` that is a file or passes through one, a directory as the
 * command. Each cell shows a synchronous throw, or the error's members, the
 * event order, `pid`, the stdio streams and `ref`/`unref` (callers detach a
 * failed child too).
 */
const FAILURES = {
  // Control: a child that starts, the same shape read off a live process.
  started: { file: 'node', args: ['-e', '1'], cwd: undefined },
  'missing-command': { file: 'definitely-missing-cmd', args: ['a'], cwd: undefined },
  'missing-cwd-node': { file: 'node', args: ['-e', '1'], cwd: 'absent' },
  'missing-cwd-command': { file: 'definitely-missing-cmd', args: ['a'], cwd: 'absent' },
  'cwd-is-file': { file: 'node', args: ['-e', '1'], cwd: 'file.txt' },
  'cwd-under-file': { file: 'definitely-missing-cmd', args: ['a'], cwd: 'file.txt/child' },
  'directory-command': { file: './adir', args: [], cwd: undefined },
} as const;
const ROUTES = ['spawn', 'execFile', 'exec'] as const;
const STDIO = ['pipe', 'inherit', 'ignore'] as const;

export default {
  setup: { files: { 'project/file.txt': 'x\n', 'project/adir/.keep': '' } },
  cwd: '/project',
  code: `
const cp = require('node:child_process');
const show = (value) => JSON.stringify(value, (_key, v) => (v === undefined ? '<undefined>' : v));
const pick = (e) => e && {
  name: e.name, message: e.message, code: e.code, errno: e.errno, syscall: e.syscall,
  path: e.path, spawnargs: e.spawnargs, cmd: e.cmd, killed: e.killed, signal: e.signal,
  keys: Object.keys(e),
};
const FAILURES = ${JSON.stringify(FAILURES)};
const start = (route, f, stdio) => {
  const opts = { stdio, ...(f.cwd ? { cwd: f.cwd } : {}) };
  if (route === 'spawn') return cp.spawn(f.file, f.args, opts);
  if (route === 'execFile') return cp.execFile(f.file, f.args, opts, () => {});
  return cp.exec([f.file, ...f.args].join(' '), opts, () => {});
};
const cell = (failure, route, stdio) => new Promise((resolve) => {
  let child;
  try {
    child = start(route, FAILURES[failure], stdio);
  } catch (e) {
    resolve(['throw', pick(e)]);
    return;
  }
  const log = [];
  const shape = {
    pid: typeof child.pid,
    streams: ['stdin', 'stdout', 'stderr'].map((n) => child[n] === null ? null : typeof child[n]),
    members: ['kill', 'ref', 'unref', 'send', 'disconnect'].map((m) => typeof child[m]),
    childProcess: child instanceof cp.ChildProcess,
  };
  child.unref?.();
  child.ref?.();
  child.on('spawn', () => log.push('spawn'));
  child.on('error', (e) => log.push(['error', pick(e)]));
  child.on('exit', (code, signal) => log.push(['exit', code, signal]));
  child.on('close', (code, signal) => {
    log.push(['close', code, signal, child.exitCode]);
    setTimeout(() => resolve([shape, log]), 20);
  });
});
const syncCell = (f) => {
  try {
    const r = cp.spawnSync(f.file, f.args, f.cwd ? { cwd: f.cwd } : {});
    return { ...r, error: pick(r.error), keys: Object.keys(r) };
  } catch (e) {
    return ['throw', pick(e)];
  }
};
(async () => {
  for (const failure of Object.keys(FAILURES)) {
    if (failure !== 'started') console.log(failure, 'spawnSync', show(syncCell(FAILURES[failure])));
    for (const route of failure === 'started' ? ['spawn'] : ${JSON.stringify(ROUTES)}) {
      for (const stdio of failure === 'started' ? ['pipe'] : ${JSON.stringify(STDIO)}) {
        console.log(failure, route, stdio, show(await cell(failure, route, stdio)));
      }
    }
  }
})();
`,
  // Only the control starts a node child (the `sh` of `exec` is a host program);
  // the physical-worker kind drains up to 10 s, this matrix outlasts the 1 s of `cjs`.
  kind: 'child-worker',
  expectedPhysicalWorkers: 1,
} satisfies ParityCase;
