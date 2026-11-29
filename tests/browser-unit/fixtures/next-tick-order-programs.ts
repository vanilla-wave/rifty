import type { NodeFileProgram } from './node-file-programs.ts';

// Unit runtime-js/next-tick-order-as-node: `process.nextTick` against promise jobs. Node v24.16.0
// (`lib/internal/process/task_queues.js`, `src/api/callback.cc`): when a callback of a loop turn
// returns, its ticks run before its microtasks, then microtasks, repeated until both are empty
// (and unhandled rejections are processed in that loop); a tick queued inside a microtask runs only
// once the microtask queue is empty. `node` below: every row 300/300 alone + 304/304 under load
// (16 parallel + 8 CPU burners); the throwing-tick row races in Node (258/300) and is not here; an
// unhandled rejection against a queued callback is `runtime-js/late-unhandled-rejection-drain`'s
// (browser hosts) and `runtime-js/node-eval-unhandled-rejection-timing`'s (isolate, `node -e`).
// Rows printing at `'exit'` see nothing that runs after it; that is only safe at a natural exit
// (the loop has drained). Rows where work can run after the print point (`exit()`, an `'exit'`
// listener) print each value at once (`direct`) and write `witness.txt`, read back after the run.
// Each host's carrier pins rifty's order beside Node's and goes red when a row becomes Node's:
// `tools/node-parity-runner/cases/process/next-tick-order.test.ts` (in-process),
// `packages/isolate-host/tests/next-tick-order.test.ts`, the node-file rows (Workbench, SDK).

/**
 * Declared races on the COI Workbench: late work races the kernel child's teardown (a late tick is
 * cut off about 1 ms in; a log after a 0 ms spin kept 3/3 and 5/5, after 1 ms 1/3 and 0/5). Row 18's
 * promise runs microseconds after `exit()` (won every run so far, nothing guarantees it); row 19's
 * tick is cut off before its log, after it, or not at all (the three outcomes `node -e` gave). When
 * PR #486 lands (a tick after `_exiting` dropped), row 19 becomes the pin `exit` (Node's).
 */
const COI_RACES: Readonly<Record<string, readonly string[]>> = {
  'exit-in-tick': ['t1\nexit\np\nwitness=before\n', 't1\nexit\nwitness=before\n'],
  'tick-in-exit-listener': ['exit\ntick-in-exit\n', 'exit\n', 'exit\ntick-in-exit\nstat-ok\n'],
};

export interface NextTickOrderProgram {
  readonly name: string;
  /** Logs with `log(s)`: the header prints every logged value, comma-joined, at `'exit'`. */
  readonly body: string;
  /** Node's printed line (a `direct` row: its lines, comma-joined). */
  readonly node: string;
  /** `log` prints at once, one line per value. */
  readonly direct?: true;
  /** Node's `witness.txt` after the run (the body writes it). */
  readonly nodeWitness?: string;
}

export const NEXT_TICK_HEADER =
  "const out = []; const log = (s) => out.push(s); process.on('exit', () => console.log(out.join(',')));\n";
export const NEXT_TICK_DIRECT_HEADER = 'const log = (s) => console.log(s);\n';

/** A program's whole source: its header, then its body. */
export const nextTickSource = (p: NextTickOrderProgram): string =>
  (p.direct ? NEXT_TICK_DIRECT_HEADER : NEXT_TICK_HEADER) + p.body;

/** Its printed values comma-joined, either header. */
export const nextTickLine = (stdout: string): string => stdout.trim().split('\n').join(',');

