'use strict';
// Describes a clone (or the error a clone threw) as plain JSON, the same way in Node and in the
// guest: kinds by brand checks captured at load, prototypes by identity against a table of
// intrinsics, own keys with descriptors, identity inside the result (`ref`), identity with the
// input (`same`), buffer bytes, Blob text. Textually included by matrix.cjs into each program.
const R = (() => {
  const apply = Reflect.apply;
  const ownKeys = Reflect.ownKeys;
  const gopd = Object.getOwnPropertyDescriptor;
  const getProto = Object.getPrototypeOf;
  const isExtensible = Object.isExtensible;
  const isArray = Array.isArray;
  const objToString = Object.prototype.toString;
  const getter = (o, k) => gopd(o, k).get;
  const TA = getProto(Uint8Array.prototype);
  const taTag = getter(TA, Symbol.toStringTag);
  const taBuffer = getter(TA, 'buffer');
  const taOffset = getter(TA, 'byteOffset');
  const taLength = getter(TA, 'length');
  const abLen = getter(ArrayBuffer.prototype, 'byteLength');
  const abMax = getter(ArrayBuffer.prototype, 'maxByteLength');
  const abResizable = getter(ArrayBuffer.prototype, 'resizable');
  const abDetached = getter(ArrayBuffer.prototype, 'detached');
  const abResize = ArrayBuffer.prototype.resize;
  const taAt = TA.at;
  const sabLen = getter(SharedArrayBuffer.prototype, 'byteLength');
  const sabGrowable = getter(SharedArrayBuffer.prototype, 'growable');
  const dvBuffer = getter(DataView.prototype, 'buffer');
  const dvOffset = getter(DataView.prototype, 'byteOffset');
  const dvLength = getter(DataView.prototype, 'byteLength');
  const reGlobal = getter(RegExp.prototype, 'global');
  const reSource = getter(RegExp.prototype, 'source');
  const reFlags = getter(RegExp.prototype, 'flags');
  const dateTime = Date.prototype.getTime;
  const mapHas = Map.prototype.has;
  const mapForEach = Map.prototype.forEach;
  const setHas = Set.prototype.has;
  const setForEach = Set.prototype.forEach;
  const isError = Error.isError;
  const boxes = [
    ['Number', Number.prototype.valueOf],
    ['String', String.prototype.valueOf],
    ['Boolean', Boolean.prototype.valueOf],
    ['BigInt', BigInt.prototype.valueOf],
    ['Symbol', Symbol.prototype.valueOf],
  ];
  const tries = (fn, self) => {
    try {
      apply(fn, self, []);
      return true;
    } catch {
      return false;
    }
  };
  const protoNames = new Map();
  const ctorNames = new Map();
  const named = (name, proto) => proto && protoNames.set(proto, name);
  named('Object', Object.prototype);
  named('Array', Array.prototype);
  named('Function', Function.prototype);
  ctorNames.set(Object, 'Object');
  ctorNames.set(Array, 'Array');
  ctorNames.set(Function, 'Function');
  for (const n of [
    'Error',
    'EvalError',
    'RangeError',
    'ReferenceError',
    'SyntaxError',
    'TypeError',
    'URIError',
    'AggregateError',
    'Map',
    'Set',
    'WeakMap',
    'WeakSet',
    'Date',
    'RegExp',
    'ArrayBuffer',
    'SharedArrayBuffer',
    'DataView',
    'Number',
    'String',
    'Boolean',
    'BigInt',
    'Symbol',
    'Promise',
    'Int8Array',
    'Uint8Array',
    'Uint8ClampedArray',
    'Int16Array',
    'Uint16Array',
    'Int32Array',
    'Uint32Array',
    'Float16Array',
    'Float32Array',
    'Float64Array',
    'BigInt64Array',
    'BigUint64Array',
    'Blob',
    'File',
    'DOMException',
    'URL',
    'AbortSignal',
    'EventTarget',
    'Event',
  ]) {
    if (typeof globalThis[n] === 'function') {
      named(n, globalThis[n].prototype);
      ctorNames.set(globalThis[n], n);
    }
  }
  named('Buffer', Buffer.prototype);
  named('TypedArray', TA);
  const protoName = (o) => {
    const p = getProto(o);
    if (p === null) return 'null';
    return protoNames.get(p) ?? 'other';
  };
  function kindOf(v) {
    if (typeof v === 'function') return 'function';
    if (isArray(v)) return 'Array';
    const ta = apply(taTag, v, []);
    if (ta !== undefined) return ta;
    if (tries(abLen, v)) return 'ArrayBuffer';
    if (tries(sabLen, v)) return 'SharedArrayBuffer';
    if (tries(dvBuffer, v)) return 'DataView';
    if (tries(dateTime, v)) return 'Date';
    if (tries(reGlobal, v) && v !== RegExp.prototype) return 'RegExp';
    if (tries(mapHas, v)) return 'Map';
    if (tries(setHas, v)) return 'Set';
    for (const [n, f] of boxes) if (tries(f, v)) return `${n}Object`;
    if (typeof Blob === 'function' && v instanceof Blob) return v instanceof File ? 'File' : 'Blob';
    if (typeof DOMException === 'function' && v instanceof DOMException) return 'DOMException';
    if (isError(v)) return 'Error';
    return 'Object';
  }
  const hex = (u8) => {
    let s = '';
    const n = Math.min(u8.length, 64);
    for (let i = 0; i < n; i++) s += (u8[i] < 16 ? '0' : '') + u8[i].toString(16);
    return u8.length > 64 ? `${s}…(${u8.length})` : s;
  };
  function prim(v) {
    switch (typeof v) {
      case 'undefined':
        return { u: 1 };
      case 'number':
        return { n: Object.is(v, -0) ? '-0' : String(v) };
      case 'bigint':
        return { b: String(v) };
      case 'string':
        return { s: v.length > 200 ? `${v.slice(0, 100)}…(${v.length})` : v };
      case 'boolean':
        return { t: v };
      case 'symbol':
        return { sym: String(v.description) };
      default:
        return v === null ? { null: 1 } : undefined;
    }
  }
  const isTracked = (v, isDv, b, off, byteLen) => {
    if (!tries(abResizable, b) || !apply(abResizable, b, [])) return undefined;
    const len = apply(abLen, b, []);
    const max = apply(abMax, b, []);
    if (byteLen > 0) {
      const target = off + byteLen - 1;
      const saved = new Uint8Array(b.slice(target, len));
      apply(abResize, b, [target]);
      const inBounds = isDv ? tries(dvLength, v) : tries(taAt, v, [0]);
      apply(abResize, b, [len]);
      new Uint8Array(b, target, saved.length).set(saved);
      return inBounds;
    }
    const bpe = isDv ? 1 : v.constructor.BYTES_PER_ELEMENT;
    if (len >= off + bpe || max < off + bpe) return false;
    apply(abResize, b, [off + bpe]);
    const grown = (isDv ? apply(dvLength, v, []) : apply(taLength, v, [])) > 0;
    apply(abResize, b, [len]);
    return grown;
  };
  const keyName = (k) => (typeof k === 'symbol' ? `@@${String(k.description)}` : k);
  async function describe(root, inputObjects) {
    const seen = new Map();
    const pending = [];
    function d(v) {
      const p = prim(v);
      if (p !== undefined) return p;
      if (seen.has(v)) return { ref: seen.get(v) };
      const id = seen.size;
      seen.set(v, id);
      const kind = kindOf(v);
      const o = { id, kind, proto: protoName(v) };
      if (inputObjects.has(v)) o.same = true;
      if (!isExtensible(v)) o.nonExtensible = true;
      let skipIndices = false;
      switch (kind) {
        case 'ArrayBuffer':
          o.len = apply(abLen, v, []);
          if (apply(abResizable, v, [])) o.max = apply(abMax, v, []);
          if (apply(abDetached, v, [])) o.detached = true;
          else if (o.len <= 1024) o.bytes = hex(new Uint8Array(v));
          break;
        case 'SharedArrayBuffer':
          o.len = apply(sabLen, v, []);
          if (apply(sabGrowable, v, [])) o.growable = true;
          if (o.len <= 1024) o.bytes = hex(new Uint8Array(v));
          o.sharedWithInput = inputObjects.sharesMemory(v);
          break;
        case 'DataView': {
          const buf = apply(dvBuffer, v, []);
          o.buffer = d(buf);
          try {
            o.off = apply(dvOffset, v, []);
            o.len = apply(dvLength, v, []);
            const tr = isTracked(v, true, buf, o.off, o.len);
            if (tr !== undefined) o.tracking = tr;
          } catch (e) {
            o.oob = String(e ? e.name : e);
          }
          break;
        }
        case 'Date':
          o.time = String(apply(dateTime, v, []));
          break;
        case 'RegExp':
          o.source = apply(reSource, v, []);
          o.flags = apply(reFlags, v, []);
          break;
        case 'Map': {
          const entries = [];
          apply(mapForEach, v, [(val, key) => entries.push([key, val])]);
          o.entries = entries.map(([k, val]) => [d(k), d(val)]);
          break;
        }
        case 'Set': {
          const values = [];
          apply(setForEach, v, [(val) => values.push(val)]);
          o.values = values.map(d);
          break;
        }
        case 'Blob':
        case 'File':
          o.size = v.size;
          o.type = v.type;
          if (kind === 'File') {
            o.name = v.name;
            o.lastModified = v.lastModified;
          }
          pending.push(
            v.text().then(
              (t) => {
                o.text = t;
              },
              (e) => {
                o.textError = String(e ? e.message : e);
              },
            ),
          );
          break;
        case 'DOMException':
          o.dname = v.name;
          o.dmessage = v.message;
          o.dcode = v.code;
          break;
        default:
          if (kind.endsWith('Object') && kind !== 'Object') {
            const f = boxes.find(([n]) => `${n}Object` === kind)[1];
            o.value = prim(apply(f, v, []));
          } else if (kind.endsWith('Array') && kind !== 'Array') {
            skipIndices = true;
            const buf = apply(taBuffer, v, []);
            o.buffer = d(buf);
            o.off = apply(taOffset, v, []);
            o.len = apply(taLength, v, []);
            if (tries(taAt, v, [0])) {
              const tr = isTracked(v, false, buf, o.off, o.len * v.constructor.BYTES_PER_ELEMENT);
              if (tr !== undefined) o.tracking = tr;
            }
            const items = [];
            for (let i = 0; i < Math.min(o.len, 16); i++) items.push(String(v[i]));
            o.items = items.join(',');
          }
      }
      if (isError(v) || kind === 'DOMException') {
        const st = v.stack;
        if (typeof st === 'string') {
          const nl = st.indexOf('\n');
          o.stackHead = nl < 0 ? st : st.slice(0, nl);
          o.stackFrames = nl >= 0;
        } else o.stack = prim(st) ?? 'object';
      }
      const own = [];
      for (const k of ownKeys(v)) {
        if (skipIndices && typeof k === 'string' && String(+k) === k) continue;
        const desc = gopd(v, k);
        const flags = `${desc.writable ? 'w' : ''}${desc.enumerable ? 'e' : ''}${desc.configurable ? 'c' : ''}`;
        if ('value' in desc) own.push([keyName(k), flags, d(desc.value)]);
        else own.push([keyName(k), flags, { get: typeof desc.get, set: typeof desc.set }]);
      }
      if (own.length) o.own = own;
      return o;
    }
    const out = d(root);
    await Promise.all(pending);
    return out;
  }
  function inputSet(root) {
    const set = new Set();
    const sabs = [];
    const walk = (v) => {
      if ((typeof v !== 'object' && typeof v !== 'function') || v === null || set.has(v)) return;
      set.add(v);
      if (tries(sabLen, v)) sabs.push(v);
      let keys;
      try {
        keys = ownKeys(v);
      } catch {
        return;
      }
      for (const k of keys) {
        const desc = gopd(v, k);
        if (desc && 'value' in desc) walk(desc.value);
      }
      if (tries(mapHas, v))
        apply(mapForEach, v, [
          (val, key) => {
            walk(key);
            walk(val);
          },
        ]);
      if (tries(setHas, v)) apply(setForEach, v, [(val) => walk(val)]);
      const ta = apply(taTag, v, []);
      if (ta !== undefined) walk(apply(taBuffer, v, []));
      if (tries(dvBuffer, v)) walk(apply(dvBuffer, v, []));
    };
    walk(root);
    return {
      has: (v) => set.has(v),
      // A clone's SharedArrayBuffer shares memory with an input one: a write through one shows in the other.
      sharesMemory(sab) {
        const len = apply(sabLen, sab, []);
        if (len === 0) return false;
        const c = new Uint8Array(sab);
        for (const s of sabs) {
          if (apply(sabLen, s, []) !== len) continue;
          const i = new Uint8Array(s);
          const old = i[0];
          i[0] = old ^ 0xff;
          const shared = c[0] === i[0];
          i[0] = old;
          if (shared) return true;
        }
        return false;
      },
    };
  }
  function error(e) {
    const p = prim(e);
    if (p !== undefined) return { thrown: p };
    const o = { kind: kindOf(e), proto: protoName(e) };
    try {
      const ctor = e.constructor;
      o.ctor =
        typeof ctor === 'function'
          ? (ctorNames.get(ctor) ?? `other:${ctor.name || ''}`)
          : typeof ctor;
      o.name = e.name;
      o.message = e.message;
      if (e.code !== undefined) o.code = e.code;
      o.ownKeys = ownKeys(e).map(keyName).join(',');
    } catch (x) {
      o.readError = String(x);
    }
    return o;
  }
  // State of an input object after the call (a transferred buffer is detached, a view follows it).
  function after(v) {
    if (tries(abLen, v)) return { len: apply(abLen, v, []), detached: apply(abDetached, v, []) };
    const ta = apply(taTag, v, []);
    if (ta !== undefined) return { len: apply(taLength, v, []), off: apply(taOffset, v, []) };
    if (tries(sabLen, v)) return { len: apply(sabLen, v, []) };
    return { kind: kindOf(v) };
  }
  return { describe, inputSet, error, after, objToString };
})();
