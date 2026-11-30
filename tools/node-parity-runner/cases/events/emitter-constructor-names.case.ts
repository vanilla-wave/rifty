/**
 * node:events unit E (review round 1 S1): the constructor `name` of every guest-reachable emitter
 * class, as Node v24.16.0's — the MaxListeners warning reads it (`inspect(target, { depth: -1 })`
 * names `[process]`, not rifty's class). `node-cli-eval`: the guest's `process` is rifty's.
 */
import type { NodeCliEvalInvocation, ParityCase } from '../../src/types.ts';

const invocations: readonly NodeCliEvalInvocation[] = [
  {
    label: 'emitter-constructor-names',
    nodeArgv: [
      '-e',
      "// Each emitter's `constructor.name` as Node's: a MaxListeners warning names its target by it.\nconst EE = require('events');\nconst log = (...a) => console.log(...a);\nconst chain = (o) => {\n  const out = [];\n  for (let p = Object.getPrototypeOf(o); p; p = Object.getPrototypeOf(p))\n    out.push(Object.hasOwn(p, 'constructor') ? p.constructor.name : '-');\n  return out.join(' > ');\n};\nlog('process', process.constructor.name, chain(process), Object.prototype.toString.call(process));\nconst row = (label, make) => {\n  const o = make();\n  if (typeof o.on === 'function') o.on('error', () => {});\n  log(label, o.constructor.name, o instanceof EE);\n  return o;\n};\nconst cls = (label, C) => log(label, 'class', C.name, C.prototype instanceof EE);\nconst cp = require('child_process');\ncls('ChildProcess', cp.ChildProcess);\ncls('Worker', require('worker_threads').Worker);\nconst net = require('net');\ncls('net.Socket', net.Socket);\ncls('net.Server', net.Server);\nconst http = require('http');\ncls('http.Server', http.Server);\ncls('http.IncomingMessage', http.IncomingMessage);\ncls('http.ServerResponse', http.ServerResponse);\nconst stream = require('stream');\nfor (const k of ['Stream', 'Readable', 'Writable', 'Duplex', 'Transform', 'PassThrough'])\n  row(`stream.${k}`, () => new stream[k]());\nrow('readline.Interface', () =>\n  require('readline').createInterface({ input: new stream.PassThrough() }),\n).close();\nrow('EventEmitterAsyncResource', () => new EE.EventEmitterAsyncResource({ name: 'r' }));\nprocess.removeAllListeners('warning');\nprocess.on('warning', (w) => log('warning', w.name, w.message));\nprocess.setMaxListeners(1);\nprocess.on('foo', () => {});\nprocess.on('foo', () => {});\nlog('sync end');\n",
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
