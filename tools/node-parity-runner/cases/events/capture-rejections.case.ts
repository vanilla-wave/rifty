import type { ParityCase } from '../../src/types.ts';

/**
 * node:events unit E (backlog runtime-js/events-static-surface, parity capture-rejections): Node v24.16.0's
 * stdout, stable over 300 runs.
 */
const c: ParityCase = {
  code: "'use strict';\nconst EE = require('events');\nconst log = (...a) => console.log(...a);\nlog('static', EE.captureRejections, typeof Object.getOwnPropertyDescriptor(EE, 'captureRejections').set);\ntry { EE.captureRejections = 1; } catch (e) { log('set 1', e.code, e.message); }\ntry { new EE({ captureRejections: 1 }); } catch (e) { log('opt 1', e.code, e.message); }\nconst a = new EE({ captureRejections: true });\na.on('error', (err) => log('a error', err.message));\na.on('x', async () => { throw new Error('ra'); });\nlog('emit a', a.emit('x'));\nconst b = new EE({ captureRejections: true });\nb[EE.captureRejectionSymbol] = (err, ev, ...args) => log('b symbol', err.message, ev, args);\nb.on('y', async (n) => { throw new Error('rb' + n); });\nb.emit('y', 1, 2);\nconst c = new EE({ captureRejections: true });\nc.on('error', (err) => log('c error', err.message));\nc.on('z', () => ({ get then() { throw new Error('then getter'); } }));\nc.emit('z');\nEE.captureRejections = true;\nconst d = new EE();\nd.on('error', (err) => log('d error (global default)', err.message));\nd.on('w', async () => { throw new Error('rd'); });\nd.emit('w');\nEE.captureRejections = false;\nlog('sync end', EE.captureRejectionSymbol === Symbol.for('nodejs.rejection'));\nprocess.on('unhandledRejection', (r) => log('unhandledRejection', r && r.message));\n",
  expected:
    'static false function\nset 1 ERR_INVALID_ARG_TYPE The "EventEmitter.captureRejections" property must be of type boolean. Received type number (1)\nopt 1 ERR_INVALID_ARG_TYPE The "options.captureRejections" property must be of type boolean. Received type number (1)\nemit a true\nc error then getter\nsync end true\na error ra\nb symbol rb1 y [ 1, 2 ]\nd error (global default) rd\n',
};

export default c;
