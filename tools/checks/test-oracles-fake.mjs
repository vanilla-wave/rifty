/**
 * Fake timers of `check:test-oracles`: what is fake in this Node realm where a node runs.
 * Switching on counts only in its plain form, run for sure before the node: `vi.`/`jest.`
 * `useFakeTimers(opts)` with readable options and no `shouldAdvanceTime`, as a statement reached
 * without a branch or a function boundary (a `try` block is fine) in an enclosing test body, the
 * file's top level, or a `before*` hook. Anything that may switch back counts wherever it is:
 * `useRealTimers` before the node at any depth or through a helper, in a `before*` hook, or in an
 * `afterEach`/`afterAll` after a `beforeAll`/top-level switch. A browser callback
 * (`page.evaluate(…)`) runs in another realm: nothing there is fake.
 */
import ts from 'typescript';
import { TEST_FN, calleeOf, chainRoot, inPage, isFn, strip } from './test-oracles-ast.mjs';

/** What vitest 2 `useFakeTimers()` fakes by default: timers and `Date`, not `performance`. */
const VI_FAKES = ['setTimeout', 'setInterval', 'setImmediate', 'Date'];
const HOOK = /^(beforeAll|beforeEach|afterEach|afterAll)$/;

export function createFakeTimers(core) {
  const { fnOf, resolveConst } = core;

  const isTestCallback = (n) =>
    isFn(n) && ts.isCallExpression(n.parent) && TEST_FN.has(chainRoot(n.parent.expression) ?? '');

  /** `vi.useFakeTimers(…)` / `jest.useFakeTimers(…)`. */
  const switchesOn = (call) => {
    const c = strip(call.expression);
    return (
      ts.isPropertyAccessExpression(c) &&
      c.name.text === 'useFakeTimers' &&
      ts.isIdentifier(c.expression) &&
      /^(vi|jest)$/.test(c.expression.text)
    );
  };

  const offMemo = new Map();
  /** A call that may switch real timers back: `useRealTimers`, or a helper that reaches it. */
  const switchesOff = (call) => {
    if (calleeOf(call) === 'useRealTimers') return true;
    const fn = fnOf(call.expression);
    if (!fn?.body) return false;
    if (offMemo.has(fn)) return offMemo.get(fn);
    offMemo.set(fn, false);
    let hit = false;
    const go = (n) => {
      if (hit) return;
      if (ts.isCallExpression(n) && switchesOff(n)) hit = true;
      else ts.forEachChild(n, go);
    };
    go(fn.body);
    offMemo.set(fn, hit);
    return hit;
  };

  /** What a plain `useFakeTimers(opts)` fakes; options it cannot read fake nothing. */
  function fakedBy(call) {
    const opts = call.arguments[0] && resolveConst(call.arguments[0]);
    if (!opts) return new Set(VI_FAKES);
    if (!ts.isObjectLiteralExpression(opts)) return new Set();
    const key = (p) =>
      p.name && (ts.isIdentifier(p.name) || ts.isStringLiteralLike(p.name)) ? p.name.text : '';
    if (opts.properties.some((p) => !ts.isPropertyAssignment(p) || !key(p))) return new Set();
    const prop = (name) => opts.properties.find((p) => key(p) === name);
    const advance = prop('shouldAdvanceTime');
    if (advance && strip(advance.initializer).kind !== ts.SyntaxKind.FalseKeyword) return new Set();
    const list = prop('toFake');
    if (!list) return new Set(VI_FAKES);
    const items = resolveConst(list.initializer);
    return ts.isArrayLiteralExpression(items) && items.elements.every(ts.isStringLiteralLike)
      ? new Set(items.elements.map((x) => x.text))
      : new Set();
  }

  /**
   * `call` runs whenever `to` (an ancestor) runs: only statements and a `try` block between, and
   * `to` a block or function, not a branch (`if`, `try`) the node sits in another arm of.
   */
  function always(call, to) {
    if (!(ts.isBlock(to) || ts.isSourceFile(to) || isFn(to))) return false;
    for (let p = call.parent, c = call; p && p !== to; c = p, p = p.parent) {
      if (ts.isTryStatement(p) && c !== p.catchClause) continue;
      if (
        ts.isExpressionStatement(p) ||
        ts.isBlock(p) ||
        ts.isAwaitExpression(p) ||
        ts.isParenthesizedExpression(p)
      )
        continue;
      return false;
    }
    return true;
  }

  const eventsMemo = new Map();
  /** Timer switches of a scope: `{ call, phase: 'all'|'each'|'after'|'body', on }`, in order. */
  function eventsOf(scope) {
    if (eventsMemo.has(scope)) return eventsMemo.get(scope);
    const out = [];
    const collect = (root, phase, hook) => {
      const go = (n) => {
        if (isTestCallback(n)) return;
        if (ts.isCallExpression(n)) {
          const name = calleeOf(n);
          if (!hook && HOOK.test(name)) {
            const p = /^before/.test(name) ? (name === 'beforeAll' ? 'all' : 'each') : 'after';
            for (const a of n.arguments) if (isFn(strip(a))) collect(strip(a), p, strip(a));
            return;
          }
          if (switchesOff(n)) out.push({ call: n, phase, on: false });
          else if (switchesOn(n) && (!hook || always(n, hook)))
            out.push({ call: n, phase, on: true });
        }
        ts.forEachChild(n, go);
      };
      ts.forEachChild(root, go);
    };
    collect(scope, 'body', null);
    eventsMemo.set(scope, out);
    return out;
  }

  /** What is fake where `node` runs (`setTimeout`, `Date`, `performance` …). */
  function fakeAt(node) {
    if (inPage(node)) return new Set();
    const scopes = [];
    for (let p = node.parent; p; p = p.parent)
      if (ts.isSourceFile(p)) scopes.unshift(p);
      else if (isTestCallback(p)) scopes.unshift(p.body);
    const ancestors = new Set();
    for (let p = node.parent; p; p = p.parent) ancestors.add(p);
    const common = (call) => {
      let p = call.parent;
      while (p && !ancestors.has(p)) p = p.parent;
      return p;
    };
    let fake = new Set();
    let from = null; // 'all' | 'each' | 'outer' | 'own'
    let reset = false;
    scopes.forEach((scope, i) => {
      const events = eventsOf(scope);
      if (events.some((e) => e.phase === 'after' && !e.on)) reset = true;
      for (const phase of ['all', 'each', 'body'])
        for (const e of events) {
          if (e.phase !== phase) continue;
          if (phase === 'body' && e.call.end > node.pos) continue;
          if (!e.on) {
            fake = new Set();
            from = null;
          } else if (phase !== 'body' || always(e.call, common(e.call))) {
            fake = fakedBy(e.call);
            from = phase === 'body' ? (i === scopes.length - 1 ? 'own' : 'outer') : phase;
          }
        }
    });
    // An after-hook reset ends a switch that runs once (beforeAll, top level) after the first test.
    return reset && (from === 'all' || from === 'outer') ? new Set() : fake;
  }

  return { fakeAt };
}
