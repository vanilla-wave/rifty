/**
 * Owner runtime-js/next-tick-order-as-node: `process.nextTick` against promise jobs, in-process.
 * Programs and Node's order: `tests/browser-unit/fixtures/next-tick-order-programs.ts`. Each row
 * prints Node's line beside rifty's and is pinned to today's rifty line: a row that becomes Node's
 * (or changes at all) turns this red — move its pin to `'node'` then. Two setups:
 * - the runner's default mode: rifty's module loader in this realm, Node's globals (`process`
 *   and timers required from rifty; no `'exit'` event there, so each value prints at once), no
 *   `Promise.prototype.then` patch (`toolchain-build/parity-runner-next-tick-after-promise-jobs`);
 * - `node -e` (`kind: 'node-cli-eval'`): a real kernel Worker with the production entry bootstrap
 *   and process install (the patch included) — the in-process twin of the browser hosts' setup.
 *   Rows run five invocations per case (each a physical Worker).
 * Not here: rows that end the process or replace the host realm's globals in the default mode;
 * the witness file of the exit rows (no read-back of the Worker's files; the isolate and browser
 * carriers read it); an unhandled rejection against a queued callback
 * (`runtime-js/node-eval-unhandled-rejection-timing`; under `node -e` it races here: Node's order
 * 10/10 at load 6, the immediate first 5/5 at load 4–5).
 */
import { describe, expect, it } from 'vitest';
import {
  nextTickLine,
  nextTickOrderPrograms,
  nextTickSource,
} from '../../../../tests/browser-unit/fixtures/next-tick-order-programs.ts';
import { runInNode } from '../../src/run-in-node.ts';
import { runInRifty } from '../../src/run-in-rifty.ts';
import type { ParityCase } from '../../src/types.ts';

type Pin = string | 'node';

const REVIEW_MAP = 'c0,c1,c2,c3,m1,c4,c5,c6,c7,m2,c8,c9,c10,c11,done1,2';
const REVIEW_PIPELINE = 'c0,c1,got,c2,c3,c4,c5,done,c6,c7,c8,c9,c10,c11';
const REVIEW_FOR_AWAIT = 'ita,tickaA,paA,itb,tickbA,pbA,end';
const PATCHED_THEN =
  'name=,length=2,native=false,desc=true/false/true,species=true,receiver=TypeError:Method Promise.prototype.then called on incompatible receiver #<Object>,frames=cbFrame>wrapF';
const PATCHED_THEN_SURFACE =
  'ownPrototype=true,new=TypeError:Method Promise.prototype.then called on incompatible receiver [object Object]';

/** Today's rifty line per row, or `'node'`. */
const DEFAULT_MODE: Readonly<Record<string, Pin>> = {
  'top-tick-first': 'node',
  'top-then-first': 'p,q,t',
  'top-microtask-first': 'q,a,t',
  'in-tick': 'node',
  'in-promise-job': 'p1,t,p2,p3',
  // No patch: a tick queued in a microtask keeps its FIFO place, after a then queued before it.
  'then-before-tick': 'node',
  'finally-tick': 'f,p1,t,p2,p3,after',
  'thenable-tick': 'then,p1,t,a,p2,p3',
  'in-queue-microtask': 'q1,t,q2,q3',
  'after-await': 'a1,t,a2,a3',
  'async-iterator': 'ita,ticka,pa,itb,tickb,pb,end',
  timer: 'node',
  immediate: 'A,pA,tA,B,pB,tB',
  'fs-callback': 'cb,p,t',
  'fs-promise': 'cb,t,p',
  nested: 't1,p0,p1,t2,p1b,p2',
  args: 'node',
  'review-map': REVIEW_MAP,
  'review-pipeline': REVIEW_PIPELINE,
  'review-for-await': REVIEW_FOR_AWAIT,
  'promise-surface': 'node',
  'then-surface': 'node',
};

const EVAL_MODE: Readonly<Record<string, Pin>> = {
  'top-tick-first': 'node',
  'top-then-first': 'node',
  'top-microtask-first': 'q,a,t',
  'in-tick': 'node',
  'in-promise-job': 'p1,t,p2,p3',
  // The patch drains ticks at the start of every then-callback, one queued before the tick too.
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
  'review-map': REVIEW_MAP,
  'review-pipeline': REVIEW_PIPELINE,
  'review-for-await': REVIEW_FOR_AWAIT,
  'promise-surface': PATCHED_THEN,
  'then-surface': PATCHED_THEN_SURFACE,
  // rifty's nextTick schedules through the guest-replaceable global `queueMicrotask`.
  'replaced-queue-microtask': 'guest-qm,t,p',
};

/**
 * Late work under `node -e` races the kernel Worker's teardown (a late tick is cut off about 1 ms
 * in). Row 18 is a declared race: exactly the observed outcomes accepted, anything else red.
 * - row 18: the promise queued before `exit()` in a tick runs (stdout `t1,exit,p`, writes `before`,
 *   `before,p`: `runtime-js/node-eval-work-queued-at-exit-runs`) or is cut off (only `before`
 *   written). It runs microseconds after `exit()`, inside that call's checkpoint, the cut-off a
 *   round trip later: 100/100 runs (load 15–35), declared because nothing guarantees the margin.
 *   A promise job, not a tick: `_exiting` does not refuse it (Node's `exit()` never returns).
 * - row 19: a tick queued in an `'exit'` listener is refused (`_exiting`, PR #486): Node's `exit`,
 *   pinned (was a race: cut off before or after its log, or not at all).
 */
