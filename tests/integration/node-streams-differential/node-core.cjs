// The differential's Node column: the generated core (io streams/node/generated/node-streams.js)
// over Node's own bindings — Node's primordials and internalBinding (`internal/test/binding`),
// Node's modules and internals for every bound id, the real `process`. A program's
// `require('stream')`, `stream/promises` and `fs` (its stream classes) get that core, as the
// rifty column's do (rifty-core.mts). usage: node --expose-internals --require node-core.cjs <entry>
'use strict';
const Module = require('node:module');
const { join } = require('node:path');

const emitWarning = process.emitWarning;
process.emitWarning = () => {}; // internal/test/binding's own "for internal testing only" warning
const { primordials, internalBinding } = require('internal/test/binding');
process.emitWarning = emitWarning;

// The generated file imports io's primordials itself: in this column that import is Node's own object,
// for this one load (the hook reads live intrinsics, so it goes before the program runs).
const PRIMORDIALS = Symbol.for('node-streams-differential.primordials');
globalThis[PRIMORDIALS] = primordials;
const hooks = Module.registerHooks({
  resolve: (specifier, context, next) =>
    specifier.endsWith('/primordials/node-primordials.ts')
      ? { url: 'node-core:primordials', format: 'module', shortCircuit: true }
      : next(specifier, context),
  load: (url, context, next) =>
    url === 'node-core:primordials'
      ? {
          format: 'module',
          shortCircuit: true,
          source: `export const primordials = globalThis[Symbol.for('${PRIMORDIALS.description}')];`,
        }
      : next(url, context),
});
const { default: createNodeStreamCore } = require(
  join(__dirname, '../../../packages/io/src/streams/node/generated/node-streams.js'),
);
hooks.deregister();
delete globalThis[PRIMORDIALS];
const nodeRequire = Module.createRequire(__filename);
// `rifty-io/errors` (generate-node-streams.mjs PRELUDE): Node's own `kIsNodeError` here.
const bind = (id) =>
  id === 'rifty-io/errors'
    ? { kIsNodeError: nodeRequire('internal/errors').kIsNodeError }
    : nodeRequire(id);
// lib/zlib.js defines a non-configurable `jsref` on `binding.Zlib.prototype` at load: the core's copy
// gets a subclass of Node's native `Zlib`, so Node's own `require('zlib')` still loads in this process.
const zlibBinding = {
  ...internalBinding('zlib'),
  Zlib: class Zlib extends internalBinding('zlib').Zlib {},
};
const load = createNodeStreamCore(
  (id) => (id === 'zlib' ? zlibBinding : internalBinding(id)),
  bind,
  process,
);
const { fsWithCoreStreams } = require('./fs-facade.cjs');
const over = {
  __proto__: null,
  stream: load('stream'),
  'stream/promises': load('stream/promises'),
  fs: fsWithCoreStreams(nodeRequire('fs'), load('internal/fs/streams')),
};
// The hook reads only intrinsics captured here: a program that replaces some (p1) reaches the
// core's lazy requires through it, and Node's own internal require reads none.
const { ReflectApply, StringPrototypeStartsWith, StringPrototypeSlice } = primordials;
const original = Module._load;
Module._load = function (request, parent, isMain) {
  const id = StringPrototypeStartsWith(request, 'node:')
    ? StringPrototypeSlice(request, 5)
    : request;
  if (
    (id === 'stream' || id === 'stream/promises' || id === 'fs') &&
    parent?.filename !== __filename
  )
    return over[id];
  return ReflectApply(original, this, [request, parent, isMain]);
};
module.exports = { load };
