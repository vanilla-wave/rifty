// In a Node child with --expose-internals: io's shared primordials (what the stream core gets)
// and binding data against Node's own, printed as JSON for node-stream-bindings.test.ts.
import { createRequire } from 'node:module';
// The object the bindings hand the core (bindings-vs-node.mts observes that it reaches it).
import nodePrimordials from '../../src/primordials/generated/primordials.js';
import { primordials as shared } from '../../src/primordials/node-primordials.ts';
import { PRIMORDIALS } from '../../src/streams/node/generated/node-streams.js';
import { ZLIB_CONSTANTS } from '../../src/streams/node/zlib-constants.ts';

const primordials = shared as Readonly<Record<string, unknown>>;

const require = createRequire(import.meta.url);
const emitWarning = process.emitWarning;
process.emitWarning = () => {};
const node = require('internal/test/binding') as {
  primordials: Record<string, unknown>;
  internalBinding: (id: string) => Record<string, unknown>;
};
process.emitWarning = emitWarning;
const shape = (v: unknown) =>
  typeof v === 'function'
    ? { type: 'function', name: v.name, length: v.length }
    : { type: typeof v };
/** An object's prototype, extensibility and the distinct descriptor attributes of its own keys. */
const objectShape = (o: object) => ({
  proto: Object.getPrototypeOf(o) === null ? null : 'object',
  extensible: Object.isExtensible(o),
  attributes: [
    ...new Set(
      Reflect.ownKeys(o).map((k) => {
        const { value: _, ...attributes } = Object.getOwnPropertyDescriptor(o, k) ?? {};
        return JSON.stringify(attributes);
      }),
    ),
  ],
});
const rows = (PRIMORDIALS as readonly string[]).map((n) => {
  const a = primordials[n];
  const b = node.primordials[n];
  return {
    name: n,
    identical: a === b,
    rifty: shape(a),
    node: shape(b),
  };
});
// Node's file run again now: the module's object must be what it builds (keys in order, shapes).
const fresh: Record<string, unknown> = {};
nodePrimordials(undefined, fresh);
const keys = (o: object) => Reflect.ownKeys(o).map(String);
const nodeKeys = keys(node.primordials);
const zlib = node.internalBinding('constants').zlib as Record<string, number>;
const streamWrap = node.internalBinding('stream_wrap');
process.stdout.write(
  JSON.stringify({
    rows,
    built: {
      frozen: Object.isFrozen(primordials),
      proto: Object.getPrototypeOf(primordials),
      keys: JSON.stringify(keys(primordials)) === JSON.stringify(keys(fresh)),
      shapes: keys(fresh).filter(
        (k) => JSON.stringify(shape(primordials[k])) !== JSON.stringify(shape(fresh[k])),
      ),
    },
    onlyRifty: keys(primordials).filter((k) => !nodeKeys.includes(k)),
    onlyNode: nodeKeys.filter((k) => !keys(primordials).includes(k)),
    zlib: Object.entries(zlib).map(([k, v]) => [k, String(v)]),
    zlibShape: { node: objectShape(zlib), rifty: objectShape(ZLIB_CONSTANTS) },
    streamWrap: Object.fromEntries(
      ['kReadBytesOrError', 'kArrayBufferOffset', 'kBytesWritten', 'kLastWriteWasAsync'].map(
        (k) => [k, streamWrap[k]],
      ),
    ),
    streamBaseStateLength: (streamWrap.streamBaseState as Int32Array).length,
    uvEof: node.internalBinding('uv').UV_EOF,
  }),
);
