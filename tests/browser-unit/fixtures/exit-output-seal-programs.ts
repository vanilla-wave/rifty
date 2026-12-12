import type { Invariant } from '../../../tools/node-parity-runner/cases/fs/file-signal-too-late-program.ts';
import type { NodeFileProgram } from './node-file-programs.ts';

// An explicit `exit()` ends the process's output (Node: nothing runs after it). A kernel child that has
// created a Worker unwinds instead of blocking (ADR-0548), so its queued work may still run; it seals its
// own output when the exit is requested, so nothing that work writes arrives (compat process.md «Work
// already queued when `process.exit()` runs»). Rows: the route of the exit × the queued work (microtask,
// tick, timer, fs callback) × the stream, with and without a Worker (without one the realm blocks),
// from a file and from `node -e` (`eval-*`); `called-off`: the end is called off, the output stays open (pinned: order, lost fs callback);
// `effects-*`: what else the work does; `large-*`: output written before the exit and in `'exit'`
// listeners, read through a spawned child's pipes (pinned: rifty delivers it whole, Node truncates it).
const WORKER = `const { parentPort } = require('node:worker_threads');
parentPort.postMessage('up');
setInterval(() => {}, 1000);
`;

// An async child is a nested Worker too (ADR-0548); the `-e` rows use one or pass execArgv: [] (rifty refuses a
// Worker inheriting `-e` execArgv, a loud NotImplementedError). `send` has no
// callback (rifty: NotImplementedError, backlog `runtime-js/process-send-callback-argument`); `'error'` takes
// Node's EPIPE once the parent is gone.
const CHILD = `process.on('error', () => {});
process.on('disconnect', () => process.exit());
process.send('up');
setTimeout(() => {}, 10000);
`;

const ROUTES = `const { Worker } = require('node:worker_threads');
const fs = require('node:fs');
const path = require('node:path');
const [route, mode] = process.argv.slice(-2);
const worker =
  mode === 'worker' ? new Worker(path.join(__dirname, 'w.js'), { execArgv: [] })
  : mode === 'child' ? require('node:child_process').fork(path.join(__dirname, 'c.js'), [], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'] })
  : null;
function queue() {
  queueMicrotask(() => { console.log('microtask out'); console.error('microtask err'); });
  process.nextTick(() => { console.log('tick out'); console.error('tick err'); });
  setTimeout(() => { console.log('timer out'); console.error('timer err'); }, 0);
  fs.readFile(__filename, () => { console.log('io out'); console.error('io err'); });
}
function end() {
  process.once('exit', (code) => {
    console.log('exit listener ' + code);
    if (route === 'twice') { process.exit(4); console.log('after nested exit'); }
    if (route === 'called-off') throw new Error('called off');
  });
  queue();
  console.log('before exit ' + route);
  if (route === 'really-exit') process.reallyExit(3);
  else if (route === 'called-off') {
    try { process.exit(3); } catch (error) { console.log('exit threw ' + error.message); }
    if (worker !== null) worker.terminate();
    return;
  } else process.exit(3);
  console.log('after exit');
}
function run() {
  if (route === 'timer') setTimeout(end, 0);
  else if (route === 'promise') Promise.resolve().then(end);
  else end();
}
// Synchronous main deliberately exits during Worker construction. All other thread rows
// cross the startup microtask. fork() already owns a physical Worker when it returns.
if ((mode === 'worker' && route !== 'main') || route === 'message') worker.once('message', run);
else run();
`;

const LARGE_CHILD = `const [mode] = process.argv.slice(2);
if (mode === 'worker') new (require('node:worker_threads').Worker)(require('node:path').join(__dirname, 'w.js')).once('message', run);
else run();
function run() {
const bytes = (fill, size) => Buffer.alloc(size, fill);
for (let i = 0; i < 4; i++) process.stdout.write(bytes(65 + i, 300000));
process.stdout.write(bytes(69, 300000), () => {});
for (let i = 0; i < 4; i++) process.stderr.write(bytes(97 + i, 300000));
process.stderr.write(bytes(101, 300000), () => {});
process.on('exit', () => process.stdout.write('L1\\n'));
process.on('exit', () => {
  process.stdout.write(bytes(70, 1 << 20));
  process.stderr.write(bytes(102, 1 << 20));
  process.stdout.write('L2\\n');
});
process.on('exit', () => process.stderr.write('L3\\n'));
process.exit(5);
}
`;

