/**
 * Post-ES2022 builtin tables and AST member-name helpers for `tools/checks/es-floor.mjs` (ADR-0469).
 */

// ADR-0481: each allowed post-floor feature still needs its own positive guard.
export const FEATURE_DETECTED = new Set(['Atomics.waitAsync', 'Float16Array']);

export const STATIC_BUILTINS = new Set([
  'AbortSignal.any',
  'Array.fromAsync',
  'Object.groupBy',
  'Map.groupBy',
  'Promise.withResolvers',
  'Promise.try',
  'RegExp.escape',
  'Symbol.dispose',
  'Symbol.asyncDispose',
  'Uint8Array.fromBase64',
  'Uint8Array.fromHex',
  'Atomics.pause',
]);

export const METHODS = new Set([
  'toSorted',
  'toReversed',
  'toSpliced',
  'findLast',
  'findLastIndex',
  'isWellFormed',
  'toWellFormed',
  'transferToFixedLength',
  'union',
  'intersection',
  'difference',
  'symmetricDifference',
  'isSubsetOf',
  'isSupersetOf',
  'isDisjointFrom',
  'toBase64',
  'toHex',
  'setFromBase64',
  'setFromHex',
]);

export const CONSTRUCTORS = new Set([
  'Iterator',
  'AsyncIterator',
  'DisposableStack',
  'AsyncDisposableStack',
  'Float16Array',
]);

// Ambiguous names (grow/resize/transfer/map) need an explicit intrinsic receiver.
export const PROTOTYPE_BUILTINS = new Set([
  'ArrayBuffer.prototype.resize',
  'ArrayBuffer.prototype.transfer',
  'ArrayBuffer.prototype.transferToFixedLength',
  'ArrayBuffer.prototype.resizable',
  'ArrayBuffer.prototype.maxByteLength',
  'ArrayBuffer.prototype.detached',
  'SharedArrayBuffer.prototype.grow',
  'SharedArrayBuffer.prototype.growable',
  'SharedArrayBuffer.prototype.maxByteLength',
  'DataView.prototype.getFloat16',
  'DataView.prototype.setFloat16',
]);

// Receivers whose own post-floor METHODS a by-name reach names unambiguously.
const METHOD_RECEIVER =
  /^(?:Array|String|Set|ArrayBuffer|TypedArray|(?:Big)?(?:Int|Uint|Float)(?:8|16|32|64)(?:Clamped)?Array)\.prototype$/;
const GLOBAL_RECEIVER = new Set(['globalThis', 'self', 'window']);
// Calls that test presence or only pass values along: never a read of the member.
export const NOT_READS =
  /^(?:Object\.hasOwn|Reflect\.has|console\.\w+)$|(?:^|\.)(?:hasOwnProperty|propertyIsEnumerable)(?:\.call|\.apply)?$/;
export const TYPED_ARRAY = /^(?:Big)?(?:Int|Uint|Float)(?:8|16|32|64)(?:Clamped)?Array$/;
export const PRESENCE_READS = new Set([
  'Object.getOwnPropertyDescriptor',
  'Reflect.getOwnPropertyDescriptor',
  'Reflect.get',
]);
export const GLOBAL_PREFIX = /^(?:globalThis|self|window)\./;
export const OWN_WITH_FIELDS = new Set([
  'scheme',
  'authority',
  'path',
  'query',
  'fragment',
  'prerelease',
]);

export function propertyName(node) {
  if (!node.computed && node.property?.type === 'Identifier') return node.property.name;
  return node.property?.type === 'Literal' && typeof node.property.value === 'string'
    ? node.property.value
    : null;
}

export function memberName(node) {
  if (node?.type === 'Identifier') return node.name;
  if (node?.type !== 'MemberExpression') return null;
  const object = memberName(node.object);
  const property = propertyName(node);
  return object && property ? `${object}.${property}` : null;
}

/** Listed builtin `receiver.key` names, or null: the by-name form of {@link intrinsicName}. */
export function namedIntrinsic(receiver, key) {
  if (GLOBAL_RECEIVER.has(receiver)) return CONSTRUCTORS.has(key) ? key : null;
  const name = `${receiver}.${key}`;
  if (STATIC_BUILTINS.has(name) || PROTOTYPE_BUILTINS.has(name) || FEATURE_DETECTED.has(name))
    return name;
  if (CONSTRUCTORS.has(receiver.split('.')[0])) return name;
  return METHODS.has(key) && METHOD_RECEIVER.test(receiver) ? name : null;
}

export function intrinsicName(member) {
  const name = memberName(member)?.replace(GLOBAL_PREFIX, '');
  if (
    STATIC_BUILTINS.has(name) ||
    PROTOTYPE_BUILTINS.has(name) ||
    CONSTRUCTORS.has(name?.split('.')[0])
  )
    return name;
  if (member.object?.type !== 'NewExpression') return null;
  const constructor = memberName(member.object.callee)?.replace(GLOBAL_PREFIX, '');
  const prototype = `${constructor}.prototype.${propertyName(member)}`;
  return PROTOTYPE_BUILTINS.has(prototype) ? prototype : null;
}
