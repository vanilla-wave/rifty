/**
 * node:events unit E (ADR-0580; PR #482 review round 1), parity inspect-intrinsics-replaced: Node v24.16.0's stdout, stable
 * over 300 runs. The inspect Node's events reaches (`inspect(value, { depth: -1 })`: MaxListeners warning, `ERR_INVALID_ARG_TYPE`) with an intrinsic replaced by the guest; past `depth`, key-less and null-prototype objects. `node-cli-eval`: the guest's `process` is rifty's.
 */
import type { NodeCliEvalInvocation, ParityCase } from '../../src/types.ts';

const invocations: readonly NodeCliEvalInvocation[] = [
  {
    label: 'inspect-intrinsics-replaced',
    nodeArgv: [
      '-e',
      "const EE = require('events');\nconst util = require('util');\nconst log = (...a) => console.log(...a);\nconst { defineProperty: dp, getOwnPropertyDescriptor: gopd } = Object;\nconst warnings = [];\nprocess.removeAllListeners('warning');\nprocess.on('warning', (w) => warnings.push(w.message.slice(44, 92)));\nconst msg = (f) => { try { f(); return 'ok'; } catch (e) { return `throws ${e.message}`; } };\nclass PassThrough extends EE {}\n// Each intrinsic replaced alone: the second listener's MaxListeners warning and a null-prototype\n// listener's ERR_INVALID_ARG_TYPE (both `inspect(value, { depth: -1 })`) as Node's.\nconst trap = () => { throw new Error('replaced'); };\nconst cases = [\n  ['globalThis.Promise', globalThis, 'Promise', () => {}],\n  ['Object.keys', Object, 'keys', trap],\n  ['Object.getOwnPropertySymbols', Object, 'getOwnPropertySymbols', trap],\n  ['Object.is', Object, 'is', trap],\n  ['Array.isArray', Array, 'isArray', trap],\n  ['Array.prototype.slice', Array.prototype, 'slice', trap],\n  ['Array.prototype.map', Array.prototype, 'map', trap],\n  ['Array.prototype.join', Array.prototype, 'join', trap],\n  ['WeakSet.prototype.has', WeakSet.prototype, 'has', trap],\n  ['WeakSet.prototype.add', WeakSet.prototype, 'add', trap],\n  ['WeakMap.prototype.get', WeakMap.prototype, 'get', trap],\n  ['Object.prototype.isPrototypeOf', Object.prototype, 'isPrototypeOf', trap],\n  ['Function.prototype[Symbol.hasInstance] of Map', Map, Symbol.hasInstance, trap],\n  ['globalThis.String', globalThis, 'String', trap],\n  ['Buffer.isBuffer', Buffer, 'isBuffer', trap],\n];\nfor (const [label, obj, key, value] of cases) {\n  const p = new PassThrough();\n  p.setMaxListeners(1);\n  p.on('y', () => {});\n  const saved = gopd(obj, key);\n  dp(obj, key, { value, configurable: true, writable: true });\n  let add, bad;\n  try {\n    add = msg(() => p.on('y', () => {}));\n    bad = msg(() => new EE().on('x', Object.create(null)));\n  } finally {\n    if (saved) dp(obj, key, saved); else delete obj[key];\n  }\n  log(`${label}: add ${add}; null-prototype listener ${bad.slice(-40)}`);\n}\nsetTimeout(() => {\n  log('warnings', warnings.length, warnings[0]);\n  // Past `depth`, a key-less object prints whole; enumerable symbol keys count.\n  log(util.inspect(Object.create(null), { depth: -1 }));\n  log(util.inspect(Object.assign(Object.create(null), { a: 1 }), { depth: -1 }), util.inspect({ a: {} }, { depth: 0 }));\n  const hidden = {}; dp(hidden, Symbol('h'), { value: 1, enumerable: false });\n  log(util.inspect(hidden, { depth: -1 }), util.inspect(new PassThrough(), { depth: -1 }));\n}, 0);\n",
    ],
  },
];

const c: ParityCase = {
  kind: 'node-cli-eval',
  code: '',
  cwd: '/',
  expectedPhysicalWorkers: invocations.length,
  nodeCliEval: { sequential: invocations },
};

export default c;
