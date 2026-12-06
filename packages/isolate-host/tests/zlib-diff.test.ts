/**
 * The node:zlib goal's differential (map: unit 3's entry and exit) in the isolate host: the scenarios
 * of runtime-js/tests/zlib-engine/lib-zlib-diff.mjs (fixtures/zlib-diff/zlib-diff.js, unchanged) over
 * the guest's product `node:zlib` — Node's lib/zlib.js on the guest's Node stream core and the wasm
 * engine — against live Node over the same program. Values whole: bytes by length + hash, errors by
 * class, code, errno and message, stream state and event traces.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { inNode, inSandbox } from './package-closure.ts';

const PROGRAM = fileURLToPath(new URL('./fixtures/zlib-diff/zlib-diff.js', import.meta.url));
type Results = Record<string, { group: string; value: unknown }>;
const stream = {
  error: { error: 'Error', code: 'Z_STREAM_ERROR', errno: -2, message: 'stream error' },
};

describe('zlib-diff scenarios: the guest node:zlib vs Node (isolate host)', () => {
  it(
    'state 45/45 and load 1/1 = Node; memory, declared and Node-aborting rows pinned',
    { timeout: 180_000 },
    async () => {
      const files = new Map([
        ['zlib-diff.js', readFileSync(PROGRAM)],
        ['package.json', new TextEncoder().encode('{}\n')],
      ]);
      const nodeRun = inNode(files, 'zlib-diff.js', '');
      expect(nodeRun.exitCode, nodeRun.stderr).toBe(0);
      const riftyRun = await inSandbox(files, 'zlib-diff.js', 'aborts');
      expect(riftyRun.exitCode, riftyRun.stderr).toBe(0);
      const node = JSON.parse(nodeRun.stdout) as Results;
      const rifty = JSON.parse(riftyRun.stdout) as Results;
      const groups: Record<string, number> = {};
      const diffs: Record<string, { node: unknown; rifty: unknown }> = {};
      for (const [name, n] of Object.entries(node)) {
        groups[n.group] = (groups[n.group] ?? 0) + 1;
        if (JSON.stringify(n) !== JSON.stringify(rifty[name]))
          diffs[name] = { node: n.value, rifty: rifty[name]?.value };
      }
      expect(groups).toEqual({ state: 45, load: 1, declared: 2, memory: 8 });
      expect(diffs).toEqual({
        // ADR-0573 §1's declared memory model (unit 2): input taken when write() is called.
        'declared: inflate input changed in the first data event': {
          node: {
            error: {
              error: 'Error',
              code: 'Z_BUF_ERROR',
              errno: -5,
              message: 'unexpected end of file',
            },
          },
          rifty: { end: '202000:6d299b2a3e71368c', plain: true },
        },
        'declared: level-0 deflate input changed in the first data event': {
          node: { bytes: 200000, A: 134464 },
          rifty: { bytes: 200000, A: 0 },
        },
        // The guest's structuredClone is a ceiling (compat isolate-host.md, ROADMAP M14 direction E).
        'memory: deflate input moved by structuredClone transfer after write()': {
          node: { out: '121:2d427d68f634f3b5', inflated: 100000 },
          rifty: {
            scenarioThrew: {
              error: 'NotImplementedError',
              message:
                'Not implemented: isolate-host.structuredClone (not available in the rifty isolate host, ADR-0557)',
            },
          },
        },
      });
      // Where Node aborts the process: rifty only. The second keeps going, as the 'data' chunk is a copy
      // (rifty's Buffer#slice copies: backlog runtime-js/buffer-slice-is-a-copy), not a view of the
      // stream's output buffer.
      expect(
        Object.entries(rifty)
          .filter(([, r]) => r.group === 'aborts')
          .map(([name, r]) => [name, r.value]),
      ).toEqual([
        ['aborts: inflate input transferred before its continuation write', stream],
        [
          'aborts: a data chunk’s buffer transferred while the stream goes on',
          { out: '452:54f50fc0d4cd2159' },
        ],
      ]);
    },
  );
});
