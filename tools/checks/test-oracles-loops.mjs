/**
 * Loops and retries of `check:test-oracles`: a poll (a wait in a loop that re-tests the world),
 * a sleep spun on the clock, a retry (a loop or function re-running a failed attempt, a polled
 * callback that acts).
 */
import ts from 'typescript';
import { isAssignment, isFn, isLoop, strip, walkBody } from './test-oracles-ast.mjs';

/** Playwright calls that act on the page: polling them re-runs an action. */
const ACTIONS =
  /^(click|dblclick|fill|press|pressSequentially|type|check|uncheck|selectOption|setInputFiles|tap|dispatchEvent|dragTo|goto|reload|goBack|goForward|insertText)$/;

/** `a.b` or `a['b']`: a property path, compared as text. */
const isMember = (n) =>
  ts.isPropertyAccessExpression(n) ||
  (ts.isElementAccessExpression(n) && ts.isStringLiteralLike(n.argumentExpression));

/** `a.b` and `a['b']` alike as `a.b`; null for anything else. */
const pathOf = (n) => {
  const x = strip(n);
  if (ts.isIdentifier(x) || x.kind === ts.SyntaxKind.ThisKeyword) return x.getText();
  if (!isMember(x)) return null;
  const head = pathOf(x.expression);
  const name = ts.isPropertyAccessExpression(x) ? x.name.text : x.argumentExpression.text;
  return head && `${head}.${name}`;
};

