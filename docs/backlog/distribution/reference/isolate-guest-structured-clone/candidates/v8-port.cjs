// (strict inside the IIFE: the prelude is concatenated before sloppy WPT files)
// Candidate A (probe prototype): Node v24.16.0's structuredClone as JS — `js_transferable.js`'s
// wrapper and webidl options, `Message::Serialize`/`Deserialize` (node_messaging.cc) and V8 13.6's
// `ValueSerializer::WriteObject` order (value-serializer.cc) over a record tree instead of bytes,
// then materialized as V8's deserializer would. Probe-only bindings at the end stand in for what
// the product binds (transfer-mode store filled by Node's own classes, the proxy target record).
(() => {
  'use strict';
  // ---- intrinsics captured at load -------------------------------------------------------
  const apply = Reflect.apply;
  const construct = Reflect.construct;
  const ownKeys = Reflect.ownKeys;
  const gopd = Object.getOwnPropertyDescriptor;
  const defineProperty = Object.defineProperty;
  const getProto = Object.getPrototypeOf;
  const ObjectCtor = Object;
  const objToString = Object.prototype.toString;
  const errToString = Error.prototype.toString;
  const fnToString = Function.prototype.toString;
  const isArray = Array.isArray;
  const isError = Error.isError;
  const MapCtor = Map;
  const mapGet = Map.prototype.get;
  const mapSet = Map.prototype.set;
  const mapHas = Map.prototype.has;
  const mapForEach = Map.prototype.forEach;
  const SetCtor = Set;
  const setAdd = Set.prototype.add;
  const setHas = Set.prototype.has;
  const setForEach = Set.prototype.forEach;
  const WeakMapCtor = WeakMap;
  const wmGet = WeakMap.prototype.get;
  const wmSet = WeakMap.prototype.set;
  const wmHas = WeakMap.prototype.has;
  const wsHas = WeakSet.prototype.has;
  const wrDeref = WeakRef.prototype.deref;
  const frUnregister = FinalizationRegistry.prototype.unregister;
  const ArrayBufferCtor = ArrayBuffer;
  const getter = (o, k) => gopd(o, k).get;
  const abByteLength = getter(ArrayBuffer.prototype, 'byteLength');
  const abMaxByteLength = getter(ArrayBuffer.prototype, 'maxByteLength');
  const abResizable = getter(ArrayBuffer.prototype, 'resizable');
  const abDetached = getter(ArrayBuffer.prototype, 'detached');
  const abTransfer = ArrayBuffer.prototype.transfer;
  const sabByteLength = getter(SharedArrayBuffer.prototype, 'byteLength');
  const TA = getProto(Uint8Array.prototype);
  const taTag = getter(TA, Symbol.toStringTag);
  const taBuffer = getter(TA, 'buffer');
  const taByteOffset = getter(TA, 'byteOffset');
  const taByteLength = getter(TA, 'byteLength');
  const taLength = getter(TA, 'length');
  const taSet = TA.set;
  const Uint8ArrayCtor = Uint8Array;
  const DataViewCtor = DataView;
  const dvBuffer = getter(DataView.prototype, 'buffer');
  const dvByteOffset = getter(DataView.prototype, 'byteOffset');
  const dvByteLength = getter(DataView.prototype, 'byteLength');
  const dateValue = Date.prototype.getTime;
  const DateCtor = Date;
  const RegExpCtor = RegExp;
  const reSource = getter(RegExp.prototype, 'source');
  const reFlags = getter(RegExp.prototype, 'flags');
  const reGlobal = getter(RegExp.prototype, 'global');
  const numberValue = Number.prototype.valueOf;
  const stringValue = String.prototype.valueOf;
  const booleanValue = Boolean.prototype.valueOf;
  const bigintValue = BigInt.prototype.valueOf;
  const symbolValue = Symbol.prototype.valueOf;
  const symbolDescription = getter(Symbol.prototype, 'description');
  const wasmModuleExports = WebAssembly.Module.exports;
  const wasmMemoryBuffer = getter(WebAssembly.Memory.prototype, 'buffer');
  const wasmTableLength = getter(WebAssembly.Table.prototype, 'length');
  const wasmGlobalValue = getter(WebAssembly.Global.prototype, 'value');
  const wasmInstanceExports = getter(WebAssembly.Instance.prototype, 'exports');
  const ERRORS = {
    EvalError,
    RangeError,
    ReferenceError,
    SyntaxError,
    TypeError,
    URIError,
  };
  const ErrorCtor = Error;
  const TypeErrorCtor = TypeError;
  const TYPED = [
    Int8Array,
    Uint8Array,
    Uint8ClampedArray,
    Int16Array,
    Uint16Array,
    Int32Array,
    Uint32Array,
    Float16Array,
    Float32Array,
    Float64Array,
    BigInt64Array,
    BigUint64Array,
  ];
  const typedByName = new MapCtor();
  for (const C of TYPED) apply(mapSet, typedByName, [C.name, C]);
  const intrinsicProtos = (() => {
    const list = [];
    const add = (name, proto) => proto && list.push([name, proto]);
    add('Promise', Promise.prototype);
    add('Generator', getProto(function* () {}).prototype);
    add('AsyncGenerator', getProto(async function* () {}).prototype);
    add('Array Iterator', getProto([][Symbol.iterator]()));
    add('Map Iterator', getProto(new Map().entries()));
    add('Set Iterator', getProto(new Set().values()));
    add('String Iterator', getProto(''[Symbol.iterator]()));
    add('RegExp String Iterator', getProto(/a/[Symbol.matchAll]('')));
    if (typeof Iterator === 'function' && Iterator.prototype.map) {
      add('Iterator Helper', getProto([].values().map((x) => x)));
    }
    for (const k of [
      'Collator',
      'DateTimeFormat',
      'DisplayNames',
      'ListFormat',
      'Locale',
      'NumberFormat',
      'PluralRules',
      'RelativeTimeFormat',
      'Segmenter',
      'DurationFormat',
    ]) {
      if (typeof Intl[k] === 'function') add(`Intl.${k}`, Intl[k].prototype);
    }
    return list;
  })();
  const tries = (fn, self, args) => {
    try {
      apply(fn, self, args);
      return true;
    } catch {
      return false;
    }
  };

  // ---- probe bindings (the product binds these to the guest's own records) ----------------
  const proxyTargets = new WeakMapCtor();
  {
    const identity = globalThis[Symbol.for('rifty.proxy-identity')];
    const P = globalThis.Proxy;
    const record = (proxy, target) => apply(wmSet, proxyTargets, [proxy, target]);
    globalThis.Proxy = new P(P, {
      construct(t, args, nt) {
        const p = construct(t, args, nt);
        record(p, args[0]);
        return p;
      },
    });
    const revocable = P.revocable;
    defineProperty(P, 'revocable', {
      value: new P(revocable, {
        apply(t, self, args) {
          const pair = apply(t, self, args);
          record(pair.proxy, args[0]);
          const revoke = pair.revoke;
          pair.revoke = function () {
            record(pair.proxy, null);
            return apply(revoke, this, []);
          };
          return pair;
        },
      }),
      writable: true,
      configurable: true,
    });
    void identity;
  }
  const isProxy = (v) => apply(wmHas, proxyTargets, [v]);
  const transferMode = new WeakMapCtor(); // Node's transfer_mode_private_symbol
  const untransferable = new WeakMapCtor(); // Node's untransferable_object_private_symbol
  const kDisallowCloneAndTransfer = 0;
  const kTransferable = 1;
  const kCloneable = 2;
  const blobSymbols = (() => {
    const out = {};
    for (const s of Object.getOwnPropertySymbols(Blob.prototype)) out[s.description] = s;
    return out;
  })();
  const kClone = blobSymbols.messaging_clone_symbol;
  const kDeserialize = blobSymbols.messaging_deserialize_symbol;
  const kHandleOf = (b) => Object.getOwnPropertySymbols(b).find((s) => s.description === 'kHandle');
  const blobHandles = new WeakMapCtor();
  const modeOf = (o) => {
    if (apply(wmHas, transferMode, [o])) return apply(wmGet, transferMode, [o]);
    // probe stand-ins for marks Node's own classes set (the guest binds `markTransferMode` as a no-op today)
    if (inChain(o, Blob.prototype)) {
      const k = kHandleOf(o);
      if (k !== undefined) {
        apply(wmSet, blobHandles, [o[k], true]);
        return kCloneable;
      }
    }
    if (apply(wmHas, blobHandles, [o])) return 'shared';
    if (typeof URL === 'function' && inChain(o, URL.prototype)) return kDisallowCloneAndTransfer;
    if (typeof URLSearchParams === 'function' && inChain(o, URLSearchParams.prototype))
      return kDisallowCloneAndTransfer;
    if (typeof DOMException === 'function' && inChain(o, DOMException.prototype)) return kCloneable;
    return undefined;
  };
  const DOMExceptionCtor = DOMException;
  const cloneOf = (o) => {
    if (inChain(o, DOMExceptionCtor.prototype)) {
      return {
        data: { message: o.message, name: o.name, stack: o.stack },
        deserializeInfo: 'internal/worker/clone_dom_exception:DOMException',
      };
    }
    const m = o[kClone];
    if (typeof m !== 'function') return undefined;
    const r = apply(m, o, []);
    return r;
  };
  const CREATE = {
    'internal/blob:Blob': () => new Blob(),
    'internal/file:TransferableFile': () => construct(() => {}, [], File),
    'internal/worker/clone_dom_exception:DOMException': (data) => {
      const get = (k) => {
        for (let i = 0; i < data.props.length; i += 2)
          if (data.props[i] === k) return data.props[i + 1];
        return undefined;
      };
      const e = new DOMExceptionCtor(get('message'), get('name'));
      e.stack = get('stack');
      return e;
    },
  };
  const deserializeInto = (info, target, data) => {
    if (info === 'internal/worker/clone_dom_exception:DOMException') return target;
    const m = target[kDeserialize];
    if (typeof m === 'function') apply(m, target, [data]);
    return target;
  };
  const envObject = process.env;

  // ---- errors ----------------------------------------------------------------------------
  const dataCloneError = (message) => new DOMExceptionCtor(message, 'DataCloneError');
  const nodeError = (Base, code, message) => {
    const e = new Base(message);
    defineProperty(e, 'code', {
      value: code,
      writable: true,
      enumerable: true,
      configurable: true,
    });
    return e;
  };
  // V8's GetDataProperty: a data property along the chain; an accessor or a Proxy gives undefined.
  // `instanceof` without traps: stops at a Proxy in the chain (V8 reads maps, never traps).
  function inChain(o, proto) {
    for (let at = getProto(o); at !== null; at = getProto(at)) {
      if (isProxy(at)) return false;
      if (at === proto) return true;
    }
    return false;
  }
  function proxyInChain(o) {
    for (let at = getProto(o); at !== null; at = getProto(at)) if (isProxy(at)) return true;
    return false;
  }
  function dataProperty(o, key) {
    for (let at = o; at !== null; at = getProto(at)) {
      if (isProxy(at)) return undefined;
      const d = gopd(at, key);
      if (d !== undefined) return 'value' in d ? d.value : undefined;
    }
    return undefined;
  }
  function functionText(f) {
    let s;
    try {
      s = apply(fnToString, f, []);
    } catch {
      s = 'function () { [native code] }';
    }
    return s.length > 128 ? `${s.slice(0, 111)}...<omitted>...${s.slice(-2)}` : s;
  }
  function className(o) {
    if (typeof o === 'function') return 'Function';
    if (isArray(o)) return 'Array';
    if (tries(abByteLength, o, [])) return 'ArrayBuffer';
    if (tries(sabByteLength, o, [])) return 'SharedArrayBuffer';
    if (tries(dateValue, o, [])) return 'Date';
    if (isError(o)) return 'Error';
    if (tries(mapHas, o, [])) return 'Map';
    if (tries(setHas, o, [])) return 'Set';
    if (tries(reGlobal, o, []) && o !== RegExp.prototype) return 'RegExp';
    const ta = apply(taTag, o, []);
    if (ta !== undefined) {
      const b = apply(taBuffer, o, []);
      return tries(abResizable, b, []) && apply(abResizable, b, []) ? 'Object' : ta;
    }
    if (tries(numberValue, o, [])) return 'Number';
    if (tries(stringValue, o, [])) return 'String';
    if (tries(booleanValue, o, [])) return 'Boolean';
    if (tries(bigintValue, o, [])) return 'BigInt';
    if (tries(symbolValue, o, [])) return 'Symbol';
    if (tries(wmHas, o, [{}])) return 'WeakMap';
    if (tries(wsHas, o, [{}])) return 'WeakSet';
    if (o === globalThis) return 'global';
    const p = protoKind(o);
    if (p === 'Generator') return 'Generator';
    if (p === 'Array Iterator' || p === 'Map Iterator' || p === 'Set Iterator')
      return p.replace(' ', '');
    if (!proxyInChain(o) && apply(objToString, o, []) === '[object Arguments]') return 'Arguments';
    return 'Object';
  }
  // V8's NoSideEffectsToString, for DataCloneError messages.
  function describe(v) {
    if (v === null) return 'null';
    switch (typeof v) {
      case 'symbol': {
        const d = apply(symbolDescription, v, []);
        if (d === undefined) return 'Symbol()';
        return `Symbol(${d.length > 128 ? `${d.slice(0, 56)}...<omitted>...${d.slice(-56)}` : d})`;
      }
      case 'function':
        if (isProxy(v)) return describe(apply(wmGet, proxyTargets, [v]));
        return functionText(v);
      case 'object':
        break;
      default:
        return `${v}`;
    }
    if (isProxy(v)) return describe(apply(wmGet, proxyTargets, [v]));
    const toString = dataProperty(v, 'toString');
    if (isError(v) || toString === errToString) {
      const name = dataProperty(v, 'name');
      const msg = dataProperty(v, 'message');
      const n = typeof name === 'string' ? name : '';
      const m = typeof msg === 'string' ? msg : '';
      if (n === '') return m;
      if (m === '') return n;
      return `${n}: ${m}`;
    }
    if (toString === objToString) {
      const ctor = dataProperty(v, 'constructor');
      if (typeof ctor === 'function' && !isProxy(ctor)) {
        const nd = gopd(ctor, 'name');
        const name = nd && typeof nd.value === 'string' ? nd.value : '';
        if (name !== '') return `#<${name}>`;
      }
    }
    const tag = dataProperty(v, Symbol.toStringTag);
    return `[object ${typeof tag === 'string' ? tag : className(v)}]`;
  }
  const cannotClone = (v) => dataCloneError(`${describe(v)} could not be cloned.`);

  // ---- kinds (V8 instance types, by brand checks) -----------------------------------------
  function protoKind(o) {
    for (let at = getProto(o); at !== null; at = getProto(at)) {
      if (isProxy(at)) return undefined;
      for (const [name, proto] of intrinsicProtos) if (at === proto) return name;
    }
    return undefined;
  }
  function kindOf(o) {
    if (isArray(o)) return 'Array';
    if (tries(abByteLength, o, [])) return 'ArrayBuffer';
    if (tries(sabByteLength, o, [])) return 'SharedArrayBuffer';
    if (apply(taTag, o, []) !== undefined) return 'TypedArray';
    if (tries(dvBuffer, o, [])) return 'DataView';
    if (tries(dateValue, o, [])) return 'Date';
    if (o !== RegExp.prototype && tries(reGlobal, o, [])) return 'RegExp';
    if (tries(mapHas, o, [])) return 'Map';
    if (tries(setHas, o, [])) return 'Set';
    if (
      tries(numberValue, o, []) ||
      tries(stringValue, o, []) ||
      tries(booleanValue, o, []) ||
      tries(bigintValue, o, []) ||
      tries(symbolValue, o, [])
    )
      return 'Wrapper';
    if (isError(o)) return 'Error';
    if (
      tries(wmHas, o, [{}]) ||
      tries(wsHas, o, [{}]) ||
      tries(wrDeref, o, []) ||
      tries(frUnregister, o, [{}])
    )
      return 'Exotic';
    if (tries(wasmModuleExports, undefined, [o])) return 'WasmModule';
    if (tries(wasmMemoryBuffer, o, [])) return 'WasmMemory';
    if (
      tries(wasmTableLength, o, []) ||
      tries(wasmGlobalValue, o, []) ||
      tries(wasmInstanceExports, o, [])
    )
      return 'Exotic';
    if (o === globalThis) return 'Exotic';
    const pk = protoKind(o);
    if (pk !== undefined && !intrinsicProtos.some(([, p]) => p === o)) return 'Exotic';
    if (
      !proxyInChain(o) &&
      apply(objToString, o, []) === '[object Arguments]' &&
      dataProperty(o, Symbol.toStringTag) === undefined
    ) {
      return 'Exotic';
    }
    return 'Object';
  }

  // ---- serializer: a record tree in V8's write order --------------------------------------
  class Rec {
    constructor(type) {
      this.type = type;
    }
  }
  function serialize(value, transferMap) {
    const ids = new MapCtor();
    const hostObjects = []; // [object, mode]
    function writeReceiverId(o, rec) {
      apply(mapSet, ids, [o, rec]);
    }
    function write(v) {
      switch (typeof v) {
        case 'undefined':
        case 'boolean':
        case 'number':
        case 'string':
        case 'bigint':
          return v;
        case 'symbol':
          throw cannotClone(v);
        default:
          break;
      }
      if (v === null) return v;
      const seen = apply(mapGet, ids, [v]);
      if (seen !== undefined) return seen;
      if (typeof v === 'function' || isProxy(v)) {
        writeReceiverId(v, new Rec('none'));
        throw cannotClone(v);
      }
      const kind = kindOf(v);
      if (kind === 'TypedArray' || kind === 'DataView') {
        const buffer = kind === 'TypedArray' ? apply(taBuffer, v, []) : apply(dvBuffer, v, []);
        write(buffer);
        return writeView(v, kind);
      }
      const rec = new Rec(kind);
      writeReceiverId(v, rec);
      switch (kind) {
        case 'Array':
          return writeArray(v, rec);
        case 'Object': {
          if (v === envObject) return writeHostEnv(rec);
          const mode = modeOf(v);
          if (mode !== undefined) return writeHost(v, rec, mode);
          return writeObject(v, rec);
        }
        case 'Date':
          rec.time = apply(dateValue, v, []);
          return rec;
        case 'Wrapper':
          return writeWrapper(v, rec);
        case 'RegExp':
          rec.source = apply(reSource, v, []);
          rec.flags = apply(reFlags, v, []);
          return rec;
        case 'Map': {
          const entries = [];
          apply(mapForEach, v, [
            (val, key) => {
              entries.push(key, val);
            },
          ]);
          rec.entries = entries;
          for (let i = 0; i < entries.length; i++) entries[i] = write(entries[i]);
          return rec;
        }
        case 'Set': {
          const values = [];
          apply(setForEach, v, [
            (val) => {
              values.push(val);
            },
          ]);
          rec.values = values;
          for (let i = 0; i < values.length; i++) values[i] = write(values[i]);
          return rec;
        }
        case 'ArrayBuffer':
          return writeArrayBuffer(v, rec);
        case 'SharedArrayBuffer':
          rec.sab = v;
          return rec;
        case 'Error': {
          const mode = modeOf(v);
          if (mode !== undefined) return writeHost(v, rec, mode);
          return writeError(v, rec);
        }
        case 'WasmModule':
          throw new Error('NotImplemented: structuredClone(WebAssembly.Module) (probe)');
        case 'WasmMemory': {
          const b = apply(wasmMemoryBuffer, v, []);
          if (!tries(sabByteLength, b, [])) throw cannotClone(v);
          throw new Error('NotImplemented: structuredClone(shared WebAssembly.Memory) (probe)');
        }
        default:
          throw cannotClone(v);
      }
    }
    function writeProperties(o, keys, rec) {
      const props = [];
      for (let i = 0; i < keys.length; i++) {
        const key = keys[i];
        const d = gopd(o, key);
        if (d === undefined) continue;
        const value =
          'value' in d ? d.value : d.get === undefined ? undefined : apply(d.get, o, []);
        props.push(key, write(value));
      }
      rec.props = props;
    }
    function enumerableKeys(o) {
      const out = [];
      const keys = ownKeys(o);
      for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        if (typeof k !== 'string') continue;
        const d = gopd(o, k);
        if (d?.enumerable) out.push(k);
      }
      return out;
    }
    function writeObject(o, rec) {
      writeProperties(o, enumerableKeys(o), rec);
      return rec;
    }
    const isIndex = (k) => {
      const n = +k;
      return `${n}` === k && n >= 0 && n < 4294967295 && Math.floor(n) === n;
    };
    function writeArray(a, rec) {
      const length = a.length;
      rec.length = length;
      const keys = enumerableKeys(a);
      // V8 writes densely when the elements are fast and packed; JS sees packed as "every index own,
      // a plain writable enumerable data property".
      let indexCount = 0;
      for (const k of ownKeys(a)) if (typeof k === 'string' && isIndex(k)) indexCount++;
      let dense = indexCount === length;
      if (dense) {
        for (let i = 0; i < length; i++) {
          const d = gopd(a, i);
          if (
            d === undefined ||
            !('value' in d) ||
            !d.writable ||
            !d.enumerable ||
            !d.configurable
          ) {
            dense = false;
            break;
          }
        }
      }
      if (!dense) {
        rec.dense = false;
        writeProperties(a, keys, rec);
        return rec;
      }
      rec.dense = true;
      const elements = [];
      for (let i = 0; i < length; i++) {
        const d = gopd(a, i);
        if (d === undefined) {
          elements.push(HOLE);
          continue;
        }
        elements.push(
          write('value' in d ? d.value : d.get === undefined ? undefined : apply(d.get, a, [])),
        );
      }
      rec.elements = elements;
      const rest = [];
      for (const k of enumerableKeys(a)) if (!isIndex(k)) rest.push(k);
      writeProperties(a, rest, rec);
      return rec;
    }
    function writeWrapper(v, rec) {
      if (tries(symbolValue, v, [])) throw cannotClone(v);
      for (const f of [numberValue, stringValue, booleanValue, bigintValue]) {
        try {
          rec.value = apply(f, v, []);
          return rec;
        } catch {}
      }
      throw cannotClone(v);
    }
    function writeArrayBuffer(b, rec) {
      if (apply(mapHas, transferMap, [b])) {
        rec.transfer = apply(mapGet, transferMap, [b]);
        return rec;
      }
      if (apply(abDetached, b, []))
        throw dataCloneError('An ArrayBuffer is detached and could not be cloned.');
      const len = apply(abByteLength, b, []);
      const resizable = apply(abResizable, b, []);
      const copy = resizable
        ? new ArrayBufferCtor(len, { maxByteLength: apply(abMaxByteLength, b, []) })
        : new ArrayBufferCtor(len);
      apply(taSet, new Uint8ArrayCtor(copy), [new Uint8ArrayCtor(b, 0, len)]);
      rec.copy = copy;
      return rec;
    }
    function writeView(v, kind) {
      const rec = new Rec('View');
      writeReceiverId(v, rec);
      rec.buffer = apply(mapGet, ids, [
        kind === 'TypedArray' ? apply(taBuffer, v, []) : apply(dvBuffer, v, []),
      ]);
      let off;
      let len;
      try {
        if (kind === 'TypedArray') {
          rec.ctor = apply(mapGet, typedByName, [apply(taTag, v, [])]);
          off = apply(taByteOffset, v, []);
          len = apply(taByteLength, v, []);
          if (len === 0 && off === 0 && apply(taLength, v, []) === 0) {
            // an out-of-bounds view reads 0/0; tell it apart by its buffer's bounds
            const b = apply(taBuffer, v, []);
            void b;
          }
        } else {
          rec.ctor = DataViewCtor;
          off = apply(dvByteOffset, v, []);
          len = apply(dvByteLength, v, []);
        }
      } catch {
        throw cannotClone(v);
      }
      if (kind === 'TypedArray' && isOutOfBounds(v)) throw cannotClone(v);
      rec.off = off;
      rec.len = len;
      rec.tracking = isLengthTracking(v, kind);
      return rec;
    }
    function writeError(e, rec) {
      const messageDesc = gopd(e, 'message');
      const causeDesc = gopd(e, 'cause');
      const name = `${e.name}`;
      rec.proto = Object.hasOwn(ERRORS, name) ? name : 'Error';
      if (messageDesc !== undefined && 'value' in messageDesc) rec.message = `${messageDesc.value}`;
      const stack = e.stack;
      if (typeof stack === 'string') rec.stack = stack;
      if (causeDesc !== undefined && 'value' in causeDesc) {
        rec.hasCause = true;
        rec.cause = write(causeDesc.value);
      }
      return rec;
    }
    function writeHost(o, rec, mode) {
      if (mode === 'shared') {
        rec.type = 'Shared';
        rec.ref = o;
        return rec;
      }
      if (mode === kDisallowCloneAndTransfer || typeof mode !== 'number') {
        throw dataCloneError('Cannot clone object of unsupported type.');
      }
      if (mode & kTransferable) {
        throw dataCloneError(
          'Object that needs transfer was found in message but not listed in transferList',
        );
      }
      rec.type = 'Host';
      rec.index = hostObjects.length;
      hostObjects.push(o);
      return rec;
    }
    function writeHostEnv(rec) {
      const plain = {};
      for (const k of ownKeys(envObject)) {
        if (typeof k === 'string') plain[k] = envObject[k];
      }
      rec.type = 'Alias';
      rec.to = write(plain);
      return rec;
    }
    const root = write(value);
    return {
      root,
      hostObjects,
      finish() {
        // Node's delegate Finish: each cloneable host object's kClone, its data then serialized.
        const out = [];
        for (let i = 0; i < hostObjects.length; i++) {
          const r = cloneOf(hostObjects[i]);
          if (r === undefined || r === null || typeof r !== 'object') return undefined;
          const info = `${r.deserializeInfo}`;
          out.push({ info, data: write(r.data) });
        }
        return out;
      },
    };
  }
  const HOLE = new Rec('Hole');
  const abResize = ArrayBuffer.prototype.resize;
  const taAt = TA.at;
  function isOutOfBounds(v) {
    return !tries(taAt, v, [0]);
  }
  // A view built without a length over a resizable buffer follows it: resize the buffer by one
  // byte and back (no guest code runs between), and see whether the view's length moved.
  function isLengthTracking(v, kind) {
    const b = kind === 'TypedArray' ? apply(taBuffer, v, []) : apply(dvBuffer, v, []);
    if (!tries(abResizable, b, []) || !apply(abResizable, b, [])) return false;
    const len = apply(abByteLength, b, []);
    const max = apply(abMaxByteLength, b, []);
    const size = () =>
      kind === 'TypedArray' ? apply(taByteLength, v, []) : apply(dvByteLength, v, []);
    const before = size();
    if (len < max) {
      apply(abResize, b, [len + 1]);
      const after = size();
      apply(abResize, b, [len]);
      return after !== before;
    }
    if (len === 0) return false;
    const last = new Uint8ArrayCtor(b, len - 1, 1)[0];
    apply(abResize, b, [len - 1]);
    let after;
    try {
      after = size();
    } catch {
      after = -1;
    }
    apply(abResize, b, [len]);
    new Uint8ArrayCtor(b, len - 1, 1)[0] = last;
    return after !== before && after !== -1;
  }

  // ---- deserializer ----------------------------------------------------------------------
  function materialize(ser, transferred, clones) {
    const made = new MapCtor();
    const hosts = [];
    for (let i = 0; i < clones.length; i++) {
      const create = CREATE[clones[i].info];
      if (create === undefined) throw new ErrorCtor(`Unknown deserialize spec ${clones[i].info}`);
      hosts.push(create(clones[i].data));
    }
    function read(r) {
      if (!(r instanceof Rec)) return r;
      if (r === HOLE) return undefined;
      const done = apply(mapGet, made, [r]);
      if (done !== undefined) return done;
      let o;
      switch (r.type) {
        case 'Object':
          o = {};
          apply(mapSet, made, [r, o]);
          setProps(o, r.props);
          return o;
        case 'Array':
          o = [];
          apply(mapSet, made, [r, o]);
          o.length = r.length;
          if (r.dense) {
            for (let i = 0; i < r.elements.length; i++) {
              if (r.elements[i] !== HOLE)
                defineProperty(o, i, {
                  value: read(r.elements[i]),
                  writable: true,
                  enumerable: true,
                  configurable: true,
                });
            }
          }
          setProps(o, r.props);
          return o;
        case 'Date':
          o = new DateCtor(r.time);
          break;
        case 'RegExp':
          o = new RegExpCtor(r.source, r.flags);
          break;
        case 'Wrapper':
          o = ObjectCtor(r.value);
          break;
        case 'Map':
          o = new MapCtor();
          apply(mapSet, made, [r, o]);
          for (let i = 0; i < r.entries.length; i += 2)
            apply(mapSet, o, [read(r.entries[i]), read(r.entries[i + 1])]);
          return o;
        case 'Set':
          o = new SetCtor();
          apply(mapSet, made, [r, o]);
          for (let i = 0; i < r.values.length; i++) apply(setAdd, o, [read(r.values[i])]);
          return o;
        case 'ArrayBuffer':
          o = r.transfer !== undefined ? transferred[r.transfer] : r.copy;
          break;
        case 'SharedArrayBuffer':
          o = r.sab;
          break;
        case 'View': {
          const b = read(r.buffer);
          const C = r.ctor;
          if (r.tracking) o = new C(b, r.off);
          else if (C === DataViewCtor) o = new C(b, r.off, r.len);
          else o = new C(b, r.off, r.len / C.BYTES_PER_ELEMENT);
          break;
        }
        case 'Error': {
          const C = r.proto === 'Error' ? ErrorCtor : ERRORS[r.proto];
          o = r.message === undefined ? new C() : new C(r.message);
          apply(mapSet, made, [r, o]);
          o.stack = r.stack;
          if (r.hasCause)
            defineProperty(o, 'cause', {
              value: read(r.cause),
              writable: true,
              enumerable: false,
              configurable: true,
            });
          return o;
        }
        case 'Host':
          o = hosts[r.index];
          break;
        case 'Shared':
          o = r.ref;
          break;
        case 'Alias':
          o = read(r.to);
          break;
        default:
          throw new ErrorCtor(`probe: unknown record ${r.type}`);
      }
      apply(mapSet, made, [r, o]);
      return o;
    }
    function setProps(o, props) {
      for (let i = 0; i < props.length; i += 2) {
        defineProperty(o, props[i], {
          value: read(props[i + 1]),
          writable: true,
          enumerable: true,
          configurable: true,
        });
      }
    }
    const result = read(ser.root);
    for (let i = 0; i < clones.length; i++) {
      deserializeInto(clones[i].info, hosts[i], read(clones[i].data));
    }
    return result;
  }
  // ---- Node's StructuredClone ------------------------------------------------------------
  function nativeStructuredClone(value, transfer) {
    const transferMap = new MapCtor();
    const buffers = [];
    for (let i = 0; i < transfer.length; i++) {
      const entry = transfer[i];
      if ((typeof entry !== 'object' && typeof entry !== 'function') || entry === null) {
        throw dataCloneError('Found invalid value in transferList.');
      }
      if (apply(wmHas, untransferable, [entry]) || isMarkedAsUntransferableIo(entry)) {
        throw dataCloneError('Cannot transfer object of unsupported type.');
      }
      if (!isProxy(entry) && tries(abByteLength, entry, [])) {
        if (apply(abDetached, entry, []))
          throw dataCloneError('Cannot transfer object of unsupported type.');
        if (apply(mapHas, transferMap, [entry]))
          throw dataCloneError('Transfer list contains duplicate ArrayBuffer');
        apply(mapSet, transferMap, [entry, buffers.length]);
        buffers.push(entry);
        continue;
      }
      const mode = isProxy(entry) ? undefined : modeOf(entry);
      if (mode === undefined || mode !== kTransferable)
        throw dataCloneError('Found invalid value in transferList.');
      throw new ErrorCtor('NotImplemented: transfer of a host object (probe)');
    }
    const ser = serialize(value, transferMap);
    const transferred = [];
    for (let i = 0; i < buffers.length; i++) {
      const b = buffers[i];
      transferred.push(
        apply(abDetached, b, []) ? new ArrayBufferCtor(0) : apply(abTransfer, b, []),
      );
    }
    const clones = ser.finish();
    if (clones === undefined) return undefined;
    return materialize(ser, transferred, clones);
  }
  const ioMarks = Symbol.for('rifty.io.untransferable.v1');
  function isMarkedAsUntransferableIo(o) {
    const set = globalThis[ioMarks];
    return set !== undefined && apply(WeakSet.prototype.has, set, [o]);
  }

  // ---- webidl options (Node's StructuredSerializeOptions converter, as text) ----------------
  function convertOptions(options) {
    if (options === undefined || options === null) return [];
    if (typeof options !== 'object' && typeof options !== 'function') {
      throw nodeError(
        TypeErrorCtor,
        'ERR_INVALID_ARG_TYPE',
        "Failed to execute 'structuredClone': Options cannot be converted to a dictionary",
      );
    }
    const t = options.transfer;
    if (t === undefined) return [];
    const seqError = () =>
      nodeError(
        TypeErrorCtor,
        'ERR_INVALID_ARG_TYPE',
        "Failed to execute 'structuredClone': transfer in Options can not be converted to sequence.",
      );
    if ((typeof t !== 'object' && typeof t !== 'function') || t === null) throw seqError();
    const method = t[Symbol.iterator];
    if (typeof method !== 'function') throw seqError();
    const it = apply(method, t, []);
    if ((typeof it !== 'object' && typeof it !== 'function') || it === null) throw seqError();
    const next = it.next;
    const out = [];
    for (;;) {
      const r = apply(next, it, []);
      if ((typeof r !== 'object' && typeof r !== 'function') || r === null) throw seqError();
      if (r.done) break;
      const v = r.value;
      if ((typeof v !== 'object' && typeof v !== 'function') || v === null) {
        throw nodeError(TypeErrorCtor, 'ERR_INVALID_ARG_TYPE', 'Value is not an object');
      }
      out.push(v);
    }
    return out;
  }
  function structuredClone(value, options) {
    // biome-ignore lint/style/noArguments: Node's length 2 and its ERR_MISSING_ARGS on no argument
    if (arguments.length === 0) {
      throw nodeError(
        TypeErrorCtor,
        'ERR_MISSING_ARGS',
        'The "The value argument must be specified" argument must be specified',
      );
    }
    const transfer = convertOptions(options);
    return nativeStructuredClone(value, transfer);
  }
  function markAsUncloneable(obj) {
    if ((typeof obj !== 'object' && typeof obj !== 'function') || obj === null) return;
    const cur = apply(wmHas, transferMode, [obj]) ? apply(wmGet, transferMode, [obj]) : modeOf(obj);
    apply(wmSet, transferMode, [obj, cur & ~kCloneable]);
  }
  function markAsUntransferable(obj) {
    if ((typeof obj !== 'object' && typeof obj !== 'function') || obj === null) return;
    apply(wmSet, untransferable, [obj, true]);
    const set = globalThis[ioMarks];
    if (set !== undefined && tries(abByteLength, obj, [])) apply(WeakSet.prototype.add, set, [obj]);
  }
  function isMarkedAsUntransferable(obj) {
    if (obj == null) return false;
    return apply(wmHas, untransferable, [obj]) || isMarkedAsUntransferableIo(obj);
  }
  globalThis.__probeSC = structuredClone;
  globalThis.__probeWT = { markAsUncloneable, markAsUntransferable, isMarkedAsUntransferable };
})();
