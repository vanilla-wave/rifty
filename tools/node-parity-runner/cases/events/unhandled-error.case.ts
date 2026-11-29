import type { ParityCase } from '../../src/types.ts';

/**
 * node:events unit E (backlog runtime-js/events-static-surface, parity unhandled-error): Node v24.16.0's
 * stdout, stable over 300 runs.
 */
const c: ParityCase = {
  code: "'use strict';\nconst EE = require('events');\nconst log = (...a) => console.log(...a);\nconst show = (fn) => { try { fn(); log('no throw'); } catch (e) { log(e.name, e.code, JSON.stringify(e.message), e.context === undefined ? 'no context' : typeof e.context); } };\nshow(() => new EE().emit('error', 'str'));\nshow(() => new EE().emit('error'));\nshow(() => new EE().emit('error', { a: 1 }));\nshow(() => new EE().emit('error', 42n));\nconst err = new Error('boom');\nshow(() => new EE().emit('error', err));\nconst mon = new EE();\nconst seen = [];\nmon.on(EE.errorMonitor, (e) => seen.push('monitor ' + e.message));\nshow(() => mon.emit('error', new Error('m')));\nmon.on('error', (e) => seen.push('handler ' + e.message));\nmon.emit('error', new Error('h'));\nlog(seen.join('; '));\nclass Thing extends EE {}\nconst e2 = new Error('t');\nshow(() => new Thing().emit('error', e2));\nconst sym = Object.getOwnPropertySymbols(e2).map(String);\nlog('enhancer', sym.join(','), typeof e2[Object.getOwnPropertySymbols(e2)[0]]);\nconst stack = e2[Object.getOwnPropertySymbols(e2)[0]]();\nlog('enhanced head', stack.split('\\n')[0]);\nlog('enhanced block', /\\nEmitted 'error' event on Thing instance at:\\n/.test(stack));\n",
  expected:
    'Error ERR_UNHANDLED_ERROR "Unhandled error. (\'str\')" string\nError ERR_UNHANDLED_ERROR "Unhandled error. (undefined)" no context\nError ERR_UNHANDLED_ERROR "Unhandled error. ({ a: 1 })" object\nError ERR_UNHANDLED_ERROR "Unhandled error. (42n)" bigint\nError undefined "boom" no context\nError undefined "m" no context\nmonitor m; monitor h; handler h\nError undefined "t" no context\nenhancer Symbol(kEnhanceStackBeforeInspector) function\nenhanced head Error: t\nenhanced block true\n',
};

export default c;
