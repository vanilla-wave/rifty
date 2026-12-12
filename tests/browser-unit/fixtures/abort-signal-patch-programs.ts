/**
 * Shared guest programs for the Cs `AbortSignal.prototype` patch (`packages/io/src/abort-signal-patch.ts`):
 * 1. The four Chromium engine facts the patch relies on (blocking 148 COI + no-COI specs, and the
 *    Chromium 108 floor step in `apps/playground/browser-support.js`).
 * 2. Parity rows (resisting listeners, options, errors, native EventTarget preservation).
 * 3. Declared divergences from Node by construction (each pinned with Node's value and Cs's reason).
 */

/**
 * The four Blink/Chromium engine facts `abort-signal-patch.ts` stands on (backlog
 * `runtime-js/stream-core-abort-listeners-host-event-target`). A Chromium upgrade that changes any
 * of these turns the blocking 148 browser lanes and the 108 floor step red instead of silently
 * breaking Cs.
 */
export const ABORT_SIGNAL_ENGINE_FACTS_PROGRAM = `'use strict';
const facts = {};

// Fact 1: at-target order on a non-DOM AbortSignal = registration order, capture included.
{
  const order1 = [];
  const s1 = new AbortController().signal;
  s1.addEventListener('x', () => order1.push('plain'));
  s1.addEventListener('x', () => order1.push('capture'), { capture: true });
  s1.dispatchEvent(new Event('x'));

  const order2 = [];
  const s2 = new AbortController().signal;
  s2.addEventListener('x', () => order2.push('capture'), { capture: true });
  s2.addEventListener('x', () => order2.push('plain'));
  s2.dispatchEvent(new Event('x'));
  facts.atTargetRegistrationOrder = order1.join(',') === 'plain,capture' && order2.join(',') === 'capture,plain';
}

// Fact 2: stop flag (cancelBubble) stays true after dispatch on a non-DOM AbortSignal, and
// re-dispatching that stopped Event calls no listener.
{
  const s = new AbortController().signal;
  let calls = 0;
  s.addEventListener('x', (e) => {
    calls++;
    e.stopImmediatePropagation();
  });
  const ev = new Event('x');
  s.dispatchEvent(ev);
  const afterFirst = ev.cancelBubble;
  ev.cancelBubble = false;
  const afterClear = ev.cancelBubble;
  s.dispatchEvent(ev);
  facts.stopFlagPersistsOnNonDom = afterFirst === true && afterClear === true && calls === 1;
}

// Fact 3: stopImmediatePropagation is the only immediate stop (stopPropagation does not hide later
// listeners on the same AbortSignal).
{
  const s = new AbortController().signal;
  const seen = [];
  s.addEventListener('x', (e) => {
    seen.push('L1');
    e.stopPropagation();
  });
  s.addEventListener('x', () => seen.push('L2'));
  s.dispatchEvent(new Event('x'));
  facts.stopPropagationDoesNotStopSameTarget = seen.join(',') === 'L1,L2';
}

// Fact 4: globalThis.reportError routes a rescued listener's throw to the worker's error channel
// synchronously without swallowing it.
{
  const { addAbortListener } = require('node:events');
  const seen = [];
  const onErr = (err) => seen.push(err && err.message ? err.message : String(err));
  process.once('uncaughtException', onErr);
  const ac = new AbortController();
  ac.signal.addEventListener('abort', (e) => e.stopImmediatePropagation());
  addAbortListener(ac.signal, () => {
    throw new Error('rescued-boom');
  });
  ac.abort();
  facts.reportErrorRoutesRescuedThrow =
    typeof globalThis.reportError === 'function' && seen.join(',') === 'rescued-boom';
}

console.log(JSON.stringify(facts));
`;

