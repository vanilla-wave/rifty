// Routes to Node's `Name [CODE]: message` header with no function in `Error.prepareStackTrace`
// at the first read (ADR-0581 Decision 3, PR #487 review rounds 1–4). Each route builds a
// NodeError-shaped error (`super()` or `super(msg)`, own `code`, `message` defined after) and
// is measured with the slot absent. Evaluated in a page, a worker, the isolate or Node.
(() => {
  const head = (s) => (typeof s === 'string' ? s.split('\n')[0] : typeof s);
  const define = Object.defineProperty;
  const drop = Reflect.deleteProperty;
  const slotBefore = Object.getOwnPropertyDescriptor(Error, 'prepareStackTrace');
  const fmt = (e, t) =>
    `${e.name} [${e.code}]: ${e.message}${t.length ? `\n    at ${t.join('\n    at ')}` : ''}`;
  const setMessage = (e) =>
    define(e, 'message', { value: 'm', writable: true, configurable: true, enumerable: false });
  const v8StackGet = Object.getOwnPropertyDescriptor(new TypeError('x'), 'stack')?.get;
  const routes = {
    // Message to super, nothing else (shipped, fork A).
    A_messageToSuper: (self) => {
      setMessage(self);
    },
    // Main's node-blob `nodeStack`: read the stack now, own data `stack` with the header.
    eagerOwnDataStack: (self) => {
      setMessage(self);
      const raw = self.stack;
      const at = typeof raw === 'string' ? raw.indexOf('\n    at ') : -1;
      define(self, 'stack', {
        value: `${self.name} [${self.code}]: ${self.message}${at < 0 ? '' : raw.slice(at)}`,
        writable: true,
        configurable: true,
        enumerable: false,
      });
    },
    // Round 1: borrow the realm slot for the default hook for one read.
    borrowSlot: (self) => {
      setMessage(self);
      const slot = Object.getOwnPropertyDescriptor(Error, 'prepareStackTrace');
      if (!define(Error, 'prepareStackTrace', { value: fmt, writable: true, configurable: true }))
        return;
      try {
        void self.stack;
      } finally {
        if (slot) define(Error, 'prepareStackTrace', slot);
        else drop(Error, 'prepareStackTrace');
      }
    },
    // Node <= 11 `addCodeToName`: temporary own name, re-capture, remove.
    addCodeToNameRecapture: (self, ctor) => {
      setMessage(self);
      define(self, 'name', {
        value: `${self.name} [${self.code}]`,
        writable: true,
        configurable: true,
      });
      Error.captureStackTrace(self, ctor);
      drop(self, 'name');
    },
    // The same after deleting the own `stack` first.
    deleteStackRecapture: (self, ctor) => {
      setMessage(self);
      drop(self, 'stack');
      define(self, 'name', {
        value: `${self.name} [${self.code}]`,
        writable: true,
        configurable: true,
      });
      Error.captureStackTrace(self, ctor);
      drop(self, 'name');
    },
    // The review's route: an own `stack` accessor that delegates to V8's getter.
    ownStackAccessor: (self) => {
      setMessage(self);
      const d = Object.getOwnPropertyDescriptor(self, 'stack');
      if (!d?.get) return; // Chromium 108: `stack` is an own data property.
      let cached;
      define(self, 'stack', {
        configurable: true,
        enumerable: false,
        get() {
          if (cached !== undefined) return cached;
          // The slot's value decides (a getter may yield no function): one read before V8's own.
          const hook = Error.prepareStackTrace;
          const raw = d.get.call(this);
          if (typeof hook === 'function') {
            cached = raw;
            return cached;
          }
          const at = typeof raw === 'string' ? raw.indexOf('\n    at ') : -1;
          cached = `${this.name} [${this.code}]: ${this.message}${at < 0 ? '' : raw.slice(at)}`;
          return cached;
        },
        set(v) {
          d.set.call(this, v);
        },
      });
    },
  };
  const make = (route, temporaryProtoName) => {
    class NodeError extends TypeError {
      code = 'ERR_X';
      constructor() {
        if (temporaryProtoName)
          define(new.target.prototype, 'name', {
            value: 'TypeError [ERR_X]',
            configurable: true,
            writable: true,
          });
        try {
          super(route === 'A_messageToSuper' ? 'm' : undefined);
        } finally {
          if (temporaryProtoName) drop(new.target.prototype, 'name');
        }
        routes[route]?.(this, new.target);
      }
    }
    return NodeError;
  };
  const measure = (C) => {
    drop(Error, 'prepareStackTrace');
    const fresh = new C();
    const late = new C();
    late.message = 'changed';
    const hooked = new C();
    Error.prepareStackTrace = () => 'HOOK';
    const hook = hooked.stack;
    drop(Error, 'prepareStackTrace');
    const twice = new C();
    // A guest's `delete` + `captureStackTrace`: whose accessor, which header (review round 4, N5).
    const recaptured = new C();
    drop(recaptured, 'stack');
    Error.captureStackTrace(recaptured);
    const rd = Object.getOwnPropertyDescriptor(recaptured, 'stack');
    // A getter in the slot yielding no function: how often one `.stack` read calls it.
    let slotReads = 0;
    const counted = new C();
    define(Error, 'prepareStackTrace', {
      get() {
        slotReads++;
        return undefined;
      },
      configurable: true,
    });
    const countedHeader = head(counted.stack);
    drop(Error, 'prepareStackTrace');
    const d = Object.getOwnPropertyDescriptor(fresh, 'stack');
    return {
      header: head(fresh.stack),
      lateMessage: head(late.stack),
      hookAfterConstruction: hook === 'HOOK',
      twoReadsEqual: (() => {
        const first = twice.stack;
        return first === twice.stack;
      })(),
      stackKind: d ? ('value' in d ? 'data' : 'accessor') : 'none',
      v8SharedGetter: d?.get !== undefined && d.get === v8StackGet,
      recaptureHeader: head(recaptured.stack),
      recaptureV8Getter: rd?.get !== undefined && rd.get === v8StackGet,
      accessorSlot: [countedHeader, slotReads],
    };
  };
  const out = {};
  for (const route of Object.keys(routes)) out[route] = measure(make(route, false));
  out.temporaryPrototypeName = measure(make('A_messageToSuper', true));
  if (slotBefore) define(Error, 'prepareStackTrace', slotBefore);
  else drop(Error, 'prepareStackTrace');
  return out;
})();
