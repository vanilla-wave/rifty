/**
 * Stream core 8a bindings (`src/streams/node/bindings.ts`, ADR-0575 §2) against Node v24.16.0's own
 * (a child with `--expose-internals`, `--no-node-snapshot` so Node builds its primordials at start):
 * the primordials are io's one object (`primordials/node-primordials.ts`, Node's own file), with Node's
 * keys, each of the core's Node's value or shape; the zlib constants and the StreamBase indices are
 * Node's binding data; the tables bind exactly the ids the generated core reads. Behaviour:
 * bindings-vs-node.mts and the differential (tests/integration/node-streams-differential.test.ts).
 */
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { boundIds } from '../src/streams/node/bindings.ts';
import { BINDINGS, INTERNAL_BINDINGS } from '../src/streams/node/generated/node-streams.js';
import { ZLIB_CONSTANTS } from '../src/streams/node/zlib-constants.ts';

const here = dirname(fileURLToPath(import.meta.url));
const tsx = createRequire(import.meta.url).resolve('tsx');
interface Shape {
  readonly type: string;
  readonly name?: string;
  readonly length?: number;
}
const probe = JSON.parse(
  execFileSync(
    process.execPath,
    [
      '--expose-internals',
      '--no-node-snapshot',
      '--import',
      tsx,
      join(here, 'fixtures/node-stream-bindings-vs-node.mts'),
    ],
    { encoding: 'utf8' },
  ),
) as {
  rows: { name: string; identical: boolean; rifty: Shape; node: Shape }[];
  built: { frozen: boolean; proto: null | object; keys: boolean; shapes: string[] };
  onlyRifty: string[];
  zlibShape: { node: unknown; rifty: unknown };
  onlyNode: string[];
  zlib: [string, string][];
  streamWrap: Record<string, number>;
  streamBaseStateLength: number;
  uvEof: number;
};

describe('stream core bindings = Node v24.16.0 bindings', () => {
  it("each primordial: Node's own value, or Node's construction (name, length)", () => {
    const off = probe.rows
      .filter((r) => !r.identical && JSON.stringify(r.rifty) !== JSON.stringify(r.node))
      .map((r) => `${r.name}: rifty ${JSON.stringify(r.rifty)}, Node ${JSON.stringify(r.node)}`);
    expect(off).toEqual([]);
    expect(probe.rows.length).toBe(85);
    // Values Node keeps as the intrinsic itself are the same object here (one realm).
    expect(probe.rows.filter((r) => r.identical).length).toBe(49);
  });

  it("the primordials are the object Node's file builds, with Node's keys", () => {
    expect(probe.built).toEqual({ frozen: true, proto: null, keys: true, shapes: [] });
    expect(probe.onlyNode).toEqual([]);
    // Do not «fix» this comparison: Node's snapshot-built primordials lack 9 keys (`PromiseTry`,
    // `ErrorIsError`, `RegExpEscape`, `MathF16round`, `AtomicsPause`, the Float16 `DataView` pair,
    // `ErrorStackTraceLimit`, `ErrorPrepareStackTrace`), so the child runs `--no-node-snapshot`; and
    // Node runs the file before its bootstrap sets `Error.prepareStackTrace`, while a rebuild sees it
    // (Node's own; no browser has one): one extra key. The core does not read it.
    expect(probe.onlyRifty).toEqual(['ErrorPrepareStackTrace']);
  });

  it("internalBinding('constants').zlib: Node's table, key order included", () => {
    expect(Object.entries(ZLIB_CONSTANTS).map(([k, v]) => [k, String(v)])).toEqual(probe.zlib);
  });

  // Node's test-zlib-const: `zlib.constants.Z_OK = 1` throws in strict mode, `delete` fails.
  it("internalBinding('constants').zlib: Node's object shape (null prototype, read-only keys)", () => {
    expect(probe.zlibShape.rifty).toEqual(probe.zlibShape.node);
  });

  it("internalBinding('stream_wrap') indices and 'uv'.UV_EOF: Node's", () => {
    expect(probe.streamWrap).toEqual({
      kReadBytesOrError: 0,
      kArrayBufferOffset: 1,
      kBytesWritten: 2,
      kLastWriteWasAsync: 3,
    });
    expect(probe.streamBaseStateLength).toBe(4);
    expect(probe.uvEof).toBe(-4095);
  });

  it('the tables bind exactly the ids the generated core reads', () => {
    expect(boundIds()).toEqual({
      modules: [...BINDINGS].sort(),
      internalBindings: [...INTERNAL_BINDINGS].sort(),
    });
  });
});