/** Parity rows that must match live Node v24.16.0 verbatim under Cs. */
export const ABORT_SIGNAL_PARITY_PROGRAM = `'use strict';
const { EventEmitter, addAbortListener, once } = require('node:events');
const util = require('node:util');
const { Readable, addAbortSignal } = require('node:stream');

(async () => {
  const out = {};

  // 1. events.addAbortListener resists stopImmediatePropagation
  {
    const log = [];
    const ac = new AbortController();
    ac.signal.addEventListener('abort', (e) => { log.push('stop'); e.stopImmediatePropagation(); });
    addAbortListener(ac.signal, () => log.push('resisted'));
    ac.signal.addEventListener('abort', () => log.push('plain-after'));
    ac.abort();
    out.addAbortListenerResist = log;
  }

  // Earlier ordinary listener, then a stopper. Internal options ignore inherited signal.
  {
    const ac = new AbortController();
    const log = [];
    let original;
    ac.signal.addEventListener('abort', e => { original = e; });
    ac.signal.addEventListener('abort', e => e.stopImmediatePropagation());
    Object.defineProperty(Object.prototype, 'signal', { configurable: true, value: AbortSignal.abort() });
    try {
      addAbortListener(ac.signal, function(e) { log.push(this === ac.signal && e === original); });
      ac.abort();
    } finally {
      delete Object.prototype.signal;
    }
    out.secondStopper = log;
  }

  // A captured push can still invoke a guest setter on a missing array index.
  for (const step of ['add', 'remove', 'rescue']) {
    const ac = new AbortController();
    let calls = 0, writes = 0, error;
    const listener = () => { calls++; };
    if (step === 'rescue') {
      ac.signal.addEventListener('abort', e => e.stopImmediatePropagation());
      addAbortListener(ac.signal, listener);
    }
    Object.defineProperty(Array.prototype, '0', {
      configurable: true,
      set() { writes++; throw new Error('inherited index'); },
    });
    try {
      if (step === 'rescue') ac.abort();
      else addAbortListener(ac.signal, listener);
    } catch (e) {
      error = e.message;
    } finally {
      delete Array.prototype[0];
    }
    if (step === 'remove') ac.signal.removeEventListener('abort', listener);
    if (step !== 'rescue') ac.abort();
    out['indexSetter_' + step] = { calls, writes, error };
  }

  // 2. events.once({ signal }) resists stopImmediatePropagation
  {
    const ee = new EventEmitter();
    const ac = new AbortController();
    ac.signal.addEventListener('abort', (e) => e.stopImmediatePropagation());
    const p = once(ee, 'x', { signal: ac.signal }).then(
      () => 'resolved',
      (e) => 'rejected:' + e.code,
    );
    ac.abort();
    ee.emit('x');
    out.eventsOnceResist = await p;
  }

  // 3. util.aborted(signal, resource) resists stopImmediatePropagation
  {
    const ac = new AbortController();
    ac.signal.addEventListener('abort', (e) => e.stopImmediatePropagation());
    const p = util.aborted(ac.signal, {}).then((e) => 'resolved:' + e.type);
    ac.abort();
    out.utilAbortedResist = await p;
  }

  // 4. stream.addAbortSignal resists stopImmediatePropagation
  {
    const ac = new AbortController();
    ac.signal.addEventListener('abort', (e) => e.stopImmediatePropagation());
    const r = addAbortSignal(ac.signal, new Readable({ read() {} }));
    const err = new Promise((res) => r.on('error', (e) => res(e.code)));
    ac.abort();
    out.streamAddAbortSignalResist = [await err, r.destroyed];
  }

  // 5. capture getter read once on removeEventListener of AbortSignal
  {
    const ac = new AbortController();
    let calls = 0;
    const f = () => calls++;
    ac.signal.addEventListener('abort', f);
    let reads = 0;
    ac.signal.removeEventListener('abort', f, { get capture() { return reads++ > 0; } });
    ac.abort();
    out.captureGetterOnce = [calls, reads];
  }

  // 6. function passed as options on AbortSignal
  {
    const ac = new AbortController();
    let calls = 0;
    const f = () => calls++;
    ac.signal.addEventListener('abort', f, () => {});
    ac.signal.removeEventListener('abort', f);
    ac.abort();
    out.functionOptions = calls;
  }

  // 7. invalid {signal} throws TypeError (never WeakRef error)
  {
    out.invalidSignal = [5, null, {}].map((s) => {
      try {
        new AbortController().signal.addEventListener('abort', () => {}, { signal: s });
        return 'ok';
      } catch (e) {
        return e.name + ':' + (e.message.includes('WeakRef') ? 'WEAKREF_BUG' : 'ok');
      }
    });
  }

  // 8. primitive this on AbortSignal.prototype.addEventListener throws TypeError
  {
    let prim = 'ok';
    try { AbortSignal.prototype.addEventListener.call(1, 'abort', () => {}); } catch (e) { prim = e.name; }
    out.primitiveThis = prim;
  }

  // 9. plain EventTarget stays completely unaffected
  {
    const et = new EventTarget();
    const log = [];
    et.addEventListener('x', (e) => { log.push('stop'); e.stopImmediatePropagation(); });
    et.addEventListener('x', () => log.push('after'));
    et.dispatchEvent(new Event('x'));
    out.plainEventTarget = log;
  }

  console.log(JSON.stringify(out));
})();
`;

/**
 * Declared differences from Node that remain by construction under Cs (each pinned against live
 * Node in the browser specs).
 */