const EXIT_IN_TICK_WRITES = ['before', 'before,p'];

const program = (name: string) => {
  const p = nextTickOrderPrograms.find((row) => row.name === name);
  if (p === undefined) throw new Error(`no next-tick program ${name}`);
  return p;
};

/** `{ name, node, rifty }` per row as pinned: what the observed table must equal. */
const pinned = (names: readonly string[], pins: Readonly<Record<string, Pin>>) =>
  names.map((name) => {
    const { node } = program(name);
    const pin = pins[name];
    return { name, node, rifty: pin === 'node' ? node : pin };
  });

const DEFAULT_PRELUDE =
  "const process = require('node:process'); const { setTimeout, setImmediate } = require('node:timers');\nconst log = (s) => console.log(s);\n";

const chunks = (names: readonly string[], size: number): string[][] =>
  Array.from({ length: Math.ceil(names.length / size) }, (_, i) =>
    names.slice(i * size, i * size + size),
  );

describe('process.nextTick order vs promise jobs, in-process (owner runtime-js/next-tick-order-as-node)', () => {
  it('runner default mode', async () => {
    const rows = [];
    for (const name of Object.keys(DEFAULT_MODE)) {
      const testCase: ParityCase = { code: DEFAULT_PRELUDE + program(name).body };
      const node = nextTickLine(await runInNode(testCase));
      rows.push({ name, node, rifty: nextTickLine(await runInRifty(testCase)) });
    }
    expect(rows).toEqual(pinned(Object.keys(DEFAULT_MODE), DEFAULT_MODE));
  }, 120_000);

  for (const names of chunks(Object.keys(EVAL_MODE), 5)) {
    it(`node -e in a kernel Worker (production process install): ${names.join(', ')}`, async () => {
      const testCase: ParityCase = {
        kind: 'node-cli-eval',
        code: '',
        cwd: '/',
        expectedPhysicalWorkers: names.length,
        nodeCliEval: {
          sequential: names.map((name) => ({
            label: name,
            nodeArgv: ['-e', nextTickSource(program(name))],
          })),
        },
      };
      const results = (out: string) =>
        (JSON.parse(out) as { label: string; stdout: string }[]).map((r) => nextTickLine(r.stdout));
      const node = results(await runInNode(testCase));
      const rifty = results(await runInRifty(testCase));
      expect(names.map((name, i) => ({ name, node: node[i], rifty: rifty[i] }))).toEqual(
        pinned(names, EVAL_MODE),
      );
    }, 90_000);
  }

  const evalCase = (name: string): ParityCase => ({
    kind: 'node-cli-eval',
    code: '',
    cwd: '/',
    expectedPhysicalWorkers: 1,
    nodeCliEval: {
      sequential: [{ label: name, nodeArgv: ['-e', nextTickSource(program(name))] }],
    },
  });
  const evalLine = (out: string) =>
    nextTickLine((JSON.parse(out) as { stdout: string }[])[0]?.stdout ?? '');
  const writes = (contents: readonly string[]) =>
    contents.map((text) => ({
      kind: 'write' as const,
      provenance: 'guest' as const,
      actor: 'workbench-owner' as const,
      path: '/witness.txt',
      content: [
        {
          kind: 'file' as const,
          path: '/witness.txt',
          bytesHex: Buffer.from(text).toString('hex'),
        },
      ],
    }));

  it('node -e in a kernel Worker: exit-in-tick (declared race: the late promise runs or is cut off)', async () => {
    const testCase = evalCase('exit-in-tick');
    expect(program('exit-in-tick').nodeWitness).toBe('before');
    expect(evalLine(await runInNode(testCase))).toBe(program('exit-in-tick').node);
    let rifty: string;
    try {
      // The audit rejects any write beyond the pinned ones, and a pinned one that did not happen.
      rifty = evalLine(
        await runInRifty(testCase, {
          nodeCliEvalVfsProbe: { expectedGuestMutations: writes(EXIT_IN_TICK_WRITES) },
        }),
      );
    } catch (error) {
      // The other outcome: exactly the late promise's write missing, nothing else.
      expect(String(error)).toContain(
        `node-cli-eval VFS audit mismatch: ${JSON.stringify({ missing: writes(['before,p']), unexpected: [] })}`,
      );
      rifty = 'p cut off';
    }
    expect(['t1,exit,p', 'p cut off']).toContain(rifty);
  }, 60_000);

  it("node -e in a kernel Worker: tick-in-exit-listener (Node's: the tick is refused)", async () => {
    const testCase = evalCase('tick-in-exit-listener');
    const node = evalLine(await runInNode(testCase));
    expect(node).toBe(program('tick-in-exit-listener').node);
    expect(evalLine(await runInRifty(testCase))).toBe(node);
  }, 60_000);
});
