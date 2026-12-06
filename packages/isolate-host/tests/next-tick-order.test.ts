/**
 * Owner runtime-js/next-tick-order-as-node: `process.nextTick` against promise jobs in the isolate
 * guest, `runCode` (`node -e`) and a sandbox's `exec('main.js')`, against live `node` over the same
 * source. Programs: `tests/browser-unit/fixtures/next-tick-order-programs.ts`. Each row prints
 * Node's line beside rifty's and is pinned to today's rifty line: a row that becomes Node's (or
 * changes at all) turns this red — move its pin to `'node'` then. Rows with a witness file also
 * compare what the file holds after the run (`exec` reads it back; `runCode` keeps no files). No ES
 * module row (this host has no ES module loader) and no Worker / child row (none here). An
 * unhandled rejection against a queued callback is `runtime-js/node-eval-unhandled-rejection-timing`'s.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  nextTickLine,
  nextTickOrderPrograms,
  nextTickSource,
} from '../../../tests/browser-unit/fixtures/next-tick-order-programs.ts';
import { type Sandbox, createSandbox, runCode } from '../src/index.ts';
import { nodeEval } from './support.ts';

type Pin = string | 'node';

const PATCHED_THEN =
  'name=,length=2,native=false,desc=true/false/true,species=true,receiver=TypeError:Method Promise.prototype.then called on incompatible receiver #<Object>,frames=cbFrame>wrapF';

/** Today's rifty line per row (`exec`), or `'node'`; a witness row adds ` witness=<content>`. */
const EXEC: Readonly<Record<string, Pin>> = {
  'top-tick-first': 'node',
  'top-then-first': 'node',
  // The `then` patch drains ticks only ahead of then-callbacks.
  'top-microtask-first': 'q,a,t',
  'in-tick': 'node',
  'in-promise-job': 'p1,t,p2,p3',
  // ... but ahead of every then-callback, one queued before the tick too.
  'then-before-tick': 'p1,t,p2',
  'finally-tick': 'f,t,p1,p2,p3,after',
  'thenable-tick': 'then,t,p1,a,p2,p3',
  'in-queue-microtask': 'q1,t,q2,q3',
  'after-await': 'a1,t,a2,a3',
  'async-iterator': 'ita,ticka,pa,itb,tickb,pb,end',
  timer: 'node',
  immediate: 'node',
  'fs-callback': 'node',
  'fs-promise': 'cb,t,p',
  nested: 't1,p0,p1,t2,p1b,p2',
  args: 'node',
  // stdout is Node's, but the promise queued before `exit()` still ran:
  // `runtime-js/node-eval-work-queued-at-exit-runs`.
  'exit-in-tick': 't1,exit witness=before,p',
  // A tick queued in an `'exit'` listener runs nothing, as Node (`_exiting`; PR #486).
  'tick-in-exit-listener': 'node',
  // Node's stream core over rifty's ticks (unit 8c-i): what live Node gives with them
  // (`fixtures/rifty-ticks.cjs`), `exec`'s `done` one link earlier. One promise callback at the second
  // link gives that line there too; which callback of the entry's it is was not established.
  'review-map': 'c0,c1,m1,c2,c3,c4,c5,c6,c7,c8,c9,c10,m2,c11,done1,2',
  'review-pipeline': 'c0,got,c1,c2,done,c3,c4,c5,c6,c7,c8,c9,c10,c11',
  'review-for-await': 'ita,tickaA,paA,itb,tickbA,pbA,end',
  'promise-surface': PATCHED_THEN,
  'then-surface':
    'ownPrototype=true,new=TypeError:Method Promise.prototype.then called on incompatible receiver [object Object]',
  'replaced-queue-microtask': 'node',
};

/** `runCode`: no witness; `done` one link later on one row. */
const RUN_CODE: Readonly<Record<string, Pin>> = {
  ...EXEC,
  'exit-in-tick': 'node',
  'review-pipeline': 'c0,got,c1,c2,c3,done,c4,c5,c6,c7,c8,c9,c10,c11',
};

const program = (name: string) => {
  const p = nextTickOrderPrograms.find((row) => row.name === name);
  if (p === undefined) throw new Error(`no next-tick program ${name}`);
  return p;
};
const source = (name: string) => nextTickSource(program(name));
const withWitness = (line: string, witness: string | undefined) =>
  witness === undefined ? line : `${line} witness=${witness}`;

