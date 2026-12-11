#!/usr/bin/env node
/**
 * Shipped browser code: ES2022 syntax and post-floor builtin call sites (ADR-0469).
 * Threat model: catches the ordinary read forms — member access, destructuring, and a call
 * holding receiver + string key (`getOwnPropertyDescriptor`, `Reflect.get`, a wrapper).
 * Not seen (limits; completeness comes from executed floor proofs, e.g. the port-ref
 * spec without `ArrayBuffer.prototype.detached`):
 * - `Object.getOwnPropertyDescriptors(R).k` / `__lookupGetter__('k')` / `__lookupSetter__`;
 * - a receiver taken from an instance (`getPrototypeOf(new ArrayBuffer(0))`, `buffer.k`);
 * - a key built at run time (concatenation, array element, parameter, reassigned binding);
 * - a wrapper whose receiver/key args are passed through from another file or function.
 */
import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  isMonacoOwnWith,
  isNodePrimordialsSeed,
  isPiAiAbortAny,
  isQuickJsDispose,
} from './es-floor-third-party.mjs';

// Reuse the parser already owned by the architecture gate; no second parser dependency.
const require = createRequire(import.meta.url);
const { TraceMap, originalPositionFor, sourceContentFor } = createRequire(
  require.resolve('vitest'),
)('@jridgewell/trace-mapping');
const { parse } = createRequire(
  realpathSync(new URL('../../node_modules/dependency-cruiser/package.json', import.meta.url)),
)('acorn');

// ADR-0481: each allowed post-floor feature still needs its own positive guard.
const FEATURE_DETECTED = new Set(['Atomics.waitAsync', 'Float16Array']);

