/**
 * Unit E rows on the isolate host (ADR-0580): every
 * `tools/node-parity-runner/cases/events/` program of the unit, run by `runCode` and by
 * `node -e` of this Node; stdout and exit code equal (the in-process lane is the parity runner).
 * Plus the isolate-only rows: Node's `EventTarget` under `node:events` (`m10`'s counts) and the
 * unhandled-`'error'` fatal report.
 */
import { describe, expect, it } from 'vitest';
import { runCode } from '../src/index.ts';
import {
  DECLARED_ROWS,
  ROW_PROGRAMS,
  STACK_HEADER_PROGRAM,
  declaredRows,
  rowProgram,
  stackHeaderRows,
} from './node-events-suite.ts';
import { nodeEval } from './support.ts';

describe('unit E programs: the isolate equals node -e', () => {
  // `poison-all`: the isolate only (not run on the browser hosts).
  for (const name of [...ROW_PROGRAMS, 'poison-all']) {
    it(name, { timeout: 120_000 }, async () => {
      const code = await rowProgram(name);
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

describe("isolate: the stack header of Node errors (ADR-0581's realm hook, the realm kIsNodeError)", () => {
  it("header, message, code and context are Node's", async () => {
    const node = stackHeaderRows(nodeEval(STACK_HEADER_PROGRAM).stdout);
    const guest = stackHeaderRows((await runCode(STACK_HEADER_PROGRAM)).stdout);
    expect(guest).toEqual(node);
  });

  it("an unhandled non-Error 'error': Node's fatal header, code and context", async () => {
    const code = "const E = require('events'); new E().emit('error', 'str');";
    const guest = await runCode(code);
    expect(guest.exitCode).toBe(1);
    // Node: `Error [ERR_UNHANDLED_ERROR]: Unhandled error. ('str')`, frames, then the props.
    const node = nodeEval(code);
    const head = (s: string) => s.split('\n').find((l) => l.startsWith('Error'));
    expect(head(guest.stderr)).toBe(head(node.stderr));
    expect(head(guest.stderr)).toBe("Error [ERR_UNHANDLED_ERROR]: Unhandled error. ('str')");
    expect(guest.stderr).toContain("code: 'ERR_UNHANDLED_ERROR'");
    expect(guest.stderr).toContain("context: 'str'");
  });
});

describe('isolate: declared rows (owner outside node:events)', () => {
  for (const [name, row] of declaredRows('isolate')) {
    it(`${name}: pinned while ${row.owner} holds`, { timeout: 60_000 }, async () => {
      expect(nodeEval(row.code).stdout, 'Node').toBe(row.node);
      const guest = await runCode(row.code);
      expect({ stdout: guest.stdout, exitCode: guest.exitCode }, row.owner).toEqual({
        stdout: row.rifty,
        exitCode: 0,
      });
    });
  }
});

it("isolate: a captured rejection's 'error' after the promise jobs, as Node (ADR-0587)", async () => {
  const { code } = DECLARED_ROWS['capture-rejection-order'] as { code: string };
  const node = nodeEval(code);
  expect(node.stdout).toBe('tick m0 m1 m2 m3 error:r\n');
  expect((await runCode(code)).stdout).toBe(node.stdout);
});

describe('isolate: an unhandled non-Error holding a Buffer', () => {
  const program = (body: string) =>
    `try { new (require('events'))().emit('error', { code: 1, body: ${body} }); } catch (e) { console.log(e.message); }`;

  it('a small one: Node’s message', async () => {
    const code = program("Buffer.from('ab')");
    expect((await runCode(code)).stdout).toBe(nodeEval(code).stdout);
  });

  it('16 MiB: Node’s message (on one line)', { timeout: 60_000 }, async () => {
    const code = program('Buffer.alloc(16 << 20)');
    const node = nodeEval(code).stdout;
    expect(node).toMatch(/^Unhandled error\. \(\{\n {2}code: 1,\n {2}body: <Buffer 00 /);
    // rifty breaks no lines (`runtime-js/util-surface-completions`).
    expect(await runCode(code)).toMatchObject({
      stdout: node.replace(/\n +/gu, ' ').replace(/\n\}/u, ' }'),
      exitCode: 0,
    });
  });
});
