/**
 * `process.nextTick` against promise jobs in the isolate guest (ADR-0587), `runCode` (`node -e`) and a
 * sandbox's `exec('main.js')`, against live `node` over the same source: every row Node's line. Programs:
 * `tests/browser-unit/fixtures/next-tick-order-programs.ts`. Rows with a witness file also compare what
 * the file holds after the run (`exec` reads it back; `runCode` keeps no files). No ES module row (this
 * host has no ES module loader) and no Worker / child row (none here).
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

const ROWS = nextTickOrderPrograms.map((p) => p.name);
/**
 * `exec` rows not Node's, with today's line. The promise queued before an `exit()` in a tick runs in the
 * checkpoint V8 ends the call with (its stdout dropped, its write kept): JS cannot empty V8's microtask
 * queue — `runtime-js/node-eval-work-queued-at-exit-runs`.
 */
const EXEC_PINS: Readonly<Record<string, string>> = {
  'exit-in-tick': 't1,exit witness=before,p',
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

describe('process.nextTick order vs promise jobs, isolate guest', () => {
  let sandbox: Sandbox;
  beforeAll(async () => {
    sandbox = await createSandbox();
  });
  afterAll(() => sandbox.destroy());

  it('runCode (node -e)', async () => {
    const rows = [];
    for (const name of ROWS) {
      const node = nextTickLine(nodeEval(source(name)).stdout);
      const result = await runCode(source(name));
      expect(result.exitCode, name).toBe(0);
      rows.push({ name, node, rifty: nextTickLine(result.stdout) });
    }
    expect(rows).toEqual(
      ROWS.map((name) => ({ name, node: program(name).node, rifty: program(name).node })),
    );
  }, 120_000);

  it("a sandbox's exec('main.js')", async () => {
    const rows = [];
    for (const name of ROWS) {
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
    expect(rows).toEqual(
      ROWS.map((name) => {
        const p = program(name);
        const node = withWitness(p.node, p.nodeWitness);
        return { name, node, rifty: EXEC_PINS[name] ?? node };
      }),
    );
  }, 120_000);
});

/**
 * R3–R5 where the host's bridge delivers the callback (a timer, an fs completion) and where a program
 * replaces what the tick loop uses: exit status and stdout, Node's. Programs with no Node race (no
 * timer or immediate beside the ordered work, or none Node reaches).
 */
describe('ticks that throw, exit, follow a pool completion or meet replaced intrinsics', () => {
  const log =
    "const out = [];\nconst log = (s) => out.push(s);\nprocess.on('exit', () => console.log(out.join(',')));\n";
  const rows: Readonly<Record<string, string>> = {
    'R3, a rejection in a timer': `${log}process.on('unhandledRejection', (e) => { log('ur:' + e.message); process.nextTick(() => log('tu')); Promise.resolve().then(() => log('pu')); });\nsetTimeout(() => { Promise.reject(new Error('x')); process.nextTick(() => log('t')); Promise.resolve().then(() => log('p')); }, 0);\n`,
    'R3, a rejection in an fs callback': `${log}process.on('unhandledRejection', (e) => { log('ur:' + e.message); process.nextTick(() => log('tu')); Promise.resolve().then(() => log('pu')); });\nrequire('fs').stat('.', () => { Promise.reject(new Error('x')); process.nextTick(() => log('t')); Promise.resolve().then(() => log('p')); });\n`,
    'R4, a tick throws, heard': `${log}process.on('uncaughtException', (e) => log('ue:' + e.message));\nprocess.nextTick(() => { log('t1'); throw new Error('boom'); });\nprocess.nextTick(() => log('t2'));\nPromise.resolve().then(() => log('p'));\n`,
    'R4, in an fs callback': `${log}process.on('uncaughtException', (e) => log('ue:' + e.message));\nrequire('fs').stat('.', () => { process.nextTick(() => { log('t1'); throw new Error('boom'); }); process.nextTick(() => log('t2')); Promise.resolve().then(() => log('p')); });\n`,
    'R4, monitored and heard':
      "process.on('uncaughtExceptionMonitor', (e) => console.log('monitor', e.message));\nprocess.on('uncaughtException', (e) => console.log('caught', e.message));\nprocess.nextTick(() => { throw new Error('x'); });\nprocess.nextTick(() => console.log('after'));\n",
    'R4, under a promise callback':
      "process.on('uncaughtException', (e) => console.log('caught', e.message));\nPromise.resolve().then(() => 'a').then(() => console.log('later'), () => console.log('swallowed'));\nprocess.nextTick(() => { throw new Error('x'); });\n",
    'R4, unheard':
      "process.nextTick(() => { throw new Error('x'); });\nprocess.nextTick(() => console.log('after'));\n",
    'R4, its listener throws':
      "process.on('uncaughtException', () => { throw new Error('y'); });\nprocess.nextTick(() => { throw new Error('x'); });\n",
    'R4, its listener exits':
      "process.on('uncaughtException', () => process.exit(3));\nprocess.nextTick(() => { throw new Error('x'); });\n",
    'R3, unheard, beside an immediate and a timer':
      "Promise.reject(new Error('x'));\nsetImmediate(() => console.log('imm'));\nsetTimeout(() => console.log('timer'), 0);\n",
    'R3, caught by a tick queued in a microtask':
      "const p = Promise.reject(new Error('x'));\nconst H = () => { console.log('caught'); p.catch(() => console.log('handled')); };\nqueueMicrotask(() => process.nextTick(H));\n",
    'R3, caught by a tick queued in a microtask, heard':
      "process.on('unhandledRejection', (e) => console.log('ur:' + e.message));\nconst p = Promise.reject(new Error('x'));\nconst H = () => { console.log('caught'); p.catch(() => console.log('handled')); };\nqueueMicrotask(() => process.nextTick(H));\n",
    'R3, caught by a tick queued after await':
      "const p = Promise.reject(new Error('x'));\nconst H = () => { console.log('caught'); p.catch(() => console.log('handled')); };\n(async () => { await null; process.nextTick(H); })();\n",
    'R3, caught by a tick queued after await, heard':
      "process.on('unhandledRejection', (e) => console.log('ur:' + e.message));\nconst p = Promise.reject(new Error('x'));\nconst H = () => { console.log('caught'); p.catch(() => console.log('handled')); };\n(async () => { await null; process.nextTick(H); })();\n",
    'R3, caught by a tick a thenable queued':
      "const p = Promise.reject(new Error('x'));\nconst H = () => { console.log('caught'); p.catch(() => console.log('handled')); };\nPromise.resolve({ then(r) { process.nextTick(H); r(); } });\n",
    'R3, caught by a tick a thenable queued, heard':
      "process.on('unhandledRejection', (e) => console.log('ur:' + e.message));\nconst p = Promise.reject(new Error('x'));\nconst H = () => { console.log('caught'); p.catch(() => console.log('handled')); };\nPromise.resolve({ then(r) { process.nextTick(H); r(); } });\n",
    'R3, caught after awaiting a stream':
      "const { Readable } = require('stream');\nconst read = async () => { let s = ''; for await (const c of Readable.from(['a'])) s += c; return s; };\nconst fail = async () => { throw new Error('x'); };\n(async () => { const a = read(), b = fail(); console.log(await a); try { await b; } catch (e) { console.log('caught', e.message); } })();\n",
    'R3, two rejections heard, each queueing a microtask':
      "process.on('unhandledRejection', (r) => { console.log('ur', r.message); queueMicrotask(() => console.log('mt', r.message)); });\nPromise.reject(new Error('a'));\nPromise.reject(new Error('b'));\n",
    'R3, exitCode set across two handlers':
      "process.on('unhandledRejection', (r) => { if (r.message === 'a') queueMicrotask(() => { process.exitCode = 1; }); else process.exitCode = 0; });\nPromise.reject(new Error('a'));\nPromise.reject(new Error('b'));\n",
    'R3, exitCode set across two handlers, rejections made in exit':
      "process.on('unhandledRejection', (r) => { if (r.message === 'a') queueMicrotask(() => { process.exitCode = 1; }); else process.exitCode = 0; });\nprocess.on('exit', () => { Promise.reject(new Error('a')); Promise.reject(new Error('b')); });\n",
    'R4, two ticks throw, an immediate queued': `${log}process.on('uncaughtException', (e) => log('ue:' + e.message));\nprocess.nextTick(() => { throw new Error('a'); });\nprocess.nextTick(() => { throw new Error('b'); });\nprocess.nextTick(() => log('t3'));\nPromise.resolve().then(() => log('p'));\nsetImmediate(() => log('imm'));\n`,
    'R1, a crypto.randomBytes callback':
      "const o = [];\nprocess.on('exit', () => console.log(o.join(',')));\nconst P = (n) => () => { o.push(n); process.nextTick(() => o.push(n + 't')); queueMicrotask(() => o.push(n + 'q')); };\nrequire('crypto').randomBytes(8, P('a'));\n",
    'R1, a crypto.randomFill callback':
      "const o = [];\nprocess.on('exit', () => console.log(o.join(',')));\nconst P = (n) => () => { o.push(n); process.nextTick(() => o.push(n + 't')); queueMicrotask(() => o.push(n + 'q')); };\nrequire('crypto').randomFill(Buffer.alloc(8), P('a'));\n",
    'R1, a crypto.randomInt callback':
      "const o = [];\nprocess.on('exit', () => console.log(o.join(',')));\nconst P = (n) => () => { o.push(n); process.nextTick(() => o.push(n + 't')); queueMicrotask(() => o.push(n + 'q')); };\nrequire('crypto').randomInt(10, P('a'));\n",
    'R1, two crypto.randomBytes callbacks':
      "const o = [];\nprocess.on('exit', () => console.log(o.join(',')));\nconst P = (n) => () => { o.push(n); process.nextTick(() => o.push(n + 't')); queueMicrotask(() => o.push(n + 'q')); };\nrequire('crypto').randomBytes(8, P('a'));\nrequire('crypto').randomBytes(8, P('b'));\n",
    'R5, a tick exits':
      "process.nextTick(() => process.exit(5));\nprocess.nextTick(() => console.log('t2'));\nPromise.resolve().then(() => console.log('p'));\n",
    'R5, in a timer':
      "setTimeout(() => { process.nextTick(() => { console.log('t1'); process.exit(4); }); process.nextTick(() => console.log('t2')); Promise.resolve().then(() => console.log('p')); }, 0);\n",
    'R5, in an fs callback':
      "process.on('exit', (c) => console.log('exit', c));\nrequire('fs').stat('.', () => { process.nextTick(() => { console.log('t1'); process.exit(0); console.log('after'); }); process.nextTick(() => console.log('t2')); Promise.resolve().then(() => console.log('p')); });\n",
    'R5, its exit listener throws':
      "process.on('exit', () => { throw new Error('exit-listener'); });\nprocess.nextTick(() => { try { process.exit(5); } catch { console.log('caught'); } });\n",
    'R6, a tick queued once exiting':
      "process.on('exit', () => { console.log('exit'); process.nextTick(() => console.log('late')); });\nprocess.nextTick(() => console.log('tick'));\n",
    'queueMicrotask replaced':
      "const q = queueMicrotask;\nglobalThis.queueMicrotask = (f) => { console.log('guest-qm'); q(f); };\nprocess.nextTick(() => console.log('t'));\nPromise.resolve().then(() => console.log('p'));\n",
    'Reflect.apply replaced':
      "const apply = Reflect.apply;\nReflect.apply = () => { Reflect.apply = apply; console.log('hijacked'); };\nprocess.nextTick(() => console.log('tick'));\n",
    'process replaced':
      "const tick = process.nextTick;\nglobalThis.process = { _exiting: true };\ntick(() => console.log('tick'));\n",
    'not a function':
      "try { process.nextTick(1); } catch (e) { console.log(e.code); }\nprocess.nextTick(() => console.log('ran'));\n",
    'Function.prototype.call replaced':
      "const call = Function.prototype.call;\nFunction.prototype.call = function (receiver, ...args) { if (this.name === 'then') throw new Error('intercepted'); return Reflect.apply(call, this, [receiver, ...args]); };\ntry { Promise.resolve().then(() => console.log('then')); } catch (e) { Function.prototype.call = call; console.log(e.message); }\nFunction.prototype.call = call;\n",
  };
  type Outcome = { readonly exit: number | null; readonly stdout: string };
  /** Rows not Node's, per API, with today's result; each is checked to differ from Node's too. */
  const pins: Readonly<Record<string, { readonly exec?: Outcome; readonly runCode?: Outcome }>> = {
    // The rejection is reported a host turn late, so the due timer runs first:
    // `runtime-js/node-eval-unhandled-rejection-timing`.
    'R3, unheard, beside an immediate and a timer': { runCode: { exit: 1, stdout: 'timer\n' } },
    // Node runs no microtask after a handled throw until the next scope (the immediate's); isolated-vm's
    // checkpoint ends the call with them: `runtime-js/sync-fatal-queued-microtasks`.
    'R4, two ticks throw, an immediate queued': {
      exec: { exit: 0, stdout: 'ue:a,ue:b,t3,p,imm\n' },
      runCode: { exit: 0, stdout: 'ue:a,ue:b,t3,p,imm\n' },
    },
    // Both completions are microtasks of one checkpoint, not two loop turns:
    // `runtime-js/pool-completions-share-a-checkpoint`.
    'R1, two crypto.randomBytes callbacks': {
      exec: { exit: 0, stdout: 'a,at,b,bt,aq,bq\n' },
      runCode: { exit: 0, stdout: 'a,at,b,bt,aq,bq\n' },
    },
  };
  const inNode = (text: string) => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'isolate-next-tick-')));
    try {
      writeFileSync(join(dir, 'main.js'), text);
      const r = spawnSync(process.execPath, ['main.js'], { cwd: dir, env: {}, encoding: 'utf8' });
      return { exit: r.status, stdout: r.stdout };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
  for (const [name, text] of Object.entries(rows))
    it(name, async () => {
      const node = inNode(text);
      const evaled = nodeEval(text);
      const sandbox = await createSandbox();
      try {
        await sandbox.writeFile('/workspace/main.js', text);
        const guest = await sandbox.exec('main.js');
        const code = await runCode(text);
        expect({
          exec: { exit: guest.exitCode, stdout: guest.stdout },
          runCode: { exit: code.exitCode, stdout: code.stdout },
        }).toEqual({
          exec: pins[name]?.exec ?? node,
          runCode: pins[name]?.runCode ?? { exit: evaled.code, stdout: evaled.stdout },
        });
        if (pins[name]?.exec) expect(node, 'node').not.toEqual(pins[name]?.exec);
        if (pins[name]?.runCode)
          expect({ exit: evaled.code, stdout: evaled.stdout }, 'node -e').not.toEqual(
            pins[name]?.runCode,
          );
      } finally {
        await sandbox.destroy();
      }
    });
});