export const ABORT_SIGNAL_DECLARED_PROGRAM = `'use strict';
const { addAbortListener } = require('node:events');
const out = {};

// 1. Same function registered plainly and through events.addAbortListener
{
  const ac = new AbortController();
  let calls = 0;
  const f = () => calls++;
  ac.signal.addEventListener('abort', f);
  addAbortListener(ac.signal, f);
  ac.abort();

  const ac2 = new AbortController();
  let calls2 = 0;
  const f2 = () => calls2++;
  ac2.signal.addEventListener('abort', f2);
  addAbortListener(ac2.signal, f2);
  ac2.signal.removeEventListener('abort', f2);
  ac2.abort();
  out.doubleRegistration = { abortCalls: calls, afterRemove: calls2 };
}

// 2. Stopping listener's rest runs after synchronous rescue in Cs (before in Node)
{
  const ac = new AbortController();
  const order = [];
  ac.signal.addEventListener('abort', (e) => {
    order.push('before-stop');
    e.stopImmediatePropagation();
    order.push('after-stop');
  });
  addAbortListener(ac.signal, () => order.push('rescued'));
  ac.abort();
  out.syncRescueOrder = order;
}

// 3. Rescued listener sees live eventPhase / currentTarget in Cs (0 / null in Node)
{
  const ac = new AbortController();
  let state = null;
  ac.signal.addEventListener('abort', (e) => e.stopImmediatePropagation());
  addAbortListener(ac.signal, (e) => {
    state = { phase: e.eventPhase, currentIsSignal: e.currentTarget === ac.signal };
  });
  ac.abort();
  out.rescuedEventState = state;
}

// 4. Cs defines own listener methods on AbortSignal.prototype (Node inherits from EventTarget.prototype)
{
  let wrapperSaw = false;
  const orig = EventTarget.prototype.addEventListener;
  EventTarget.prototype.addEventListener = function (...args) {
    wrapperSaw = true;
    return orig.apply(this, args);
  };
  try {
    const ac = new AbortController();
    ac.signal.addEventListener('abort', () => {});
  } finally {
    EventTarget.prototype.addEventListener = orig;
  }
  out.ownSignalMethods = {
    ownAdd: Object.hasOwn(AbortSignal.prototype, 'addEventListener'),
    ownRemove: Object.hasOwn(AbortSignal.prototype, 'removeEventListener'),
    wrapperSaw,
  };
}

// 5. Cs reports through the browser error channel. Node defers reports to nextTick.
const log = [];
process.on('uncaughtException', error => log.push('error:' + error.message));
process.on('unhandledRejection', error => log.push('rejection:' + error.message));
for (const mode of ['regular', 'stopped']) {
  const ac = new AbortController();
  if (mode === 'stopped') ac.signal.addEventListener('abort', e => e.stopImmediatePropagation());
  const err = kind => new Error(mode + ':' + kind);
  addAbortListener(ac.signal, () => Promise.reject(err('promise')));
  addAbortListener(ac.signal, () => ({ get then() { log.push('get'); throw err('getter'); } }));
  const result = { then(yes, no) {
    log.push(this === result && yes === undefined ? 'then' : 'wrong');
    no(err('thenable'));
  } };
  addAbortListener(ac.signal, () => result);
  addAbortListener(ac.signal, () => { log.push(mode + ':last'); });
  ac.abort();
  log.push(mode + ':after');
}
out.listenerResults = log;
process.on('exit', () => console.log(JSON.stringify(out)));
`;

export const ABORT_SIGNAL_DECLARED_NODE = {
  listenerResults: [
    'get',
    'then',
    'regular:last',
    'regular:after',
    'get',
    'then',
    'stopped:last',
    'stopped:after',
    'error:regular:getter',
    'error:regular:thenable',
    'error:stopped:getter',
    'error:stopped:thenable',
    'error:regular:promise',
    'error:stopped:promise',
  ],
  doubleRegistration: { abortCalls: 1, afterRemove: 0 },
  syncRescueOrder: ['before-stop', 'after-stop', 'rescued'],
  rescuedEventState: { phase: 0, currentIsSignal: false },
  ownSignalMethods: { ownAdd: false, ownRemove: false, wrapperSaw: true },
};

export const ABORT_SIGNAL_DECLARED_CS = {
  listenerResults: [
    'get',
    'error:regular:getter',
    'then',
    'error:regular:thenable',
    'regular:last',
    'regular:after',
    'get',
    'error:stopped:getter',
    'then',
    'error:stopped:thenable',
    'stopped:last',
    'stopped:after',
    'error:regular:promise',
    'error:stopped:promise',
  ],
  doubleRegistration: { abortCalls: 2, afterRemove: 1 },
  syncRescueOrder: ['before-stop', 'rescued', 'after-stop'],
  rescuedEventState: { phase: 2, currentIsSignal: true },
  ownSignalMethods: { ownAdd: true, ownRemove: true, wrapperSaw: false },
};
