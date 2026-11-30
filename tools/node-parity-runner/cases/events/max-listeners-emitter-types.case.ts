/**
 * node:events unit E (ADR-0580; PR #482 review round 3), parity max-listeners-emitter-types: the
 * MaxListeners warning names an emitter of any type as Node (`inspect(emitter, { depth: -1 })`), adding
 * a listener throws only where Node does (a Proxy's throwing trap); an accessor `name` is read.
 * `node-cli-eval`: the guest's `process` is rifty's. Node v24.16.0's stdout.
 */
import type { NodeCliEvalInvocation, ParityCase } from '../../src/types.ts';

const invocations: readonly NodeCliEvalInvocation[] = [
  {
    label: 'max-listeners-emitter-types',
    nodeArgv: [
      '-e',
      "const EE = require('events');\nconst util = require('util');\nconst lines = [];\nprocess.emitWarning = (w) => lines.push(/added to (.*?)\\. MaxListeners/s.exec(w.message)[1].split('\\n')[0]);\nconst mix = (o) => {\n  for (const k of Reflect.ownKeys(EE.prototype)) {\n    const d = Object.getOwnPropertyDescriptor(EE.prototype, k);\n    if (k !== 'constructor') Object.defineProperty(o, k, { ...d, configurable: true, enumerable: false });\n  }\n  EE.call(o);\n  return o;\n};\nconst row = (name, f) => {\n  lines.length = 0;\n  let out = 'ok';\n  try {\n    const e = f();\n    e.setMaxListeners(1);\n    e.on('x', () => {});\n    e.on('x', () => {});\n  } catch (x) {\n    out = 'throws ' + x.message;\n  }\n  console.log(name, out, name.startsWith('Proxy') ? lines.length : lines.join());\n};\nclass MyError extends Error {}\nclass MyDate extends Date {}\nrow('function', () => mix(function app() {}));\nrow('class', () => mix(class A {}));\nrow('Promise', () => mix(Promise.resolve()));\nrow('invalid Date', () => mix(new Date(NaN)));\nrow('Date', () => mix(new Date(0)));\nrow('Date subclass', () => mix(new MyDate(0)));\nrow('Date.prototype object', () => mix(Object.create(Date.prototype)));\nrow('Error', () => mix(new Error('boom')));\nrow('Error subclass', () => mix(new MyError('boom')));\nrow('RegExp', () => mix(/x/));\nrow('Array', () => mix([1]));\nrow('Map', () => mix(new Map()));\nfor (const trap of ['getPrototypeOf', 'getOwnPropertyDescriptor', 'ownKeys'])\n  row('Proxy, throwing ' + trap, () => new Proxy(new EE(), { [trap]() { throw new Error(trap); } }));\n// inspect itself: an accessor `name` is read; a Proxy whose descriptor trap throws, past depth.\nfunction f() {}\nObject.defineProperty(f, 'name', { get() { return 'dyn'; } });\nconsole.log(util.inspect(f));\nconst gopd = new Proxy({ a: 1 }, { getOwnPropertyDescriptor() { throw new Error('gopd'); } });\nconsole.log(util.inspect(gopd, { depth: -1 }), util.inspect({ gopd }, { depth: 0 }));\n",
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