/** Live `node main.js` in a fresh dir; its line, with the witness when the row has one. */
function nodeFile(name: string): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'isolate-next-tick-')));
  try {
    writeFileSync(join(dir, 'main.js'), source(name));
    const r = spawnSync(process.execPath, ['main.js'], {
      cwd: dir,
      env: {},
      encoding: 'utf8',
      timeout: 30_000,
    });
    let witness: string | undefined;
    if (program(name).nodeWitness !== undefined) {
      try {
        witness = readFileSync(join(dir, 'witness.txt'), 'utf8');
      } catch {
        witness = 'absent';
      }
    }
    return withWitness(nextTickLine(r.stdout), witness);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const pinned = (pins: Readonly<Record<string, Pin>>, withFile: boolean) =>
  Object.entries(pins).map(([name, pin]) => {
    const p = program(name);
    const node = withFile ? withWitness(p.node, p.nodeWitness) : p.node;
    return { name, node, rifty: pin === 'node' ? node : pin };
  });

describe('process.nextTick order vs promise jobs, isolate guest (owner runtime-js/next-tick-order-as-node)', () => {
  let sandbox: Sandbox;
  beforeAll(async () => {
    sandbox = await createSandbox();
  });
  afterAll(() => sandbox.destroy());

  it('runCode (node -e)', async () => {
    const rows = [];
    for (const name of Object.keys(RUN_CODE)) {
      const node = nextTickLine(nodeEval(source(name)).stdout);
      const result = await runCode(source(name));
      expect(result.exitCode, name).toBe(0);
      rows.push({ name, node, rifty: nextTickLine(result.stdout) });
    }
    expect(rows).toEqual(pinned(RUN_CODE, false));
  }, 120_000);

  it("a sandbox's exec('main.js')", async () => {
    const rows = [];
    for (const name of Object.keys(EXEC)) {
      await sandbox.remove('/workspace/witness.txt').catch(() => {});
      await sandbox.writeFile('/workspace/main.js', source(name));
      const result = await sandbox.exec('main.js');
      expect(result.exitCode, name).toBe(0);
      let witness: string | undefined;
      if (program(name).nodeWitness !== undefined) {
        try {
          witness = new TextDecoder().decode(await sandbox.readFile('/workspace/witness.txt'));
        } catch {
          witness = 'absent';
        }
      }
      rows.push({
        name,
        node: nodeFile(name),
        rifty: withWitness(nextTickLine(result.stdout), witness),
      });
    }
    expect(rows).toEqual(pinned(EXEC, true));
  }, 120_000);
});

/**
 * The oracle other tables take a tick-order difference from (`fixtures/rifty-ticks.cjs`, live Node with
 * rifty's ticks): a tick that throws is what the guest does with it. No listener: the process ends there,
 * no later tick runs; a listener: it hears the error and the queue goes on (`process.ts` `drainNextTicks`).
 */
describe("rifty's ticks in live Node: a tick that throws (PR #516 review)", () => {
  const programs = {
    unheard:
      "process.nextTick(() => { console.log('throw'); throw new Error('x'); });\nprocess.nextTick(() => console.log('after'));\n",
    heard:
      "process.on('uncaughtException', (e) => console.log('caught', e.message));\nprocess.nextTick(() => { console.log('throw'); throw new Error('x'); });\nprocess.nextTick(() => console.log('after'));\n",
    // The tick's error is no rejection of the promise callback that drained it.
    'under a promise callback':
      "Promise.resolve().then(() => 'a').then(() => console.log('later ran'), (e) => console.log('swallowed', e.message));\nprocess.nextTick(() => { throw new Error('x'); });\n",
    monitored:
      "process.on('uncaughtExceptionMonitor', (e) => console.log('monitor', e.message));\nprocess.on('uncaughtException', (e) => console.log('caught', e.message));\nprocess.nextTick(() => { throw new Error('x'); });\nprocess.nextTick(() => console.log('after'));\n",
    // The listeners as they are once the monitor ran (round 3).
    'a monitor that removes the listener':
      "process.on('uncaughtException', () => console.log('old'));\nprocess.once('uncaughtExceptionMonitor', () => { console.log('monitor'); process.removeAllListeners('uncaughtException'); });\nprocess.nextTick(() => { throw new Error('x'); });\nprocess.nextTick(() => console.log('after'));\n",
    'a monitor that adds the first listener':
      "process.once('uncaughtExceptionMonitor', () => { console.log('monitor'); process.on('uncaughtException', (e) => console.log('caught', e.message)); });\nprocess.nextTick(() => { throw new Error('x'); });\nprocess.nextTick(() => console.log('after'));\nprocess.on('exit', (c) => console.log('exit', c));\n",
    'a listener that throws':
      "process.on('uncaughtException', () => { console.log('listener'); throw new Error('y'); });\nprocess.on('exit', (c) => console.log('exit', c));\nprocess.nextTick(() => { throw new Error('x'); });\nprocess.nextTick(() => console.log('after'));\n",
    'monitored, unheard, exit listener':
      "process.on('uncaughtExceptionMonitor', (e) => console.log('monitor', e.message));\nprocess.on('exit', (c) => console.log('exit', c, process.listenerCount('uncaughtExceptionMonitor')));\nprocess.nextTick(() => { throw new Error('x'); });\n",
    // Node's fatal, whole (round 4): an 'exit' listener's exit code, and one that throws.
    'unheard, an exit listener sets the code':
      "process.on('exit', (c) => { console.log('exit', c); process.exitCode = 23; });\nprocess.nextTick(() => { throw new Error('x'); });\n",
    'unheard, a promise job pending':
      "process.on('exit', (c) => console.log('exit', c));\nPromise.resolve().then(() => console.log('p1'));\nprocess.nextTick(() => { throw null; });\n",
    'unheard, an exit listener queues a tick':
      "process.on('exit', () => { console.log('exit'); process.nextTick(() => console.log('late')); });\nprocess.nextTick(() => { throw new Error('x'); });\n",
    'unheard, the report sets the code':
      "Error.prepareStackTrace = () => { process.exitCode = 23; return 'report'; };\nprocess.nextTick(() => { throw new Error('x'); });\n",
    'unheard, a promise job sets the code':
      "Promise.resolve().then(() => { process.exitCode = 9; });\nprocess.nextTick(() => { throw new Error('x'); });\n",
    // The report never throws (round 6); a second fatal is nobody's; the program's own `queueMicrotask`.
    'unheard, a symbol':
      "process.on('exit', (c) => { console.log('exit', c); process.on('uncaughtException', (e) => console.log('late', e.message)); });\nprocess.nextTick(() => { throw Symbol('s'); });\n",
    'a second fatal':
      "process.on('uncaughtExceptionMonitor', (e) => console.log('monitor', e.message));\nprocess.on('exit', (c) => { console.log('exit', c); if (c === 1 && !globalThis.once) { globalThis.once = 1; process._exiting = false; process.nextTick(() => { console.log('t2'); throw new Error('y'); }); } });\nprocess.nextTick(() => { throw new Error('x'); });\n",
    'queueMicrotask replaced':
      "const q = queueMicrotask;\nglobalThis.queueMicrotask = (f) => { console.log('guest-qm'); q(f); };\nprocess.nextTick(() => console.log('t'));\nPromise.resolve().then(() => console.log('p'));\n",
    'not a function':
      "try { process.nextTick(1); } catch (e) { console.log(e.code); }\nprocess.nextTick(() => console.log('ran'));\n",
    'unheard, an exit listener throws':
      "process.on('uncaughtExceptionMonitor', (e) => console.log('monitor', e.message));\nprocess.on('exit', (c) => { console.log('exit', c); throw new Error('y'); });\nprocess.nextTick(() => { throw new Error('x'); });\n",
    'monitored, unheard':
      "process.on('uncaughtExceptionMonitor', (e) => console.log('monitor', e.message));\nprocess.nextTick(() => { throw new Error('x'); });\nprocess.nextTick(() => console.log('after'));\n",
  };
  for (const [name, text] of Object.entries(programs))
    it(name, async () => {
      const dir = realpathSync(mkdtempSync(join(tmpdir(), 'rifty-ticks-')));
      const sandbox = await createSandbox();
      try {
        writeFileSync(join(dir, 'main.js'), text);
        const shim = join(import.meta.dirname, 'fixtures/rifty-ticks.cjs');
        const node = spawnSync(process.execPath, ['-r', shim, 'main.js'], {
          cwd: dir,
          env: {},
          encoding: 'utf8',
        });
        await sandbox.writeFile('/workspace/main.js', text);
        const guest = await sandbox.exec('main.js');
        expect({ exit: node.status, stdout: node.stdout }).toEqual({
          exit: guest.exitCode,
          stdout: guest.stdout,
        });
      } finally {
        await sandbox.destroy();
        rmSync(dir, { recursive: true, force: true });
      }
    });
});