export const nextTickOrderPrograms: readonly NextTickOrderProgram[] = [
  {
    name: 'top-tick-first',
    body: "process.nextTick(() => log('t')); Promise.resolve().then(() => log('p'));\n",
    node: 't,p',
  },
  {
    name: 'top-then-first',
    body: "Promise.resolve().then(() => log('p')); queueMicrotask(() => log('q')); process.nextTick(() => log('t'));\n",
    node: 't,p,q',
  },
  {
    name: 'top-microtask-first',
    body: "queueMicrotask(() => log('q'));\n(async () => {\n  await null;\n  log('a');\n})();\nprocess.nextTick(() => log('t'));\n",
    node: 't,q,a',
  },
  {
    name: 'in-tick',
    body: "process.nextTick(() => { log('t1'); Promise.resolve().then(() => log('p')); process.nextTick(() => log('t2')); });\n",
    node: 't1,t2,p',
  },
  {
    name: 'in-promise-job',
    body: "Promise.resolve().then(() => { log('p1'); process.nextTick(() => log('t')); Promise.resolve().then(() => log('p2')).then(() => log('p3')); });\n",
    node: 'p1,p2,p3,t',
  },
  {
    // The `then` patch drains ticks at a then-callback's start: one queued before the tick too.
    name: 'then-before-tick',
    body: "Promise.resolve().then(() => { log('p1'); Promise.resolve().then(() => log('p2')); process.nextTick(() => log('t')); });\n",
    node: 'p1,p2,t',
  },
  {
    name: 'finally-tick',
    body: "Promise.resolve().finally(() => { log('f'); process.nextTick(() => log('t')); }).then(() => log('after'));\nPromise.resolve().then(() => log('p1')).then(() => log('p2')).then(() => log('p3'));\n",
    node: 'f,p1,p2,p3,after,t',
  },
  {
    name: 'thenable-tick',
    body: "const thenable = { then(resolve) { log('then'); process.nextTick(() => log('t')); resolve(); } };\nPromise.resolve(thenable).then(() => log('a'));\nPromise.resolve().then(() => log('p1')).then(() => log('p2')).then(() => log('p3'));\n",
    node: 'then,p1,a,p2,p3,t',
  },
  {
    name: 'in-queue-microtask',
    body: "queueMicrotask(() => { log('q1'); process.nextTick(() => log('t')); queueMicrotask(() => { log('q2'); queueMicrotask(() => log('q3')); }); });\n",
    node: 'q1,q2,q3,t',
  },
  {
    name: 'after-await',
    body: "(async () => { await null; log('a1'); process.nextTick(() => log('t')); await null; log('a2'); await null; log('a3'); })();\n",
    node: 'a1,a2,a3,t',
  },
  {
    name: 'async-iterator',
    body: "async function* gen() { yield 'a'; yield 'b'; }\n(async () => { for await (const v of gen()) { log('it' + v); process.nextTick(() => log('tick' + v)); Promise.resolve().then(() => log('p' + v)); } log('end'); })();\n",
    node: 'ita,pa,itb,pb,end,ticka,tickb',
  },
  {
    name: 'timer',
    body: "setTimeout(() => { log('A'); process.nextTick(() => log('tA')); Promise.resolve().then(() => log('pA')); }, 0);\nsetTimeout(() => { log('B'); process.nextTick(() => log('tB')); Promise.resolve().then(() => log('pB')); }, 0);\n",
    node: 'A,tA,pA,B,tB,pB',
  },
  {
    name: 'immediate',
    body: "setImmediate(() => { log('A'); Promise.resolve().then(() => log('pA')); process.nextTick(() => log('tA')); });\nsetImmediate(() => { log('B'); Promise.resolve().then(() => log('pB')); process.nextTick(() => log('tB')); });\n",
    node: 'A,tA,pA,B,tB,pB',
  },
  {
    name: 'fs-callback',
    body: "require('fs').stat('.', () => { log('cb'); Promise.resolve().then(() => log('p')); process.nextTick(() => log('t')); });\n",
    node: 'cb,t,p',
  },
  {
    name: 'fs-promise',
    body: "require('fs').promises.stat('.').then(() => { log('cb'); process.nextTick(() => log('t')); Promise.resolve().then(() => log('p')); });\n",
    node: 'cb,p,t',
  },
  {
    name: 'nested',
    body: "process.nextTick(() => { log('t1'); Promise.resolve().then(() => { log('p1'); process.nextTick(() => { log('t2'); Promise.resolve().then(() => log('p2')); }); Promise.resolve().then(() => log('p1b')); }); });\nPromise.resolve().then(() => log('p0'));\n",
    node: 't1,p0,p1,p1b,t2,p2',
  },
  {
    name: 'args',
    body: "process.nextTick(function () { log(arguments.length + ':' + [...arguments].join('/') + ':' + (this === globalThis)); }, 'x', 2, undefined);\n",
    node: '3:x/2/:true',
  },
  {
    name: 'exit-in-tick',
    direct: true,
    body: "const fs = require('fs');\nfs.writeFileSync('witness.txt', 'before');\nprocess.on('exit', () => log('exit'));\nprocess.nextTick(() => { log('t1'); process.exit(0); log('after-exit'); });\nprocess.nextTick(() => { log('t2'); fs.appendFileSync('witness.txt', ',t2'); });\nPromise.resolve().then(() => { log('p'); fs.appendFileSync('witness.txt', ',p'); });\n",
    node: 't1,exit',
    nodeWitness: 'before',
  },
  {
    name: 'tick-in-exit-listener',
    direct: true,
    // The tick stats a relative path: on the no-COI SDK it throws there (an uncaught throw in this
    // late tick fails the command: distribution/no-coi-exit-listener-tick-crash). The node-file pin
    // (stdout, stderr, exitCode null) does not tell this failure (status failed, WORKER_CRASHED,
    // worker replaced) from another one without an exit code; sdk-probe.spec.ts records those.
    body: "process.on('exit', () => {\n  log('exit');\n  process.nextTick(() => {\n    log('tick-in-exit');\n    require('node:fs').statSync('.');\n    log('stat-ok');\n  });\n});\n",
    node: 'exit',
  },
  {
    name: 'review-map',
    body: "const { Readable } = require('stream');\n(async () => { for (let i = 0; i < 12; i++) { await null; log('c' + i); } })();\nReadable.from([1, 2]).map((x) => { log('m' + x); return x; }).toArray().then((r) => log('done' + r));\n",
    node: 'c0,c1,m1,c2,c3,c4,c5,c6,c7,c8,c9,c10,c11,m2,done1,2',
  },
  {
    name: 'review-pipeline',
    body: "const { Readable, Writable } = require('stream');\nconst { pipeline } = require('stream/promises');\n(async () => { for (let i = 0; i < 12; i++) { await null; log('c' + i); } })();\npipeline(Readable.from(['x']), new Writable({ write(c, e, cb) { log('got'); cb(); } })).then(() => log('done'));\n",
    node: 'got,c0,c1,c2,c3,c4,c5,c6,c7,c8,c9,c10,c11,done',
  },
  {
    name: 'review-for-await',
    body: "const { Readable } = require('stream');\n(async () => { for await (const v of Readable.from(['a', 'b'])) { log('it' + v); process.nextTick(() => log('tick' + v + 'A')); Promise.resolve().then(() => log('p' + v + 'A')); } log('end'); })();\n",
    node: 'ita,paA,itb,pbA,tickaA,tickbA,end',
  },
  {
    name: 'promise-surface',
    body: "const then = Promise.prototype.then;\nconst d = Object.getOwnPropertyDescriptor(Promise.prototype, 'then');\nlog('name=' + then.name);\nlog('length=' + then.length);\nlog('native=' + /\\{\\s*\\[native code\\]\\s*\\}$/.test(Function.prototype.toString.call(then)));\nlog('desc=' + [d.writable, d.enumerable, d.configurable].join('/'));\nclass Sub extends Promise {}\nlog('species=' + (Sub.resolve(1).then(() => {}) instanceof Sub));\ntry { then.call({}, () => {}); } catch (e) { log('receiver=' + e.constructor.name + ':' + e.message); }\nlet frames = '';\nPromise.resolve().then(function cbFrame() { frames = new Error().stack.split('\\n').slice(1, 3).filter((l) => !l.includes('(node:')).map((l) => l.trim().split(' ')[1]).join('>'); });\nsetTimeout(() => log('frames=' + frames), 0);\n",
    node: 'name=then,length=2,native=true,desc=true/false/true,species=true,receiver=TypeError:Method Promise.prototype.then called on incompatible receiver #<Object>,frames=cbFrame',
  },
  {
    name: 'then-surface',
    body: "const then = Promise.prototype.then;\nlog('ownPrototype=' + Object.hasOwn(then, 'prototype'));\ntry { new then(); } catch (e) { log('new=' + e.constructor.name + ':' + e.message); }\n",
    node: 'ownPrototype=false,new=TypeError:then is not a constructor',
  },
  {
    name: 'replaced-queue-microtask',
    body: "const qm = globalThis.queueMicrotask;\nglobalThis.queueMicrotask = (fn) => { log('guest-qm'); qm(fn); };\nprocess.nextTick(() => log('t'));\nPromise.resolve().then(() => log('p'));\n",
    node: 't,p',
  },
];

