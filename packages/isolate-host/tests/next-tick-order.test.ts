/**
 * Owner runtime-js/next-tick-order-as-node: `process.nextTick` against promise jobs in the isolate
 * guest, `runCode` (`node -e`) and a sandbox's `exec('main.js')`, against live `node` over the same
 * source. Programs: `tests/browser-unit/fixtures/next-tick-order-programs.ts`. Each row prints
 * Node's line beside rifty's and is pinned to today's rifty line: a row that becomes Node's (or
 * changes at all) turns this red — move its pin to `'node'` then. No ES module row (this host has
 * no ES module loader) and no Worker / child row (none here). An unhandled rejection against a
 * queued callback is `runtime-js/node-eval-unhandled-rejection-timing`'s.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  NEXT_TICK_HEADER,
  nextTickOrderPrograms,
} from '../../../tests/browser-unit/fixtures/next-tick-order-programs.ts';
import { type Sandbox, createSandbox, runCode } from '../src/index.ts';
import { nodeEval } from './support.ts';

type Pin = string | 'node';

const PATCHED_THEN =
  'name=,length=2,native=false,desc=true/false/true,species=true,receiver=TypeError:Method Promise.prototype.then called on incompatible receiver #<Object>,frames=cbFrame>wrapF';

/** Today's rifty line per row (`exec`), or `'node'`. */
const EXEC: Readonly<Record<string, Pin>> = {
  'top-tick-first': 'node',
  'top-then-first': 'node',
  // The `then` patch drains ticks only ahead of then-callbacks.
  'top-microtask-first': 'q,a,t',
  'in-tick': 'node',
  'in-promise-job': 'p1,t,p2,p3',
  'in-queue-microtask': 'q1,t,q2,q3',
  'after-await': 'a1,t,a2,a3',
  'async-iterator': 'ita,ticka,pa,itb,tickb,pb,end',
  timer: 'node',
  immediate: 'node',
  'fs-callback': 'node',
  'fs-promise': 'cb,t,p',
  nested: 't1,p0,p1,t2,p1b,p2',
  args: 'node',
  'exit-in-tick': 'node',
  'review-map': 'c0,c1,c2,c3,m1,c4,c5,c6,c7,m2,c8,c9,c10,c11,done1,2',
  'review-pipeline': 'c0,c1,got,c2,c3,c4,done,c5,c6,c7,c8,c9,c10,c11',
  'review-for-await': 'ita,tickaA,paA,itb,tickbA,pbA,end',
  'promise-surface': PATCHED_THEN,
  'replaced-queue-microtask': 'node',
};

/** `runCode` differs from `exec` on one row: `done` one link later. */
const RUN_CODE: Readonly<Record<string, Pin>> = {
  ...EXEC,
  'review-pipeline': 'c0,c1,got,c2,c3,c4,c5,done,c6,c7,c8,c9,c10,c11',
};

const program = (name: string) => {
  const p = nextTickOrderPrograms.find((row) => row.name === name);
  if (p === undefined) throw new Error(`no next-tick program ${name}`);
  return p;
};
const source = (name: string) => NEXT_TICK_HEADER + program(name).body;
const line = (stdout: string) => stdout.trim().split('\n').join(',');

/** Live `node main.js` in a fresh dir. */
function nodeFile(code: string): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'isolate-next-tick-')));
  try {
    writeFileSync(join(dir, 'main.js'), code);
    const r = spawnSync(process.execPath, ['main.js'], {
      cwd: dir,
      env: {},
      encoding: 'utf8',
      timeout: 30_000,
    });
    return line(r.stdout);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const pinned = (pins: Readonly<Record<string, Pin>>) =>
  Object.entries(pins).map(([name, pin]) => {
    const { node } = program(name);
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
      const node = line(nodeEval(source(name)).stdout);
      const result = await runCode(source(name));
      expect(result.exitCode, name).toBe(0);
      rows.push({ name, node, rifty: line(result.stdout) });
    }
    expect(rows).toEqual(pinned(RUN_CODE));
  }, 120_000);

  it("a sandbox's exec('main.js')", async () => {
    const rows = [];
    for (const name of Object.keys(EXEC)) {
      await sandbox.writeFile('/workspace/main.js', source(name));
      const result = await sandbox.exec('main.js');
      expect(result.exitCode, name).toBe(0);
      rows.push({ name, node: nodeFile(source(name)), rifty: line(result.stdout) });
    }
    expect(rows).toEqual(pinned(EXEC));
  }, 120_000);
});