// Each stream of the child against the bytes it wrote, in order: `prefix` (no byte changed or
// reordered), `whole` (none missing).
const LARGE_PARENT = `const { spawn } = require('node:child_process');
const bytes = (fill, size) => Buffer.alloc(size, fill);
const wrote = {
  stdout: Buffer.concat([65, 66, 67, 68, 69].map((fill) => bytes(fill, 300000)).concat([Buffer.from('L1\\n'), bytes(70, 1 << 20), Buffer.from('L2\\n')])),
  stderr: Buffer.concat([97, 98, 99, 100, 101].map((fill) => bytes(fill, 300000)).concat([bytes(102, 1 << 20), Buffer.from('L3\\n')])),
};
const child = spawn('node', ['child.js', process.argv[2]], { cwd: __dirname, stdio: ['ignore', 'pipe', 'pipe'] });
const parts = { stdout: [], stderr: [] };
child.stdout.on('data', (chunk) => parts.stdout.push(chunk));
child.stderr.on('data', (chunk) => parts.stderr.push(chunk));
child.on('close', (code) => {
  for (const name of ['stdout', 'stderr']) {
    const got = Buffer.concat(parts[name]);
    const prefix = got.length <= wrote[name].length && got.equals(wrote[name].subarray(0, got.length));
    console.log(name + ' prefix=' + prefix + ' whole=' + (prefix && got.length === wrote[name].length));
  }
  console.log('code=' + code);
});
`;

// A fatal error ends the child: what its `'exit'` listener wrote to both streams before the report
// arrives. The timer and message routes end through the browser's Worker error, which the parent
// could see before the child sealed; it then dropped undelivered output (`main`: timer route 1/80,
// row `…-terminate-in-exit-listener-uncaught` 11/80). The report's own bytes: compat process.md
// «Fatal error stderr bytes».
const FATAL_CHILD = `const { Worker } = require('node:worker_threads');
const route = process.argv[2];
const worker = new Worker(require('node:path').join(__dirname, 'w.js'));
process.once('exit', (code) => {
  worker.terminate();
  console.log('exit listener ' + code);
  console.error('exit listener err ' + code);
});
if (route === 'main') {
  console.log('before main');
  throw new Error('main');
}
worker.once('message', () => {
  console.log('before ' + route);
  if (route === 'timer') setTimeout(() => { throw new Error('timer'); }, 0);
  else if (route === 'promise') Promise.resolve().then(() => { throw new Error('promise'); });
  else if (route === 'rejection') Promise.reject(new Error('rejection'));
  else throw new Error('message');
});
`;

const FATAL_PARENT = `const { spawn } = require('node:child_process');
const child = spawn('node', ['child.js', process.argv[2]], { cwd: __dirname, stdio: ['ignore', 'pipe', 'pipe'] });
let out = '';
let err = '';
child.stdout.setEncoding('utf8').on('data', (chunk) => { out += chunk; });
child.stderr.setEncoding('utf8').on('data', (chunk) => { err += chunk; });
child.on('close', (code) => {
  process.stdout.write(out);
  const listener = 'exit listener err ' + code + '\\n';
  const report = err.slice(listener.length);
  console.log('stderr listener line: ' + (err.startsWith(listener) && !report.includes(listener)));
  console.log('fatal report: ' + report.includes('Error: ' + process.argv[2]));
  console.log('code=' + code);
});
`;

