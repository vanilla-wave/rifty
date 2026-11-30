// Engine facts ADR-0581 relies on, without rifty: evaluated in a page or a worker.
// `Reflect.deleteProperty` stands for `delete` (a lint autofix must not turn it into `= undefined`).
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
    const name = e.name === undefined ? 'Error' : String(e.name);
    return `${name}${e.message ? `: ${e.message}` : ''}${t.length ? `\n    at ${t.join('\n    at ')}` : ''}`;
  };
  const dataSlot = (value) =>
    Object.defineProperty(Error, 'prepareStackTrace', {
      value,
      writable: true,
      enumerable: false,
      configurable: true,
    });
  out.slotAbsent = Object.getOwnPropertyDescriptor(Error, 'prepareStackTrace') === undefined;
  const nativeStack = new Error('n').stack;
  out.nativeLate = head(new Late().stack);
  dataSlot(P);
  let calls = 0;
  Error.prepareStackTrace = (e, t) => {
    calls++;
    return P(e, t);
  };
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
  out.framesEqualNative =
    new Error('n').stack.split('\n').length === nativeStack.split('\n').length;
  // A throwing hook: is the throw repeated on the second read?
  Error.prepareStackTrace = () => {
    throw new RangeError('hook');
  };
  const t = new Error('t');
  const reads = [];
  for (let i = 0; i < 2; i++) {
    try {
      reads.push(head(t.stack));
    } catch (err) {
      reads.push(`THROW ${err.message}`);
    }
  }
  out.throwingHookTwoReads = reads;
  Error.prepareStackTrace = P;
  // stackTraceLimit 0: is the hook called, and with what?
  const limit = Error.stackTraceLimit;
  let zeroArgs = 'not called';
  Error.prepareStackTrace = (er, trace) => {
    zeroArgs = [Array.isArray(trace), trace.length];
    return P(er, trace);
  };
  Error.stackTraceLimit = 0;
  const z = new Late();
  out.limit0 = [head(z.stack), zeroArgs];
  Error.stackTraceLimit = limit;
  // An accessor slot (ADR-0450 mode): is its getter honoured, and how often is it read?
  let getterReads = 0;
  Object.defineProperty(Error, 'prepareStackTrace', {
    get() {
      getterReads++;
      return (er, trace) => `accessor:${P(er, trace)}`;
    },
    configurable: true,
  });
  out.accessorSlot = [head(new Error('a').stack), getterReads];
  dataSlot(P);
  // Which reads fix the header: getOwnPropertyDescriptor of `stack`, then a message change.
  const d = new Error('before');
  Object.getOwnPropertyDescriptor(d, 'stack');
  d.message = 'after';
  out.headerAfterDescriptorRead = head(d.stack);
  const k = new Error('before');
  Object.keys(k);
  k.message = 'after';
  out.headerAfterKeys = head(k.stack);
  Error.prepareStackTrace = (() => 'bound').bind(null);
  out.bound = head(new Error('b').stack);
  Error.prepareStackTrace = 1;
  out.nonFunctionLate = head(new Late().stack);
  dataSlot(P);
  Reflect.deleteProperty(Error, 'prepareStackTrace');
  out.deletedSlotAbsent = Object.getOwnPropertyDescriptor(Error, 'prepareStackTrace') === undefined;
  out.deletedLate = head(new Late().stack);
  dataSlot(P);
  Error.prepareStackTrace = (_, s) => s;
  const sites = new Error('s').stack;
  out.callSites = Array.isArray(sites) && typeof sites[0].getLineNumber;
  Error.prepareStackTrace = P;
  try {
    const fn = new Function(
      'x',
      "'use strict'; return function ErrorPrepareStackTrace(error, trace) {\n  return x(error, trace);\n}",
    )(P);
    out.functionCtor = [String(fn).length, Reflect.ownKeys(fn).map(String)];
  } catch (err) {
    out.functionCtor = `THROW ${err.message}`;
  }
  return out;
})();
