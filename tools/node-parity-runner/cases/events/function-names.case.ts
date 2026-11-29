import { readFileSync } from 'node:fs';
import type { ParityCase } from '../../src/types.ts';

/**
 * node:events unit E (backlog runtime-js/events-static-surface, ADR-0580): name/length of every
 * function reachable from require('events') — the module, its statics and accessors, the prototype,
 * a once wrapper, on()'s iterator, EventEmitterAsyncResource, addAbortListener's disposable. One
 * program for every host: tests/integration/fixtures/node-events-names.cjs (also the packed
 * minified consumer's row, node-events-names-browser-proof.mjs).
 * Node v24.16.0's stdout, stable over 300 runs.
 */
const c: ParityCase = {
  code: readFileSync(
    new URL('../../../../tests/integration/fixtures/node-events-names.cjs', import.meta.url),
    'utf8',
  ),
  expected:
    'events.addAbortListener.value "addAbortListener"/2\nevents.once.value "once"/2\nevents.on.value "on"/2\nevents.getEventListeners.value "getEventListeners"/2\nevents.getMaxListeners.value "getMaxListeners"/1\nevents.listenerCount.value "listenerCount"/2\nevents.EventEmitter.value "EventEmitter"/1\nevents.captureRejections.get "get"/0\nevents.captureRejections.set "set"/1\nevents.EventEmitterAsyncResource.get "lazyEventEmitterAsyncResource"/0\nevents.defaultMaxListeners.get "get"/0\nevents.defaultMaxListeners.set "set"/1\nevents.setMaxListeners.value ""/0\nevents.init.value ""/1\nEventEmitter.prototype.constructor.value "EventEmitter"/1\nEventEmitter.prototype.setMaxListeners.value "setMaxListeners"/1\nEventEmitter.prototype.getMaxListeners.value "getMaxListeners"/0\nEventEmitter.prototype.emit.value "emit"/1\nEventEmitter.prototype.addListener.value "addListener"/2\nEventEmitter.prototype.on.value "addListener"/2\nEventEmitter.prototype.prependListener.value "prependListener"/2\nEventEmitter.prototype.once.value "once"/2\nEventEmitter.prototype.prependOnceListener.value "prependOnceListener"/2\nEventEmitter.prototype.removeListener.value "removeListener"/2\nEventEmitter.prototype.off.value "removeListener"/2\nEventEmitter.prototype.removeAllListeners.value "removeAllListeners"/1\nEventEmitter.prototype.listeners.value "listeners"/1\nEventEmitter.prototype.rawListeners.value "rawListeners"/1\nEventEmitter.prototype.listenerCount.value "listenerCount"/2\nEventEmitter.prototype.eventNames.value "eventNames"/0\nonce wrapper "bound onceWrapper"/0\non iterator.next.value "next"/0\non iterator.return.value "return"/0\non iterator.throw.value "throw"/1\non iterator.Symbol(Symbol.asyncIterator).value "[Symbol.asyncIterator]"/0\non iterator prototype.Symbol(Symbol.asyncIterator).value "[Symbol.asyncIterator]"/0\non iterator prototype.Symbol(Symbol.asyncDispose).value "[Symbol.asyncDispose]"/0\nEventEmitterAsyncResource "EventEmitterAsyncResource"/0\nEventEmitterAsyncResource.prototype.constructor.value "EventEmitterAsyncResource"/0\nEventEmitterAsyncResource.prototype.emit.value "emit"/1\nEventEmitterAsyncResource.prototype.emitDestroy.value "emitDestroy"/0\nEventEmitterAsyncResource.prototype.asyncId.get "get asyncId"/0\nEventEmitterAsyncResource.prototype.triggerAsyncId.get "get triggerAsyncId"/0\nEventEmitterAsyncResource.prototype.asyncResource.get "get asyncResource"/0\naddAbortListener disposable.Symbol(Symbol.dispose).value "[Symbol.dispose]"/0\n',
};

export default c;
