/**
 * node:events unit E (ADR-0580; PR #482 review rounds 3–4), parity max-listeners-emitter-types: the
 * MaxListeners warning names an emitter as Node for the forms listed here (Node's `getConstructorName`
 * rule without its `wellKnownPrototypes` shortcut, `emitterName` in io's `events/bindings.ts`); adding a listener throws only where Node does. The
 * forms Node prints otherwise are declared (`node-events-suite.ts` `max-listeners-emitter-forms`; among them a bound function
 * as a `constructor`: the instance check reads `ctor.prototype`, so a bound plain function never matches and
 * a bound class can match falsely).
 * `node-cli-eval`: the guest's `process` is rifty's. Node v24.16.0's stdout.
 */
import type { NodeCliEvalInvocation, ParityCase } from '../../src/types.ts';

const invocations: readonly NodeCliEvalInvocation[] = [
  {
    label: 'max-listeners-emitter-types',
    nodeArgv: [
      '-e',
      "const EE = require('events');\nconst lines = [];\nprocess.emitWarning = (w) => lines.push(/added to (.*?)\\. MaxListeners/s.exec(w.message)[1].split('\\n')[0]);\nconst mix = (o) => {\n  for (const k of Reflect.ownKeys(EE.prototype)) {\n    const d = Object.getOwnPropertyDescriptor(EE.prototype, k);\n    if (k !== 'constructor') Object.defineProperty(o, k, { ...d, configurable: true, enumerable: false });\n  }\n  EE.call(o);\n  return o;\n};\nconst row = (name, f) => {\n  lines.length = 0;\n  let out = 'ok';\n  try {\n    const e = f();\n    e.setMaxListeners(1);\n    e.on('x', () => {});\n    e.on('x', () => {});\n  } catch (x) { out = 'throws ' + x.message; }\n  console.log(name + ':', out, lines.join());\n};\nconst anon = (() => class extends EE {})();\nrow('anonymous class', () => new anon());\nrow('own constructor function', () => Object.assign(new EE(), { constructor: function Custom() {} }));\nrow('own constructor getter', () => Object.defineProperty(new EE(), 'constructor', { get() { throw new Error('ran'); } }));\nrow('Symbol.hasInstance false', () => new (class H extends EE { static [Symbol.hasInstance]() { return false; } })());\nrow('Symbol.hasInstance throws', () => new (class H extends EE { static [Symbol.hasInstance]() { throw new Error('hi'); } })());\nrow('old style prototype', () => { function Old() { EE.call(this); } Old.prototype = Object.create(EE.prototype); return new Old(); });\nrow('util.inherits', () => { function Old() { EE.call(this); } require('util').inherits(Old, EE); return new Old(); });\nrow('null prototype', () => mix(Object.create(null)));\nrow('complex prototype', () => mix(Object.create(Object.create(null))));\nrow('static get name', () => new (class A extends EE { static get name() { return 'dyn'; } })());\nrow('static name symbol', () => new (class A extends EE { static name = Symbol('n'); })());\nrow('Array subclass', () => mix(new (class A2 extends Array {})()));\nrow('boxed Number', () => mix(new Number(5)));\nrow('boxed String', () => mix(new String('ab')));\nrow('Uint8Array', () => mix(new Uint8Array(4)));\nrow('arguments', () => mix((function () { return arguments; })(1)));\nrow('async function', () => mix(async function f() {}));\nrow('class', () => mix(class A {}));\nrow('class extends', () => mix(class A extends EE {}));\nrow('WeakMap', () => mix(new WeakMap()));\nrow('prototype object', () => mix(Object.create(EE.prototype, { constructor: { value: EE } })));\nrow('function', () => mix(function app() {}));\nrow('Promise', () => mix(Promise.resolve()));\nrow('invalid Date', () => mix(new Date(NaN)));\nrow('Date', () => mix(new Date(0)));\nrow('Date.prototype object', () => mix(Object.create(Date.prototype)));\nrow('Error', () => mix(new Error('boom')));\nrow('Error subclass', () => mix(new (class MyError extends Error {})('boom')));\nrow('Array', () => mix([1]));\nrow('Map', () => mix(new Map()));\nrow('Proxy', () => new Proxy(new (class K extends EE {})(), {}));\nlet keys = 0;\nrow('Proxy, throwing ownKeys', () => new Proxy(new (class K extends EE {})(), { ownKeys() { keys++; throw new Error('ownKeys'); } }));\nconsole.log('ownKeys calls', keys);\nrow('process', () => process);\nconst msg = (v) => { try { new EE().on('x', v); } catch (e) { return e.message.slice(60); } };\nconsole.log(msg(Object.assign(Object.create(null), { a: 1 })), msg({ constructor: undefined, a: 1 }), msg(Object.assign(new (class Foo {})(), { constructor: undefined })));\n",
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