/** ES module top level: module evaluation is itself a promise job, so the tick waits for `p`. */
export const NEXT_TICK_ESM_TOP = `${NEXT_TICK_HEADER}process.nextTick(() => log('t')); Promise.resolve().then(() => log('p'));\n`;

const RUN_IN = (kind: 'worker' | 'child') => `const path = require('path');
${kind === 'worker' ? "const { Worker } = require('worker_threads');" : "const { spawn } = require('child_process');"}
const files = ['top-tick-first.js', 'in-promise-job.js', 'after-await.js', 'timer.js'];
(async () => {
  const res = [];
  for (const f of files) {
    res.push(await new Promise((ok) => {
      const w = ${kind === 'worker' ? 'new Worker(path.join(__dirname, f), { stdout: true })' : "spawn(process.execPath, [path.join(__dirname, f)], { stdio: ['ignore', 'pipe', 'inherit'] })"};
      let s = '';
      w.stdout.setEncoding('utf8').on('data', (c) => { s += c; });
      w.on('${kind === 'worker' ? 'exit' : 'close'}', () => ok(f.replace('.js', '') + '=' + s.trim()));
    }));
  }
  console.log(res.join(' '));
})();
`;

const source = (name: string): string => {
  const program = nextTickOrderPrograms.find((p) => p.name === name);
  if (program === undefined) throw new Error(`no next-tick program ${name}`);
  return nextTickSource(program);
};