export function createLoops(core, readings) {
  const { declOf, fnOf, num, resolveConst } = core;

  /** Exit tests of a loop: its condition and the conditions of `if`s that leave it. */
  function exitTests(loop) {
    const tests = [];
    if (ts.isForStatement(loop) && loop.condition) tests.push(loop.condition);
    if (ts.isWhileStatement(loop) || ts.isDoStatement(loop)) tests.push(loop.expression);
    walkBody(loop.statement, (n) => {
      if (isLoop(n)) return false;
      if (ts.isIfStatement(n) && leaves(n.thenStatement)) tests.push(n.expression);
    });
    return tests;
  }

  function leaves(stmt) {
    let hit = false;
    const go = (n) => {
      if (hit || isFn(n) || isLoop(n)) return;
      if (ts.isBreakStatement(n) || ts.isReturnStatement(n) || ts.isThrowStatement(n)) hit = true;
      ts.forEachChild(n, go);
    };
    go(stmt);
    return hit;
  }

  /** `for (const attempt of [1, 2, 3])`: a counted loop spelled as a list. */
  const countedForOf = (loop) => {
    if (!ts.isForOfStatement(loop)) return false;
    const x = resolveConst(loop.expression);
    return ts.isArrayLiteralExpression(x) && x.elements.every((e) => num(e) !== undefined);
  };

  /** Counters of a `for` (declared in its initializer) or of a counted `for…of`. */
  function counters(loop) {
    const out = new Set();
    if (
      (ts.isForStatement(loop) || countedForOf(loop)) &&
      loop.initializer &&
      ts.isVariableDeclarationList(loop.initializer)
    )
      for (const d of loop.initializer.declarations) out.add(d);
    return out;
  }

  /**
   * What a loop drives itself: its counters, and outer variables or properties its own body (not
   * a callback in it) writes only constants to (`once = false`, `state.phase = 'done'`), not
   * values read from the world (`done = await check()`). Declarations, and property paths as text.
   */
  function ownState(loop) {
    const own = counters(loop);
    const writes = new Map();
    const note = (target, constant) => {
      const t = strip(target);
      const key = ts.isIdentifier(t) ? declOf(t) : pathOf(t);
      if (key) writes.set(key, (writes.get(key) ?? true) && constant);
    };
    const constant = (e) => {
      const x = resolveConst(e);
      return (
        num(x) !== undefined ||
        ts.isStringLiteralLike(x) ||
        x.kind === ts.SyntaxKind.TrueKeyword ||
        x.kind === ts.SyntaxKind.FalseKeyword ||
        x.kind === ts.SyntaxKind.NullKeyword
      );
    };
    const go = (n) => {
      if (isFn(n)) return;
      if (isAssignment(n)) note(n.left, constant(n.right));
      if (
        (ts.isPrefixUnaryExpression(n) || ts.isPostfixUnaryExpression(n)) &&
        (n.operator === ts.SyntaxKind.PlusPlusToken || n.operator === ts.SyntaxKind.MinusMinusToken)
      )
        note(n.operand, true);
      ts.forEachChild(n, go);
    };
    ts.forEachChild(loop, go);
    const inside = (d) => typeof d !== 'string' && d.pos >= loop.pos && d.end <= loop.end;
    for (const [k, c] of writes) if (c && !inside(k)) own.add(k);
    return own;
  }

  /** Whether a test reads more than the loop's counters, constants and the clock. */
  function testsWorld(expr, own) {
    let hit = false;
    const go = (n) => {
      if (hit) return;
      if (ts.isExpression(n) && readings.operandKind(n) === 'stamp') return;
      if (isMember(n) && own.has(pathOf(n))) return;
      if (ts.isCallExpression(n) || ts.isAwaitExpression(n) || ts.isPropertyAccessExpression(n))
        hit = true;
      else if (ts.isIdentifier(n)) {
        const d = declOf(n);
        if (!d || !(own.has(d) || num(n) !== undefined)) hit = true;
      }
      if (!hit) ts.forEachChild(n, go);
    };
    go(expr);
    return hit;
  }

  /** A wait in a loop that re-tests the world is a poll interval: the condition decides. */
  function inPollLoop(node, fn) {
    for (let p = node.parent; p && p !== fn; p = p.parent)
      if (
        isLoop(p) &&
        !ts.isForOfStatement(p) &&
        exitTests(p).some((t) => testsWorld(t, ownState(p)))
      )
        return true;
    return false;
  }

  /** A loop that exits on the clock and nothing else: a sleep, spun or sliced. */
  function clockLoop(loop) {
    if (ts.isForOfStatement(loop)) return false;
    const tests = exitTests(loop);
    const onClock = (t) => {
      let stamp = false;
      const go = (n) => {
        if (stamp) return;
        if (ts.isExpression(n) && readings.operandKind(n) === 'stamp') stamp = true;
        else ts.forEachChild(n, go);
      };
      go(t);
      return stamp;
    };
    return tests.some(onClock) && !tests.some((t) => testsWorld(t, ownState(loop)));
  }

  function endsFlow(s) {
    if (ts.isThrowStatement(s) || ts.isReturnStatement(s) || ts.isBreakStatement(s)) return true;
    if (ts.isBlock(s)) return s.statements.length > 0 && endsFlow(s.statements.at(-1));
    if (ts.isIfStatement(s))
      return !!s.elseStatement && endsFlow(s.thenStatement) && endsFlow(s.elseStatement);
    return false;
  }

  /**
   * The `try` block's success ends the loop: it (or a statement after the `try`, reached only on
   * success when the `catch` continues) breaks/returns, or it sets what the loop tests.
   */
  function successExits(loop, t) {
    let hit = false;
    const go = (n) => {
      if (hit || isFn(n) || isLoop(n)) return;
      if (ts.isBreakStatement(n) || ts.isReturnStatement(n)) hit = true;
      ts.forEachChild(n, go);
    };
    go(t.tryBlock);
    const block = t.parent;
    if (ts.isBlock(block))
      for (const st of block.statements.slice(block.statements.indexOf(t) + 1))
        if (!ts.isIfStatement(st)) go(st);
    if (hit) return true;
    const set = new Set();
    walkBody(t.tryBlock, (n) => {
      const x = isAssignment(n) ? strip(n.left) : null;
      if (x && ts.isIdentifier(x) && declOf(x)) set.add(declOf(x));
      if (x && isMember(x)) set.add(pathOf(x));
    });
    return exitTests(loop).some((e) => readsAny(e, set));
  }

  /**
   * A loop re-running the same attempt: a `try` whose `catch` falls through to the next iteration
   * and whose block reads nothing the loop changes outside it (not the next item, not a
   * bisection). One that stops at the first success is a retry whatever attempt number it passes.
   */
  function retryLoop(loop) {
    if (ts.isForOfStatement(loop) && !countedForOf(loop)) return false;
    const tries = [];
    const swallows = [];
    walkBody(loop.statement, (n) => {
      if (isLoop(n)) return false;
      if (ts.isTryStatement(n) && n.catchClause && !endsFlow(n.catchClause.block)) tries.push(n);
      if (swallowed(n)) swallows.push(n);
    });
    const same = (attempt, except, counted) => {
      const varying = varyingIn(loop, except);
      if (counted) for (const c of attemptCounters(loop)) varying.delete(c);
      return !readsAny(attempt, varying);
    };
    // A swallowed failure's exit may be the failure itself (fill until refused): only an attempt
    // that reads no counter is the same one again.
    return (
      tries.some((t) => successExits(loop, t) && same(t.tryBlock, t, true)) ||
      swallows.some((c) => exitsAfter(loop, c) && same(c.expression.expression, c, false))
    );
  }

  /** `x.catch(h)` / `x.then(ok, h)` turning a failure of `x` into a value (`h` does not rethrow). */
  function swallowed(n) {
    if (!ts.isCallExpression(n) || !ts.isPropertyAccessExpression(n.expression)) return false;
    const m = n.expression.name.text;
    const h = m === 'catch' ? n.arguments[0] : m === 'then' ? n.arguments[1] : null;
    const f = h && strip(h);
    const last = f && isFn(f) && ts.isBlock(f.body) ? f.body.statements.at(-1) : null;
    return !!h && !(last && ts.isThrowStatement(last));
  }

  /** The loop can leave after `node` (a `break`/`return` later in its body). */
  function exitsAfter(loop, node) {
    let hit = false;
    walkBody(loop.statement, (n) => {
      if (hit || isLoop(n)) return false;
      if ((ts.isBreakStatement(n) || ts.isReturnStatement(n)) && n.pos >= node.end) hit = true;
    });
    return hit;
  }

  /** Counters that only count (`i++`, `i += 1`, a literal list), not walk (`dir = dirname(dir)`). */
  function attemptCounters(loop) {
    const out = counters(loop);
    if (!ts.isForStatement(loop) || !loop.incrementor) return out;
    const counts = (e) => {
      const x = strip(e);
      if (ts.isPrefixUnaryExpression(x) || ts.isPostfixUnaryExpression(x)) return true;
      if (ts.isBinaryExpression(x) && x.operatorToken.kind === ts.SyntaxKind.CommaToken)
        return counts(x.left) && counts(x.right);
      return (
        ts.isBinaryExpression(x) &&
        (x.operatorToken.kind === ts.SyntaxKind.PlusEqualsToken ||
          x.operatorToken.kind === ts.SyntaxKind.MinusEqualsToken) &&
        num(x.right) !== undefined
      );
    };
    return counts(loop.incrementor) ? out : new Set();
  }

  /** What a loop (re)binds or writes outside `except`: its counters and per-item values. */
  function varyingIn(loop, except) {
    const out = counters(loop);
    const target = (x) => {
      let r = strip(x);
      while (ts.isPropertyAccessExpression(r) || ts.isElementAccessExpression(r))
        r = strip(r.expression);
      const d = ts.isIdentifier(r) ? declOf(r) : null;
      if (d) out.add(d);
    };
    const go = (n) => {
      if (n === except) return;
      if (ts.isVariableDeclaration(n)) {
        out.add(n);
        if (!ts.isIdentifier(n.name))
          for (const el of n.name.elements) if (ts.isBindingElement(el)) out.add(el);
      }
      if (isAssignment(n)) target(n.left);
      if (
        (ts.isPrefixUnaryExpression(n) || ts.isPostfixUnaryExpression(n)) &&
        (n.operator === ts.SyntaxKind.PlusPlusToken || n.operator === ts.SyntaxKind.MinusMinusToken)
      )
        target(n.operand);
      if (
        ts.isCallExpression(n) &&
        ts.isPropertyAccessExpression(n.expression) &&
        /^(shift|pop|splice|next)$/.test(n.expression.name.text)
      )
        target(n.expression.expression);
      ts.forEachChild(n, go);
    };
    ts.forEachChild(loop, go);
    return out;
  }

  /** `node` reads one of `decls` (declarations, or property paths as text). */
  function readsAny(node, decls) {
    let hit = false;
    const go = (n) => {
      if (!hit && ts.isIdentifier(n) && decls.has(declOf(n))) hit = true;
      if (!hit && isMember(n) && decls.has(pathOf(n))) hit = true;
      if (!hit) ts.forEachChild(n, go);
    };
    go(node);
    return hit;
  }

  /** `fn` calls itself from its own `catch`, a `.catch(…)` or a `.then(_, onRejected)` handler. */
  function retriesItself(fn) {
    let hit = false;
    const callsFn = (body) => {
      const check = (x) => {
        if (ts.isCallExpression(x) && fnOf(x.expression) === fn) hit = true;
      };
      if (ts.isBlock(body)) walkBody(body, check);
      else {
        check(body);
        walkBody(body, check);
      }
    };
    const go = (n) => {
      if (hit) return;
      if (ts.isCatchClause(n)) callsFn(n.block);
      if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression)) {
        const m = n.expression.name.text;
        const arg = m === 'catch' ? n.arguments[0] : m === 'then' ? n.arguments[1] : null;
        const handler = arg && strip(arg);
        if (handler && isFn(handler)) callsFn(handler.body);
        else if (handler && fnOf(handler) === fn) hit = true; // `.catch(go)`
      }
      if (isFn(n)) return;
      ts.forEachChild(n, go);
    };
    if (fn.body) go(fn.body);
    return hit;
  }

  const actsMemo = new Map();
  /** A callback that acts on the page (`click`, `fill`, `goto` …), itself or through a helper. */
  function acts(fn) {
    if (actsMemo.has(fn)) return actsMemo.get(fn);
    actsMemo.set(fn, false);
    let hit = false;
    const check = (n) => {
      if (hit || !ts.isCallExpression(n)) return;
      if (ts.isPropertyAccessExpression(n.expression) && ACTIONS.test(n.expression.name.text))
        hit = true;
      const callee = fnOf(n.expression);
      if (callee && callee !== fn && acts(callee)) hit = true;
    };
    if (ts.isBlock(fn.body)) walkBody(fn.body, check);
    else {
      check(fn.body);
      walkBody(fn.body, check);
    }
    actsMemo.set(fn, hit);
    return hit;
  }

  return { inPollLoop, clockLoop, retryLoop, retriesItself, acts };
}
