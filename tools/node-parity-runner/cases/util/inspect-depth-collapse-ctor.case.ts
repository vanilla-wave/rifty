import type { ParityCase } from '../../src/types.ts';

/**
 * util.inspect past depth names a collapsed object by its constructor and prints a key-less one
 * whole (Node getCtxName); node:events' MaxListeners warning reads inspect(target, { depth: -1 })
 * (backlog runtime-js/events-static-surface). Node v24.16.0's stdout, stable over 300 runs.
 */
const c: ParityCase = {
  code: "'use strict';\n// util.inspect past `depth`: Node names a collapsed object by its constructor (`getCtxName`) and\n// prints a key-less one whole; Node's MaxListeners warning reads `inspect(target, { depth: -1 })`.\nconst { inspect } = require('util');\nconst EE = require('events');\nclass PassThrough extends EE {}\nclass Empty {}\nconst rows = [\n  inspect(new PassThrough(), { depth: -1 }),\n  inspect(new EE(), { depth: -1 }),\n  inspect({ a: { b: 1 } }, { depth: 0 }),\n  inspect({ a: new PassThrough() }, { depth: 0 }),\n  inspect(new Empty(), { depth: -1 }),\n  inspect({}, { depth: -1 }),\n  inspect({ x: new Empty() }, { depth: 0 }),\n  inspect({ x: { y: 1 } }, { depth: -1 }),\n];\nfor (const r of rows) console.log(r);\n",
  expected:
    '[PassThrough]\n[EventEmitter]\n{ a: [Object] }\n{ a: [PassThrough] }\nEmpty {}\n{}\n{ x: Empty {} }\n[Object]\n',
};

export default c;
