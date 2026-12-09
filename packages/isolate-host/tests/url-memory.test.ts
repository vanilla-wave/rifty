/**
 * The guest `URL` engine's memory (ADR-0590): ada.wasm's linear memory is outside the isolate
 * heap limit, as zlib's (ADR-0573); the worker's RSS ceiling bounds it. Huge inputs end as Node's
 * answer or `termination: 'memory'`, never a host failure. The first parse builds the engine (its
 * module text and bytes, 0.8–1 MiB measured, from the heap budget): when they do not fit, the run ends as
 * `'memory'` — measured: V8 disposes the isolate for its limit before a catchable error exists; an
 * allocation the engine's wasm memory cannot serve calls `exhausted` (isolate-guest `url-engine.test.ts`).
 */
import { describe, expect, it } from 'vitest';
import { runCode } from '../src/index.ts';
import { nodeEval } from './support.ts';

/**
 * Fills the memory limit (heap and ArrayBuffers, one budget) to a room of ROOM, never past it: a
 * first run of the same program prints its capacity, the next fills to capacity − ROOM. Output goes
 * before it. Measured 2026-12-09 (20/20 runs per step): the program's ending needs no room (0 KiB);
 * the engine's first build needs 832 KiB (main 048c15181) / 1024 KiB (PR #733). ROOM is ≥ 2× the
 * one and ≤ ½ the other. A fill that tries past the limit (failed allocations) left the ending's
 * fate to heap layout: disposed or not by a few bytes of guest code.
 */
const ROOM = 256 * 1024;
const fill = (prefix: string, print: 0 | 1, cap: number): string =>
  `${prefix}const P = ${print}; console.log('start'); const held = []; let total = 0; let left = Number('${String(cap).padStart(10, '0')}'); let size = 1 << 24;
while (size >= 4096) { if (size > left) { size >>= 1; continue; } try { held.push(new ArrayBuffer(size)); left -= size; total += size; if (P) console.log(total); } catch { size >>= 1; } }
`;
/** `prefix`, then the fill leaving ROOM: the capacity read by a run of the same text. */
async function filled(prefix: string): Promise<string> {
  const probe = await runCode(fill(prefix, 1, 9_999_999_999));
  const capacity = Math.max(...probe.stdout.trim().split('\n').slice(1).map(Number));
  return fill(prefix, 0, capacity - ROOM);
}

describe('URL engine memory in the isolate guest', () => {
  // ada.wasm is inflated by zlib.wasm, whose module `node:zlib` shares (ADR-0590 decision B).
  for (const [label, code] of [
    [
      '`new URL` is the first to need the zlib engine',
      "const z = require('zlib'); console.log(new URL('http://ü.com/a b').href, z.gunzipSync(z.gzipSync('x')).toString())",
    ],
    [
      'the zlib engine already compiled',
      "const z = require('zlib'); const g = z.gzipSync('x'); console.log(new URL('http://ü.com/a b').href, z.gunzipSync(g).toString())",
    ],
  ] as const)
    it(`${label}: Node's answer`, { timeout: 60_000 }, async () => {
      const node = await nodeEval(code);
      expect(node.code).toBe(0);
      const r = await runCode(code);
      expect({ stdout: r.stdout, stderr: r.stderr, exitCode: r.exitCode }).toEqual({
        stdout: node.stdout,
        stderr: '',
        exitCode: 0,
      });
    });

  for (const [label, code] of [
    ['a 1e8-character host', "console.log(new URL('http://' + 'a'.repeat(1e8)).host.length)"],
    ['a 100 MB query', "console.log(new URL('http://a/?' + 'q'.repeat(1e8)).search.length)"],
  ] as const)
    it(`${label}: Node's answer`, { timeout: 120_000 }, async () => {
      const node = await nodeEval(code);
      expect(node.code).toBe(0);
      const r = await runCode(code, { timeoutMs: 60_000 });
      expect({ stdout: r.stdout, stderr: r.stderr, exitCode: r.exitCode }).toEqual({
        stdout: node.stdout,
        stderr: '',
        exitCode: 0,
      });
    });

  it(
    "a 100 MB non-ASCII query: its 300 MB href is over the 256 MiB heap: 'memory'",
    {
      timeout: 120_000,
    },
    async () => {
      const code = "console.log(new URL('http://a/?' + 'é'.repeat(5e7)).search.length)";
      expect((await nodeEval(code)).stdout).toBe('300000001\n');
      const r = await runCode(code, { timeoutMs: 60_000 });
      expect({ termination: r.termination, exitCode: r.exitCode }).toEqual({
        termination: 'memory',
        exitCode: null,
      });
    },
  );

  it(
    "the first parse cannot build the engine: 'memory', a guest catch does not keep the run",
    {
      timeout: 120_000,
    },
    async () => {
      // Control: the same program without a parse runs to its end.
      const control = await runCode(
        `${await filled('')}if (new URLSearchParams('a=1').get('a') !== '1') process.exitCode = 3`,
      );
      expect(control).toMatchObject({ stdout: 'start\n', stderr: '', exitCode: 0 });
      for (const [prefix, parse] of [
        ['', `new URL('http://a/b')`],
        ['', `URL.canParse('http://a/b')`],
        ['', `try { new URL('http://a/b') } catch (e) { console.log('caught', e.name) }`],
        // zlib.wasm compiled before the budget was spent: ada's own bytes still do not fit.
        ["require('zlib').gzipSync('a'); ", `new URL('http://a/b')`],
      ] as const) {
        const r = await runCode(`${await filled(prefix)}${parse}; console.log('after')`);
        expect({ parse, ...r }).toEqual({
          parse,
          stdout: 'start\n',
          stderr: '',
          exitCode: null,
          termination: 'memory',
        });
      }
    },
  );
});