const fatal = (route: string): NodeFileProgram => ({
  name: `exit-output-seal-fatal-${route}`,
  files: { 'main.js': FATAL_PARENT, 'child.js': FATAL_CHILD, 'w.js': WORKER },
  argv: ['main.js', route],
  nodeStdout: `before ${route}\nexit listener 1\nstderr listener line: true\nfatal report: true\ncode=1\n`,
});

// Effects other than output that work queued at the exit would make, each appended to `eff.txt`: the
// realm's own file write, a `postMessage` and a `SharedArrayBuffer` store its Worker acts on.
const EFFECTS = `const { Worker } = require('node:worker_threads');
const fs = require('node:fs');
const path = require('node:path');
const kind = process.argv[2];
const flag = new Int32Array(new SharedArrayBuffer(4));
const worker = new Worker(path.join(__dirname, 'effects-w.js'), { workerData: flag.buffer });
worker.once('message', () => {
  const effects = () => {
    Atomics.store(flag, 0, 1);
    Atomics.notify(flag, 0);
    worker.postMessage('post');
    fs.appendFileSync(path.join(__dirname, 'eff.txt'), 'file;');
  };
  if (kind === 'timer') setTimeout(effects, 0);
  else queueMicrotask(effects);
  process.exit(3);
});
`;

const EFFECTS_WORKER = `const { parentPort, workerData } = require('node:worker_threads');
const fs = require('node:fs');
const path = require('node:path');
const flag = new Int32Array(workerData);
const mark = (what) => fs.appendFileSync(path.join(__dirname, 'eff.txt'), what + ';');
parentPort.on('message', () => mark('post'));
Atomics.waitAsync(flag, 0, 0).value.then(() => mark('sab'));
parentPort.postMessage('up');
`;

const effects = (kind: 'microtask' | 'timer'): NodeFileProgram => ({
  name: `exit-output-seal-effects-${kind}`,
  files: { 'main.js': EFFECTS, 'effects-w.js': EFFECTS_WORKER },
  argv: ['main.js', kind],
  witness: 'eff.txt',
});

const route = (name: string, mode: 'worker' | 'plain'): NodeFileProgram => ({
  name: `exit-output-seal-${name}-${mode}`,
  files: { 'main.js': ROUTES, 'w.js': WORKER },
  argv: ['main.js', name, mode],
});

// The same routes in a `node -e` child (spawned with an argv array: the carrier's shell line takes no
// parentheses): its explicit exit is settled by the eval lifecycle, which requests the end (and
// seals) only after its flush (#763 review).
const EVAL_PARENT = `const { spawn } = require('node:child_process');
const child = spawn('node', ['-e', "require('./routes.js')", ...process.argv.slice(2)], { cwd: __dirname, stdio: ['ignore', 'pipe', 'pipe'] });
let out = '';
let err = '';
child.stdout.setEncoding('utf8').on('data', (chunk) => { out += chunk; });
child.stderr.setEncoding('utf8').on('data', (chunk) => { err += chunk; });
child.on('close', (code) => {
  process.stdout.write(out + 'code=' + code + '\\n');
  process.stderr.write(err);
});
`;

const evalRoute = (name: string, mode: 'child' | 'worker' | 'plain'): NodeFileProgram => ({
  name: `exit-output-seal-eval-${name}-${mode}`,
  files: { 'main.js': EVAL_PARENT, 'routes.js': ROUTES, 'c.js': CHILD, 'w.js': WORKER },
  argv: ['main.js', name, mode],
});

