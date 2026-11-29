import type { ParityCase } from '../../src/types.ts';

/**
 * node:events unit E (backlog runtime-js/events-static-surface, parity remove-all-listeners): Node v24.16.0's
 * stdout, stable over 300 runs.
 */
const c: ParityCase = {
  code: "'use strict';\n// runtime-js/events-remove-all-listeners-remove-listener-event `ee-remove-all.cjs` rows.\nconst EE = require('events');\nconst log = (...a) => console.log(...a);\nconst ee = new EE();\nfunction a() {} function b() {}\nee.on('removeListener', (name, fn) => log(`rm:${String(name)}:${fn.name}:${ee.listenerCount(name)}`));\nee.once('x', a); ee.on('x', b); ee.on('x', a);\nee.on('y', a);\nee.removeAllListeners('x');\nlog(`after-x:${ee.listenerCount('x')},${ee.listenerCount('y')},${ee.listenerCount('removeListener')}`);\nee.on('x', a);\nee.removeAllListeners();\nlog(`after-all:${ee.eventNames().length}`);\nconst u = new EE();\nu.on('x', a); u.on('y', a); u.on('z', a);\nu.removeAllListeners(undefined);\nlog('undefined arg', [u.listenerCount('x'), u.listenerCount('y'), u.listenerCount('z')].join(','));\nconst proto = EE.prototype.removeAllListeners;\nlog('same fn', process.removeAllListeners === proto);\n",
  expected:
    'rm:x:a:2\nrm:x:b:1\nrm:x:a:0\nafter-x:0,1,1\nrm:y:a:0\nrm:x:a:0\nafter-all:0\nundefined arg 1,1,1\nsame fn true\n',
};

export default c;