const recorded = (p: NextTickOrderProgram): string =>
  `${p.direct ? p.node.split(',').join('\n') : p.node}\n${p.nodeWitness === undefined ? '' : `witness=${p.nodeWitness}\n`}`;

/** `node main.js` rows of the node-file carrier (Workbench, SDK): `next-tick-<name>`. */
export const nextTickNodeFilePrograms: readonly NodeFileProgram[] = [
  ...nextTickOrderPrograms.map((p) => ({
    name: `next-tick-${p.name}`,
    files: { 'main.js': nextTickSource(p) },
    argv: ['main.js'],
    ...(p.nodeWitness === undefined ? {} : { witness: 'witness.txt' }),
    ...(COI_RACES[p.name] === undefined ? {} : { raceStdout: { COI: COI_RACES[p.name] } }),
    nodeStdout: recorded(p),
  })),
  {
    name: 'next-tick-esm-top',
    files: { 'main.mjs': NEXT_TICK_ESM_TOP },
    argv: ['main.mjs'],
    nodeStdout: 'p,t\n',
  },
];

/** Four rows, each in its own `worker_threads` Worker / child process: the COI host only (no-COI has neither). */
export const nextTickCoiNodeFilePrograms: readonly NodeFileProgram[] = (
  ['worker', 'child'] as const
).map((kind) => ({
  name: `next-tick-in-${kind}`,
  files: {
    'main.js': RUN_IN(kind),
    ...Object.fromEntries(
      ['top-tick-first', 'in-promise-job', 'after-await', 'timer'].map((n) => [
        `${n}.js`,
        source(n),
      ]),
    ),
  },
  argv: ['main.js'],
  nodeStdout:
    'top-tick-first=t,p in-promise-job=p1,p2,p3,t after-await=a1,a2,a3,t timer=A,tA,pA,B,tB,pB\n',
}));
