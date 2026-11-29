/**
 * node:events unit E (backlog runtime-js/events-static-surface, parity max-listeners-warning):
 * Node's MaxListenersExceededWarning through `process.emitWarning` — the warning object, the
 * `'warning'` event, symbol/`null` names, `setMaxListeners` validation. `node-cli-eval`: the
 * guest's `process` is rifty's (the `cjs` kind runs it beside the host Node's). The stderr text is
 * the Node test carrier's (`test-event-emitter-max-listeners-warning*.js`).
 */
import type { NodeCliEvalInvocation, ParityCase } from '../../src/types.ts';

const invocations: readonly NodeCliEvalInvocation[] = [
  {
    label: 'max-listeners-warning',
    nodeArgv: [
      '-e',
      "const EE = require('events');\nconst log = (...a) => console.log(...a);\n// Node's default writer is a 'warning' listener: off, so stdout alone carries the rows.\nprocess.removeAllListeners('warning');\nprocess.on('warning', (w) => log('warning', w.name, w.message, w.emitter && w.emitter.constructor.name, String(w.type), w.count, w.code));\nclass PassThrough extends EE {}\nconst p = new PassThrough();\nfor (let i = 0; i < 11; i++) p.on('unpipe', () => {});\nconst s = new EE();\nfor (let i = 0; i < 11; i++) s.on(Symbol('sym'), () => {});\nconst sy = Symbol('one');\nfor (let i = 0; i < 11; i++) s.on(sy, () => {});\nconst n = new EE();\nfor (let i = 0; i < 11; i++) n.on(null, () => {});\nconst once = new EE();\nonce.setMaxListeners(1);\nonce.on('x', () => {}); once.on('x', () => {}); once.on('x', () => {});\nlog('max', once.getMaxListeners(), EE.defaultMaxListeners, new EE().getMaxListeners());\ntry { once.setMaxListeners(-1); } catch (e) { log(e.code, e.message); }\ntry { once.setMaxListeners('1'); } catch (e) { log(e.code, e.message); }\ntry { EE.defaultMaxListeners = NaN; } catch (e) { log(e.code, e.message); }\nconst z = new EE(); z.setMaxListeners(0); for (let i = 0; i < 20; i++) z.on('x', () => {});\nlog('static get/set', EE.getMaxListeners(once));\nEE.setMaxListeners(3, once);\nlog('after static set', once.getMaxListeners());\ntry { EE.setMaxListeners(1, {}); } catch (e) { log(e.code, e.message); }\ntry { EE.getMaxListeners({}); } catch (e) { log(e.code, e.message); }\n// process's own removeAllListeners is EventEmitter's (rifty's override is gone; unit E).\nlog('process removeAllListeners', process.removeAllListeners === EE.prototype.removeAllListeners);\nlog('sync end');\n",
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
