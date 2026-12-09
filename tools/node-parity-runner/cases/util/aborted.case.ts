import type { ParityCase } from '../../src/types.ts';

/**
 * `util.aborted(signal, resource)` (Node v24 `internal/abort_controller`): validation rejects (never
 * throws), an aborted signal resolves `undefined`, a later abort resolves the `'abort'` event, a
 * signal never aborted leaves it pending. Settlement order is printed. A listener that stops
 * propagation first: not here (browser hosts and this realm ignore Node's `kResistStopPropagation`,
 * backlog runtime-js/stream-core-abort-listeners-host-event-target; the isolate row is Node's).
 */
const c: ParityCase = {
  code: `
    const util = require('node:util');
    console.log(typeof util.aborted, util.aborted.length, util.aborted.name);
    const show = (label, f) => {
      let p;
      try { p = f(); } catch (e) { console.log(label, 'throws', e.code, e.name); return; }
      console.log(label, Object.prototype.toString.call(p));
      p.then(
        (v) => console.log(label, 'resolved', typeof v, v === undefined ? '' : v.type),
        (e) => console.log(label, 'rejected', e.code, e.name, e.message),
      );
    };
    show('no args', () => util.aborted());
    show('null signal', () => util.aborted(null, {}));
    show('string signal', () => util.aborted('x', {}));
    show('object signal', () => util.aborted({}, {}));
    show('number resource', () => util.aborted(AbortSignal.abort(), 1));
    show('null resource', () => util.aborted(new AbortController().signal, null));
    show('duck aborted', () => util.aborted({ aborted: true }, {}));
    show('aborted', () => util.aborted(AbortSignal.abort('why'), {}));
    show('array resource', () => util.aborted(AbortSignal.abort(), []));
    show('function resource', () => util.aborted(AbortSignal.abort(), () => {}));
    const ac = new AbortController();
    ac.signal.addEventListener('abort', () => console.log('first listener'));
    const resource = {};
    show('later', () => util.aborted(ac.signal, resource));
    const pending = new AbortController();
    show('never', () => util.aborted(pending.signal, {}));
    setTimeout(() => ac.abort(), 1);
    setTimeout(() => console.log('end', resource !== null), 20);
  `,
};

export default c;