// A realm report bypasses both child streams. With a live thread and a backlog of writes,
// a queued error could reach the parent before even the self-exit request.
const queuedFatal = (
  kind: 'throw' | 'rejection',
  when: 'before' | 'listener',
): NodeFileProgram => ({
  name: `exit-output-seal-queued-${when}-${kind}`,
  files: {
    'main.js': `const { Worker } = require('node:worker_threads');
const worker = new Worker(require('node:path').join(__dirname, 'w.js'));
worker.once('message', () => {
  const queue = () => queueMicrotask(() => {
    if (process.argv[2] === 'throw') throw new Error('queued throw');
    Promise.reject(new Error('queued rejection'));
  });
  process.on('exit', code => {
    require('node:fs').writeSync(1, 'listener ' + code + '\\n');
    if (process.argv[3] === 'listener') queue();
  });
  if (process.argv[3] === 'before') queue();
  // Two hundred one-byte writes can fill Node's nonblocking pipe (EAGAIN even on writeSync).
  const { writeSync } = require('node:fs');
  for (let i = 0; i < 10; i++) writeSync(1, 'A'.repeat(20));
  process.exit(3);
});
`,
    'w.js': WORKER,
  },
  argv: ['main.js', kind, when],
  nodeStdout: `${'A'.repeat(200)}listener 3\n`,
});

// IPC establishes that all three writes returned. A consumer subscribed before the kill
// receives both pipes by close. Node makes no ordering promise between the two pipes.
const killed: NodeFileProgram = {
  name: 'exit-output-seal-sigkill',
  files: {
    'main.js': `const child = require('node:child_process').fork('./child.js', [], {
  stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
});
let out = '';
let err = '';
child.stdout.on('data', b => { out += b; });
child.stderr.on('data', b => { err += b; });
child.once('message', () => {
  child.kill('SIGKILL');
  console.log('after kill');
});
child.on('exit', (code, signal) => console.log('exit', code, signal));
child.on('close', (code, signal) => console.log('close', code, signal, out, err));
`,
    'child.js': `process.stderr.write('A');
process.stdout.write('B');
process.stderr.write('C');
process.send('written');
setInterval(() => {}, 1000);
`,
  },
  argv: ['main.js'],
  nodeStdout: 'after kill\nexit null SIGKILL\nclose null SIGKILL B AC\n',
};

// Node truncates each stream to a prefix that varies with the parent's reads (its stdio to a
// `'pipe'` parent is a socket, written asynchronously on Linux; 60/60 runs truncated, load ~29):
// only «a prefix, in order» is Node's. rifty's pin: whole.
const LARGE_PREFIX: Invariant = {
  text: 'each stream a prefix of the bytes the child wrote, in order; status 5',
  broken: (stdout) =>
    /^stdout prefix=true whole=(?:true|false)\nstderr prefix=true whole=(?:true|false)\ncode=5\n$/u.test(
      stdout,
    )
      ? null
      : LARGE_PREFIX.text,
};

const large = (mode: 'worker' | 'plain'): NodeFileProgram => ({
  name: `exit-output-seal-large-${mode}`,
  files: { 'main.js': LARGE_PARENT, 'child.js': LARGE_CHILD, 'w.js': WORKER },
  argv: ['main.js', mode],
  nodeInvariant: LARGE_PREFIX.text,
});

/** The large rows' invariant, by program name. */
export const exitOutputSealInvariants: ReadonlyMap<string, Invariant> = new Map([
  ['exit-output-seal-large-worker', LARGE_PREFIX],
  ['exit-output-seal-large-plain', LARGE_PREFIX],
]);

export const exitOutputSealPrograms: readonly NodeFileProgram[] = [
  ...['main', 'timer', 'promise', 'message', 'really-exit', 'twice', 'called-off'].map((name) =>
    route(name, 'worker'),
  ),
  ...['main', 'timer', 'promise', 'really-exit', 'twice', 'called-off'].map((name) =>
    route(name, 'plain'),
  ),
  ...['main', 'timer', 'promise', 'message'].map((name) => evalRoute(name, 'child')),
  ...['main', 'timer', 'promise'].map((name) => evalRoute(name, 'plain')),
  evalRoute('message', 'worker'),
  ...['main', 'timer', 'promise', 'rejection', 'message'].map(fatal),
  effects('microtask'),
  effects('timer'),
  large('worker'),
  large('plain'),
  ...(['before', 'listener'] as const).flatMap((when) => [
    queuedFatal('throw', when),
    queuedFatal('rejection', when),
  ]),
  killed,
];