const STATIC_BUILTINS = new Set([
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
const METHODS = new Set([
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
const CONSTRUCTORS = new Set([
  'Iterator',
  'AsyncIterator',
  'DisposableStack',
  'AsyncDisposableStack',
  'Float16Array',
]);

// Ambiguous names (grow/resize/transfer/map) need an explicit intrinsic receiver.
const PROTOTYPE_BUILTINS = new Set([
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
const NOT_READS =
  /^(?:Object\.hasOwn|Reflect\.has|console\.\w+)$|(?:^|\.)(?:hasOwnProperty|propertyIsEnumerable)(?:\.call|\.apply)?$/;
const TYPED_ARRAY = /^(?:Big)?(?:Int|Uint|Float)(?:8|16|32|64)(?:Clamped)?Array$/;
const PRESENCE_READS = new Set([
  'Object.getOwnPropertyDescriptor',
  'Reflect.getOwnPropertyDescriptor',
  'Reflect.get',
]);

/** Listed builtin `receiver.key` names, or null: the by-name form of {@link intrinsicName}. */
function namedIntrinsic(receiver, key) {
  if (GLOBAL_RECEIVER.has(receiver)) return CONSTRUCTORS.has(key) ? key : null;
  const name = `${receiver}.${key}`;
  if (STATIC_BUILTINS.has(name) || PROTOTYPE_BUILTINS.has(name) || FEATURE_DETECTED.has(name))
    return name;
  if (CONSTRUCTORS.has(receiver.split('.')[0])) return name;
  return METHODS.has(key) && METHOD_RECEIVER.test(receiver) ? name : null;
}

const GLOBAL_PREFIX = /^(?:globalThis|self|window)\./;

function intrinsicName(member) {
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

const OWN_WITH_FIELDS = new Set(['scheme', 'authority', 'path', 'query', 'fragment', 'prerelease']);

function propertyName(node) {
  if (!node.computed && node.property?.type === 'Identifier') return node.property.name;
  return node.property?.type === 'Literal' && typeof node.property.value === 'string'
    ? node.property.value
    : null;
}
function memberName(node) {
  if (node?.type === 'Identifier') return node.name;
  if (node?.type !== 'MemberExpression') return null;
  const object = memberName(node.object);
  const property = propertyName(node);
  return object && property ? `${object}.${property}` : null;
}
function walk(node, visit, parent = null, grandparent = null) {
  if (!node || typeof node !== 'object') return;
  if (typeof node.type === 'string') visit(node, parent, grandparent);
  for (const value of Object.values(node)) {
    if (Array.isArray(value)) {
      for (const child of value) walk(child, visit, node, parent);
    } else if (value && typeof value === 'object') walk(value, visit, node, parent);
  }
}

export function bundleViolations(
  file,
  source,
  loadSourceMap = () => null,
  loadInputs = () => null,
) {
  let tree;
  try {
    tree = parse(source, { ecmaVersion: 2022, sourceType: 'module' });
  } catch (error) {
    return [
      `${file}:${error.loc?.line ?? 1}:${(error.loc?.column ?? 0) + 1}: ES2022 syntax: ${error.message}`,
    ];
  }
  const parents = new WeakMap();
  const bindings = new WeakMap();
  const assignments = new WeakMap();
  const immutableBindings = new WeakSet();
  const isFunction = (node) =>
    ['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'].includes(node?.type);
  function scopeAt(node, functionScope = false) {
    for (let current = node; current; current = parents.get(current)) {
      if (
        current.type === 'Program' ||
        (!functionScope && current.type === 'BlockStatement') ||
        isFunction(current)
      )
        return current;
    }
    return tree;
  }
  function declare(name, value, node) {
    const scope = scopeAt(node, node?.type === 'VariableDeclaration' && node.kind === 'var');
    if (!bindings.has(scope)) bindings.set(scope, new Map());
    const previous = bindings.get(scope).get(name);
    if (previous) {
      if (!assignments.has(previous)) assignments.set(previous, []);
      assignments.get(previous).push(value.init);
      immutableBindings.delete(previous);
      return;
    }
    bindings.get(scope).set(name, value);
    // esbuild's minified bundle linker rewrites function-local `const` to `let` (2 bytes shorter);
    // a single-init `let` with no writes anywhere in the AST is still immutable.
    if (
      node?.type === 'VariableDeclaration' &&
      (node.kind === 'const' || (node.kind === 'let' && value.init !== null))
    )
      immutableBindings.add(value);
  }
  function declarePattern(pattern, receiver, owner) {
    for (const property of pattern.properties) {
      if (property.type !== 'Property') {
        declareUnknown(property.argument, owner);
        continue;
      }
      const member = {
        type: 'MemberExpression',
        object: receiver,
        property: property.key,
        computed: property.computed,
      };
      parents.set(member, owner);
      if (property.value.type === 'Identifier')
        declare(property.value.name, { init: member }, owner);
      else if (property.value.type === 'ObjectPattern')
        declarePattern(property.value, member, owner);
      else declareUnknown(property.value, owner);
    }
  }
  function declareUnknown(pattern, owner) {
    if (!pattern) return;
    if (pattern.type === 'Identifier') declare(pattern.name, { init: null }, owner);
    else if (pattern.type === 'ObjectPattern') {
      for (const property of pattern.properties)
        declareUnknown(property.value ?? property.argument, owner);
    } else if (pattern.type === 'ArrayPattern') {
      for (const element of pattern.elements) declareUnknown(element, owner);
    } else declareUnknown(pattern.left ?? pattern.argument, owner);
  }
  walk(tree, (node, parent) => {
    parents.set(node, parent);
    if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier')
      declare(node.id.name, node, parent);
    if (node.type === 'VariableDeclarator' && node.id.type === 'ObjectPattern')
      declarePattern(node.id, node.init, parent);
    if (node.type === 'VariableDeclarator' && node.id.type === 'ArrayPattern')
      declareUnknown(node.id, parent);
    if (node.type === 'FunctionDeclaration' && node.id) declare(node.id.name, node, parent);
    if (isFunction(node)) for (const param of node.params) declareUnknown(param, node);
    if (node.type === 'CatchClause') declareUnknown(node.param, node.body);
  });
  function binding(identifier) {
    for (let current = identifier; current; current = parents.get(current)) {
      const found = bindings.get(current)?.get(identifier.name);
      if (found) return found;
    }
    return null;
  }
  function markMutated(target, value) {
    if (!target) return;
    if (target.type === 'Identifier') {
      const declaration = binding(target);
      if (!declaration) return;
      immutableBindings.delete(declaration);
      if (!assignments.has(declaration)) assignments.set(declaration, []);
      assignments.get(declaration).push(value);
      return;
    }
    if (target.type === 'ObjectPattern') {
      for (const property of target.properties)
        markMutated(property.value ?? property.argument, null);
    } else if (target.type === 'ArrayPattern') {
      for (const element of target.elements) markMutated(element, null);
    } else if (target.type === 'RestElement') markMutated(target.argument, null);
    else if (target.type === 'AssignmentPattern') markMutated(target.left, null);
  }
  walk(tree, (node) => {
    if (node.type === 'AssignmentExpression') markMutated(node.left, node.right);
    else if (node.type === 'UpdateExpression') markMutated(node.argument, null);
    else if (node.type === 'ForInStatement' || node.type === 'ForOfStatement')
      markMutated(node.left, null);
  });
  function nativeName(node, seen = new Set(), requireImmutable = false) {
    if (!node) return null;
    if (node.type === 'Identifier') {
      const declaration = binding(node);
      if (!declaration) return node.name;
      if (seen.has(declaration)) return null;
      if (requireImmutable && (!immutableBindings.has(declaration) || assignments.has(declaration)))
        return null;
      seen.add(declaration);
      const names = [declaration.init, ...(assignments.get(declaration) ?? [])]
        .map((value) => nativeName(value, new Set(seen), requireImmutable))
        .filter(Boolean);
      return (
        names.find((name) => name === 'Atomics' || name === 'Atomics.waitAsync') ?? names[0] ?? null
      );
    }
    // `getPrototypeOf(Uint8Array.prototype)` is %TypedArray%.prototype (as node-ipc-advanced.ts).
    if (node.type === 'CallExpression' && node.arguments.length === 1) {
      const callee = nativeName(node.callee, seen, requireImmutable);
      if (callee !== 'Object.getPrototypeOf' && callee !== 'Reflect.getPrototypeOf') return null;
      const [owner, prototype] = (
        nativeName(node.arguments[0], seen, requireImmutable) ?? ''
      ).split('.');
      if (!TYPED_ARRAY.test(owner)) return null;
      return prototype === 'prototype' ? 'TypedArray.prototype' : prototype ? null : 'TypedArray';
    }
    if (node.type !== 'MemberExpression') return null;
    const object = nativeName(node.object, seen, requireImmutable);
    return object ? `${object}.${propertyName(node)}`.replace(GLOBAL_PREFIX, '') : null;
  }
  function guarantees(test, truth, feature, allowDefined) {
    if (test.type === 'UnaryExpression' && test.operator === '!')
      return guarantees(test.argument, !truth, feature, allowDefined);
    if (test.type === 'LogicalExpression') {
      if ((test.operator === '&&' && truth) || (test.operator === '||' && !truth)) {
        return (
          guarantees(test.left, truth, feature, allowDefined) ||
          guarantees(test.right, truth, feature, allowDefined)
        );
      }
      return false;
    }
    if (test.type !== 'BinaryExpression') return false;
    const [probe, expected] =
      test.left.type === 'UnaryExpression' ? [test.left, test.right] : [test.right, test.left];
    if (
      probe.type !== 'UnaryExpression' ||
      probe.operator !== 'typeof' ||
      nativeName(probe.argument, new Set(), true) !== feature ||
      expected.type !== 'Literal'
    )
      return false;
    if (expected.value === 'function') {
      return (
        (truth && ['===', '=='].includes(test.operator)) ||
        (!truth && ['!==', '!='].includes(test.operator))
      );
    }
    // get-intrinsic captures optional constructors; esbuild shortens undefined tests to >"u".
    if (feature !== 'Float16Array' || !allowDefined) return false;
    if (expected.value === 'undefined') {
      return (
        (truth && ['!==', '!='].includes(test.operator)) ||
        (!truth && ['===', '=='].includes(test.operator))
      );
    }
    const operator = probe === test.left ? test.operator : { '<': '>', '>': '<' }[test.operator];
    return expected.value === 'u' && ((truth && operator === '<') || (!truth && operator === '>'));
  }
  function terminates(statement) {
    if (statement?.type === 'BlockStatement') return terminates(statement.body.at(-1));
    return statement?.type === 'ThrowStatement' || statement?.type === 'ReturnStatement';
  }
  function locallyGuarded(node, feature, holds = guarantees) {
    let operand = node;
    let directParent = parents.get(operand);
    while (
      directParent?.type === 'SequenceExpression' &&
      directParent.expressions.at(-1) === operand
    ) {
      operand = directParent;
      directParent = parents.get(operand);
    }
    const isInvocation =
      ['CallExpression', 'NewExpression'].includes(node.type) ||
      (['CallExpression', 'NewExpression'].includes(directParent?.type) &&
        directParent.callee === operand);
    const allowDefined = !isInvocation;
    for (
      let child = node, parent = parents.get(child);
      parent;
      child = parent, parent = parents.get(parent)
    ) {
      if (isFunction(parent)) return false;
      if (
        parent.type === 'UnaryExpression' &&
        parent.operator === 'typeof' &&
        parent.argument === node &&
        !isInvocation
      )
        return true;
      if (['IfStatement', 'ConditionalExpression'].includes(parent.type)) {
        if (child === parent.consequent && holds(parent.test, true, feature, allowDefined))
          return true;
        if (child === parent.alternate && holds(parent.test, false, feature, allowDefined))
          return true;
      }
      if (parent.type === 'LogicalExpression' && child === parent.right) {
        if (parent.operator === '&&' && holds(parent.left, true, feature, allowDefined))
          return true;
        if (parent.operator === '||' && holds(parent.left, false, feature, allowDefined))
          return true;
      }
      if (parent.type === 'BlockStatement') {
        const preceding = parent.body.slice(0, parent.body.indexOf(child));
        if (
          preceding.some(
            (statement) =>
              statement.type === 'IfStatement' &&
              holds(statement.test, false, feature, allowDefined) &&
              terminates(statement.consequent),
          )
        )
          return true;
      }
    }
    return false;
  }
  function guardedExtraction(node, feature) {
    const declaration = parents.get(node);
    if (
      declaration?.type !== 'VariableDeclarator' ||
      declaration.init !== node ||
      declaration.id.type !== 'Identifier' ||
      !immutableBindings.has(declaration) ||
      assignments.has(declaration)
    )
      return false;
    let valid = true;
    walk(scopeAt(declaration), (reference, parent) => {
      if (
        reference.type !== 'Identifier' ||
        reference === declaration.id ||
        binding(reference) !== declaration
      )
        return;
      if (parent?.type === 'MemberExpression' && parent.property === reference && !parent.computed)
        return;
      if (
        parent?.type === 'Property' &&
        parent.key === reference &&
        !parent.computed &&
        !parent.shorthand
      )
        return;
      if (!locallyGuarded(reference, feature)) valid = false;
    });
    return valid;
  }
  /** Does `test` evaluating to `truth` prove `declaration` holds a value (`!== void 0`, typeof)? */
  function present(test, truth, declaration) {
    if (test.type === 'UnaryExpression' && test.operator === '!')
      return present(test.argument, !truth, declaration);
    if (test.type === 'LogicalExpression') {
      if ((test.operator === '&&' && truth) || (test.operator === '||' && !truth))
        return present(test.left, truth, declaration) || present(test.right, truth, declaration);
      return false;
    }
    const negated = ['!==', '!='].includes(test.operator);
    if (test.type !== 'BinaryExpression' || (!negated && !['===', '=='].includes(test.operator)))
      return false;
    const ref = (node) => node?.type === 'Identifier' && binding(node) === declaration;
    for (const [probe, other] of [
      [test.left, test.right],
      [test.right, test.left],
    ]) {
      if (probe.type === 'UnaryExpression' && probe.operator === 'typeof' && ref(probe.argument))
        return other.type === 'Literal' && other.value === 'function' && truth !== negated;
      const absent =
        (other.type === 'Identifier' && other.name === 'undefined') ||
        (other.type === 'UnaryExpression' && other.operator === 'void') ||
        (other.type === 'Literal' && other.value === null && test.operator.length === 2);
      if (ref(probe)) return absent && truth === negated;
    }
    return false;
  }
  /**
   * A by-name read that is itself the probe: `f = Object.getOwnPropertyDescriptor(R, 'k')?.value`,
   * never reassigned, every use of `f` under a presence check of `f`.
   */
  function presenceGuarded(call) {
    // A wrapper may throw on absence itself (`nativeGetter`): only absence-returning reads.
    if (!PRESENCE_READS.has(nativeName(call.callee))) return false;
    // `.value` on an absent result throws before any check: only `?.` (or a later step it shortens).
    let read = call;
    let optional = false;
    for (
      let up = parents.get(read);
      (up?.type === 'MemberExpression' && up.object === read) ||
      (up?.type === 'ChainExpression' && up.expression === read);
      up = parents.get(up)
    ) {
      if (up.type === 'MemberExpression' && !up.optional && !optional) return false;
      optional ||= up.optional === true;
      read = up;
    }
    const declaration = parents.get(read);
    if (
      declaration?.type !== 'VariableDeclarator' ||
      declaration.init !== read ||
      declaration.id.type !== 'Identifier' ||
      assignments.has(declaration)
    )
      return false;
    const probes = (node) =>
      node && (present(node, true, declaration) || present(node, false, declaration));
    let valid = true;
    walk(scopeAt(parents.get(declaration), true), (reference, parent, grandparent) => {
      if (
        reference.type !== 'Identifier' ||
        reference === declaration.id ||
        binding(reference) !== declaration ||
        (parent?.type === 'MemberExpression' && parent.property === reference && !parent.computed)
      )
        return;
      if (probes(parent) || (parent?.type === 'UnaryExpression' && probes(grandparent))) return;
      if (!locallyGuarded(reference, null, (test, truth) => present(test, truth, declaration)))
        valid = false;
    });
    return valid;
  }
  function featureAllowed(node, feature) {
    // Minification can erase an unused typeof probe, leaving only its safe property read.
    const discardedConstructorLookup =
      feature === 'Float16Array' &&
      node.type === 'MemberExpression' &&
      parents.get(node)?.type === 'ExpressionStatement';
    return (
      discardedConstructorLookup ||
      locallyGuarded(node, feature) ||
      guardedExtraction(node, feature)
    );
  }
  /** A string the argument is at runtime: literal, plain template, or const bound to one. */
  function stringValue(node) {
    if (node?.type === 'Literal') return typeof node.value === 'string' ? node.value : null;
    if (node?.type === 'TemplateLiteral' && node.expressions.length === 0)
      return node.quasis[0].value.cooked;
    if (node?.type !== 'Identifier') return null;
    const declaration = binding(node);
    // One assignment is one value: bundlers emit a top-level `const` as `var`.
    if (!declaration || assignments.has(declaration)) return null;
    return ['Literal', 'TemplateLiteral'].includes(declaration.init?.type)
      ? stringValue(declaration.init)
      : null;
  }
  const errors = [];
  function report(node, name) {
    const before = source.slice(0, node.start);
    const line = before.split('\n').length;
    const column = node.start - before.lastIndexOf('\n');
    errors.push(`${file}:${line}:${column}: post-ES2022 builtin ${name}`);
  }
  let sourceMap;
  function originOf(node) {
    if (sourceMap === undefined) {
      const raw = loadSourceMap();
      sourceMap = raw ? new TraceMap(raw) : null;
    }
    if (!sourceMap) return null;
    const before = source.slice(0, node.start);
    const origin = originalPositionFor(sourceMap, {
      line: before.split('\n').length,
      column: node.start - before.lastIndexOf('\n') - 1,
    });
    if (!origin.source || origin.line === null || origin.column === null) return null;
    const line = sourceContentFor(sourceMap, origin.source)?.split('\n')[origin.line - 1];
    return { source: origin.source, lineNumber: origin.line, column: origin.column, line };
  }
  let bundleInputs;
  const inputsOf = () => {
    if (bundleInputs === undefined) bundleInputs = loadInputs();
    return bundleInputs;
  };
  const pinnedSeen = new Set();
  const monacoOwnWith = (node) => isMonacoOwnWith(originOf(node));
  const piAiAbortAny = (node) => isPiAiAbortAny(file, originOf(node), pinnedSeen);
  const pinCtx = (node) => ({
    file,
    origin: originOf(node),
    inputs: inputsOf(),
    seen: pinnedSeen,
    parents,
    memberName,
    propertyName,
    stringValue,
  });
  const quickJsDispose = (node) => isQuickJsDispose(node, pinCtx(node));
  const nodePrimordialsSeed = (node, name, kind) =>
    isNodePrimordialsSeed(node, name, kind, pinCtx(node));
  function ownMethod(node, name) {
    for (let current = parents.get(node); current; current = parents.get(current)) {
      if (current.type === 'ArrowFunctionExpression') continue;
      if (current.type !== 'FunctionExpression' && current.type !== 'FunctionDeclaration') continue;
      const method = parents.get(current);
      const body = method?.type === 'MethodDefinition' ? parents.get(method) : undefined;
      return (
        body?.type === 'ClassBody' &&
        body.body.some(
          (entry) =>
            entry.type === 'MethodDefinition' &&
            !entry.static &&
            !entry.computed &&
            (entry.key.name ?? entry.key.value) === name,
        )
      );
    }
    return false;
  }
  function inspectMethod(member, call) {
    const method = propertyName(member);
    // Monaco's bracket query returns CallbackIterable, whose own findLast predates ES2023.
    const bracketIterable =
      method === 'findLast' &&
      member.object?.type === 'CallExpression' &&
      member.object.callee.type === 'MemberExpression' &&
      propertyName(member.object.callee) === 'getBracketPairsInRange';
    // pi-schema 1.6.0's compiler calls its own `union` method on `this`: admitted only when
    // the enclosing method's class itself defines `union` (a Set subclass does not).
    const ownUnion =
      method === 'union' && member.object?.type === 'ThisExpression' && ownMethod(member, 'union');
    if (METHODS.has(method) && !bracketIterable && !ownUnion) report(member, method);
    if (method !== 'with') return;
    if (
      member.object?.type === 'MemberExpression' &&
      propertyName(member.object) === 'ChangeTracker'
    )
      return;
    const argument = call?.arguments[0];
    const ownChange =
      member.object?.type !== 'ArrayExpression' &&
      call?.arguments.length === 1 &&
      argument?.type === 'ObjectExpression' &&
      argument.properties.length > 0 &&
      argument.properties.every(
        (property) =>
          property.type === 'Property' &&
          !property.computed &&
          OWN_WITH_FIELDS.has(property.key.name ?? property.key.value),
      );
    if (!ownChange && !monacoOwnWith(member)) report(member, 'with');
  }
  function inspectPattern(pattern, receiver) {
    for (const property of pattern.properties) {
      if (property.type !== 'Property') continue;
      const member = {
        type: 'MemberExpression',
        object: receiver,
        property: property.key,
        computed: property.computed,
        start: property.start,
      };
      parents.set(member, pattern);
      const feature = nativeName(member);
      if (FEATURE_DETECTED.has(feature) && !featureAllowed(member, feature))
        report(property, feature);
      const intrinsic = intrinsicName(member);
      if (intrinsic && !FEATURE_DETECTED.has(intrinsic)) report(property, intrinsic);
      inspectMethod(member, null);
      if (property.value.type === 'ObjectPattern') inspectPattern(property.value, member);
    }
  }
  walk(tree, (node, parent, grandparent) => {
    // Constructor extraction without `globalThis.` must carry the same guard.
    if (
      node.type === 'Identifier' &&
      node.name === 'Float16Array' &&
      !binding(node) &&
      !(parent?.type === 'MemberExpression' && parent.property === node && !parent.computed) &&
      !(
        parent?.type === 'Property' &&
        parent.key === node &&
        !parent.computed &&
        !parent.shorthand
      ) &&
      !locallyGuarded(node, 'Float16Array')
    )
      report(node, 'Float16Array');
    if (node.type === 'MemberExpression') {
      const feature = nativeName(node);
      if (FEATURE_DETECTED.has(feature) && !featureAllowed(node, feature)) report(node, feature);
      const intrinsic = intrinsicName(node);
      const chained = parent?.type === 'ChainExpression' && parent.expression === node;
      const typeofHost = chained ? grandparent : parent;
      const isSafeTypeofProbe =
        typeofHost?.type === 'UnaryExpression' &&
        typeofHost.operator === 'typeof' &&
        typeofHost.argument === (chained ? parent : node) &&
        (STATIC_BUILTINS.has(intrinsic) || PROTOTYPE_BUILTINS.has(intrinsic));
      if (
        intrinsic &&
        !FEATURE_DETECTED.has(intrinsic) &&
        !isSafeTypeofProbe &&
        !(intrinsic === 'Symbol.dispose' && quickJsDispose(node)) &&
        !(intrinsic === 'AbortSignal.any' && piAiAbortAny(node)) &&
        !nodePrimordialsSeed(node, intrinsic, 'member')
      )
        report(node, intrinsic);
      // esbuild's import attributes are data; Monaco URI predicates only inspect availability.
      const fields =
        grandparent?.type === 'ObjectExpression'
          ? grandparent.properties.map((property) => property.key?.name ?? property.key?.value)
          : [];
      const withData =
        propertyName(node) === 'with' &&
        ((parent?.type === 'AssignmentExpression' && parent.left === node) ||
          (parent?.type === 'UnaryExpression' && parent.operator === 'typeof') ||
          (parent?.type === 'Property' &&
            (parent.key.name ?? parent.key.value) === 'with' &&
            ['path', 'namespace', 'pluginData'].every((key) => fields.includes(key))));
      // Reject the reference itself, including extraction, .call/.apply and .bind.
      if (!withData)
        inspectMethod(
          node,
          parent?.type === 'CallExpression' && parent.callee === node ? parent : null,
        );
    }
    if (node.type === 'ObjectPattern') {
      const receiver =
        parent?.type === 'VariableDeclarator'
          ? parent.init
          : parent?.type === 'AssignmentExpression'
            ? parent.right
            : null;
      if (parent?.type !== 'Property') inspectPattern(node, receiver);
    }
    if (node.type !== 'CallExpression' && node.type !== 'NewExpression') return;
    // A listed builtin reached by name: its receiver and key are arguments of one call
    // (`getOwnPropertyDescriptor(ArrayBuffer.prototype, 'detached')`, `Reflect.get`, a wrapper).
    const keys = NOT_READS.test(nativeName(node.callee) ?? '')
      ? []
      : node.arguments.map(stringValue).filter((key) => key !== null);
    for (const argument of keys.length > 0 ? node.arguments : []) {
      const receiver = nativeName(argument);
      const named = receiver && keys.map((key) => namedIntrinsic(receiver, key)).find(Boolean);
      if (
        named &&
        !presenceGuarded(node) &&
        !(FEATURE_DETECTED.has(named) && featureAllowed(node, named)) &&
        !nodePrimordialsSeed(node, named, 'call')
      )
        report(node, `${named} (by name)`);
    }
    const name = memberName(node.callee)?.replace(GLOBAL_PREFIX, '');
    if (CONSTRUCTORS.has(name)) {
      if (!FEATURE_DETECTED.has(name) || !featureAllowed(node, name)) report(node, name);
      return;
    }
    if (
      name === 'RegExp' &&
      node.arguments[1]?.type === 'Literal' &&
      typeof node.arguments[1].value === 'string' &&
      node.arguments[1].value.includes('v')
    )
      report(node, 'RegExp v');
  });
  return errors;
}

export function checkBundleRoots(roots) {
  const errors = [];
  let files = 0;
  const packageInputs = new Map();
  function inputsFor(relFile) {
    const match = /^((?:packages|tools|apps)\/[^/]+)\/(.+)$/u.exec(relFile);
    if (!match) return null;
    const [, pkgDir, inner] = match;
    if (!packageInputs.has(pkgDir)) {
      const manifest = join(process.cwd(), pkgDir, '.bundle-inputs.json');
      packageInputs.set(
        pkgDir,
        existsSync(manifest) ? JSON.parse(readFileSync(manifest, 'utf8')) : null,
      );
    }
    return packageInputs.get(pkgDir)?.[inner] ?? null;
  }
  function visit(directory) {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) visit(path);
      else if (entry.isFile() && /\.(?:m?js|cjs)$/.test(entry.name)) {
        files++;
        const relFile = relative(process.cwd(), path);
        errors.push(
          ...bundleViolations(
            relFile,
            readFileSync(path, 'utf8'),
            () => (existsSync(`${path}.map`) ? readFileSync(`${path}.map`, 'utf8') : null),
            () => inputsFor(relFile),
          ),
        );
      }
    }
  }
  for (const root of roots) {
    if (!existsSync(root)) {
      errors.push(`${root}: Missing build; run pnpm build first`);
      continue;
    }
    const before = files;
    visit(root);
    if (files === before) errors.push(`${root}: No JavaScript bundles`);
  }
  return { files, errors };
}

export function shippedBundleRoots(root = process.cwd()) {
  const packages = readdirSync(join(root, 'packages'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .filter((entry) => {
      const path = join(root, 'packages', entry.name, 'package.json');
      if (!existsSync(path)) return false;
      const pkg = JSON.parse(readFileSync(path, 'utf8'));
      // Node-only packages (`engines.node`, e.g. isolate-host/isolate-guest) do not run in browsers.
      return Boolean(pkg.scripts?.build) && !pkg.engines?.node;
    })
    .map((entry) => join(root, 'packages', entry.name, 'dist'));
  return [
    ...packages,
    join(root, 'tools/shadow-registry/dist'),
    join(root, 'apps/playground/dist'),
  ];
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { files, errors } = checkBundleRoots(shippedBundleRoots());
  if (errors.length) {
    console.error(errors.join('\n'));
    process.exitCode = 1;
  } else console.log(`ES2022 floor: ${files} shipped bundles checked`);
}
