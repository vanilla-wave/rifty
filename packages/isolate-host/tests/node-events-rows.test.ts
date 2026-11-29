/**
 * Unit E rows on the isolate host (backlog runtime-js/events-static-surface, ADR-0580): every
 * `tools/node-parity-runner/cases/events/` program of the unit, run by `runCode` and by
 * `node -e` of this Node; stdout and exit code equal (the in-process lane is the parity runner).
 * Plus the isolate-only rows: Node's `EventTarget` under `node:events` (`m10`'s counts) and the
 * unhandled-`'error'` fatal report.
 */
import { describe, expect, it } from 'vitest';
import type { ParityCase } from '../../../tools/node-parity-runner/src/types.ts';
import { runCode } from '../src/index.ts';
import { nodeEval } from './support.ts';

const CASES = [
  'surface',
  'shape-mode-store',
  'capture-rejections',
  'on-iterator',
  'unhandled-error',
  'max-listeners-warning',
  'remove-all-listeners',
  'intrinsics-replaced',
  'function-names',
] as const;

/** A case's program: its `code`, or a `node-cli-eval` case's `-e` source. */
async function programOf(name: string): Promise<string> {
  const c = (await import(`../../../tools/node-parity-runner/cases/events/${name}.case.ts`))
    .default as ParityCase;
  return c.kind === 'node-cli-eval'
    ? (c.nodeCliEval?.sequential[0]?.nodeArgv[1] as string)
    : c.code;
}

/** The parity runner's `cjs` kind prints no `process.removeAllListeners === EE.prototype…` row
 * difference; here the process is rifty's in both senses. */
describe('unit E programs: the isolate equals node -e', () => {
  for (const name of CASES) {
    it(name, { timeout: 120_000 }, async () => {
      const code = await programOf(name);
      const node = nodeEval(code);
      const guest = await runCode(code);
      expect({ stdout: guest.stdout, exitCode: guest.exitCode }).toEqual({
        stdout: node.stdout,
        exitCode: node.code,
      });
    });
  }
});

describe("isolate: Node's EventTarget under node:events", () => {
  it('statics, counts and the resisting abort listener equal node -e', async () => {
    const code = `
      const events = require('events');
      const ac = new AbortController();
      const f = () => {};
      ac.signal.addEventListener('abort', f);
      const et = new EventTarget();
      et.addEventListener('x', f);
      et.addEventListener('x', () => {});
      const rows = [
        events.getEventListeners(ac.signal, 'abort').length,
        events.getEventListeners(ac.signal, 'abort')[0] === f,
        events.listenerCount(et, 'x'),
        events.getMaxListeners(et),
      ];
      events.setMaxListeners(3, et);
      rows.push(events.getMaxListeners(et));
      ac.signal.addEventListener('abort', (e) => e.stopImmediatePropagation());
      let resisted = false;
      events.addAbortListener(ac.signal, () => { resisted = true; });
      const once = events.once(et, 'y', { signal: ac.signal }).catch((e) => e.name + ' ' + e.code);
      ac.abort();
      once.then((r) => console.log(JSON.stringify([...rows, resisted, r])));
    `;
    const node = nodeEval(code);
    expect(node.code).toBe(0);
    expect(await runCode(code)).toEqual({ stdout: node.stdout, stderr: '', exitCode: 0 });
  });
});

describe('isolate: an unhandled error event', () => {
  it("the fatal report carries Node's Emitted 'error' event block", async () => {
    const code =
      "const E = require('events'); class Thing extends E {} function f() { new Thing().emit('error', new Error('boom')); } f();";
    const node = nodeEval(code);
    const guest = await runCode(code);
    expect(guest.exitCode).toBe(node.code);
    // The block and its guest frames as Node prints them; Node's own `node:internal` frames are
    // rifty-runtime frames there, dropped (compat process.md fatal report).
    const block = (s: string) => s.slice(s.indexOf("Emitted 'error' event"));
    const guestFrames = (s: string) =>
      block(s)
        .split('\n')
        .filter((l) => /^\s+at (f \(|\[eval\]:)/.test(l) || l.startsWith('Emitted'));
    expect(guest.stderr).toContain("Emitted 'error' event on Thing instance at:");
    expect(guestFrames(guest.stderr)).toEqual(guestFrames(node.stderr));
  });
});
