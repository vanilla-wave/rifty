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
 * Probe and retain in the same isolate. A separate run can print partial totals, and even a
 * complete total can be unreachable with a different allocation sequence (#734). Release each
 * successful trial before keeping the chunk. The last rejected trial is 128 KiB, less than
 * half the 317,891-byte ada output buffer alone. Leave 96 KiB for the control and print only
 * after the fill, so disposal during setup cannot pass for a failed parse.
 */
const FILL = `
globalThis.held = [];
let size = 1 << 24;
while (size >= 32 * 1024) {
  let trial;
  try {
    trial = new ArrayBuffer(size + 96 * 1024);
  } catch (e) {
    if (!(e instanceof RangeError)) throw e;
    size >>= 1;
    continue;
  }
  trial.transfer(0);
  held.push(new ArrayBuffer(size));
}
console.log('start');
`;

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
      const warm = "require('zlib').gzipSync('a'); ";
      for (const prefix of ['', warm]) {
        const control = await runCode(
          `${prefix}${FILL}if (new URLSearchParams('a=1').get('a') !== '1') process.exitCode = 3`,
        );
        expect(control, prefix).toEqual({ stdout: 'start\n', stderr: '', exitCode: 0 });
      }
      for (const [prefix, parse] of [
        ['', `new URL('http://a/b')`],
        ['', `URL.canParse('http://a/b')`],
        ['', `try { new URL('http://a/b') } catch (e) { console.log('caught', e.name) }`],
        // zlib.wasm compiled before the budget was spent: ada's own bytes still do not fit.
        [warm, `new URL('http://a/b')`],
      ] as const) {
        const r = await runCode(`${prefix}${FILL}${parse}; console.log('after')`);
        expect({ parse, ...r }, prefix).toEqual({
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
