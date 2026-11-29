// Engine facts ADR-0581 relies on, without rifty: run in a page or a worker.
(() => {
  const out = {};
  const head = (s) => (typeof s === 'string' ? s.split('\n')[0] : typeof s);
  class Late extends Error {
    constructor() {
      super();
      this.message = 'late';
    }
  }
  const P = function ErrorPrepareStackTrace(e, t) {
    return (
      (e.name === undefined ? 'Error' : String(e.name)) +
      (e.message ? `: ${e.message}` : '') +
      (t.length ? `\n    at ${t.join('\n    at ')}` : '')
    );
  };
  out.slotAbsent = Object.getOwnPropertyDescriptor(Error, 'prepareStackTrace') === undefined;
  const native = new Error('n');
  const nativeStack = native.stack;
  out.nativeLate = head(new Late().stack);
  Object.defineProperty(Error, 'prepareStackTrace', {
    value: P,
    writable: true,
    enumerable: false,
    configurable: true,
  });
  let calls = 0;
  const counting = (e, t) => {
    calls++;
    return P(e, t);
  };
  Error.prepareStackTrace = counting;
  const e = new Error('x');
  out.callsAtConstruct = calls;
  e.stack;
  e.stack;
  out.callsAfterTwoReads = calls;
  Error.prepareStackTrace = P;
  out.hookLate = head(new Late().stack);
  const c = {};
  Error.captureStackTrace(c);
  c.message = 'late';
  out.captureLate = head(c.stack);
  let recv;
  Error.prepareStackTrace = function (er, t) {
    recv = this;
    return P(er, t);
  };
  new Error('r').stack;
  out.receiverIsError = recv === Error;
  Error.prepareStackTrace = P;
  const same = new Error('n');
  out.framesEqualNative =
    same.stack.split('\n').slice(1).length === nativeStack.split('\n').slice(1).length;
  Error.prepareStackTrace = (() => 'bound').bind(null);
  out.bound = head(new Error('b').stack);
  Error.prepareStackTrace = 1;
  out.nonFunctionLate = head(new Late().stack);
  Error.prepareStackTrace = P;
  Error.prepareStackTrace = undefined;
  out.deletedLate = head(new Late().stack);
  Object.defineProperty(Error, 'prepareStackTrace', {
    value: P,
    writable: true,
    enumerable: false,
    configurable: true,
  });
  Error.prepareStackTrace = (_er, t) => t;
  const sites = new Error('s').stack;
  out.callSites = Array.isArray(sites) && typeof sites[0].getLineNumber;
  Error.prepareStackTrace = P;
  let fn;
  try {
    fn = new Function(
      'x',
      "'use strict'; return function ErrorPrepareStackTrace(error, trace) {\n  return x(error, trace);\n}",
    )(P);
    out.functionCtor = [String(fn).length, Reflect.ownKeys(fn).map(String)];
  } catch (err) {
    out.functionCtor = `THROW ${err.message}`;
  }
  return out;
})();
