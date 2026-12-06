/**
 * Rules of `check:test-oracles` (see test-oracles.mjs) over one TypeScript program of test files
 * and the helpers they import.
 */
import ts from 'typescript';
import {
  chainRoot,
  createCore,
  enclosingFn,
  isAssignment,
  isFn,
  isLoop,
  norm,
  strip,
  walkBody,
} from './test-oracles-ast.mjs';
import {
  comparisons,
  createReadings,
  expectComparisons,
  negate,
} from './test-oracles-readings.mjs';

/**
 * A timer this short is a turn of the event loop, not a guess at another actor's progress.
 * Measured 2026-12-06 over 513 awaited timers: 0–1 ms 96 (Node's timer floor is 1 ms), 5–19 ms
 * 104 (stream `settle(5)` / IPC `tick()` helpers draining work already queued in the same loop),
 * then clusters at 20/50/300 ms waiting on workers, child processes and sockets.
 */
export const SLEEP_MIN_MS = 20;
/** Gating rules; `race` is reported, not gated (testing.md §Machine-dependent oracles). */
export const BLOCKING = ['sleep', 'reading', 'retry'];
export const RULES = [...BLOCKING, 'race'];

const TEST_FN = new Set(['it', 'test', 'describe', 'suite', 'bench']);
const ANY_OF = new Set(['toContain', 'toContainEqual']);
const TIMER_MODULES = /^(node:)?timers(\/promises)?$/;
/** Playwright calls that act on the page: polling them re-runs an action. */
const ACTIONS =
  /^(click|dblclick|fill|press|pressSequentially|type|check|uncheck|selectOption|setInputFiles|tap|dispatchEvent|dragTo|goto|reload|goBack|goForward|insertText)$/;

export function createAnalyzer(opts) {
  const core = createCore(opts);
  const { declOf, localDecl, importSource, fnOf, num, sfOf, exists } = core;
  const readings = createReadings(core);

  // ---- waits ----------------------------------------------------------------------------

  /** `setTimeout` of the host (global or node:timers), not a local function of that name. */
  function isHostTimer(callee) {
    const c = strip(callee);
    if (ts.isPropertyAccessExpression(c))
      return (
        c.name.text === 'setTimeout' &&
        ts.isIdentifier(c.expression) &&
        /^(globalThis|window|self|timers)$/.test(c.expression.text)
      );
    if (!ts.isIdentifier(c) || c.text !== 'setTimeout') return false;
    const d = localDecl(c);
    return !d || TIMER_MODULES.test(importSource(d) ?? '');
  }

  /**
   * `new Promise((r) => setTimeout(r, ms))` and kin: `{ delay, rejects }`, or null. A timer that
   * rejects is a hang guard, unless its rejection is turned into an outcome (`converted`).
   */
  function timerPromise(e) {
    if (!ts.isNewExpression(e) || !ts.isIdentifier(e.expression) || e.expression.text !== 'Promise')
      return null;
    const exec = e.arguments?.[0] && strip(e.arguments[0]);
    if (!exec || !isFn(exec)) return null;
    const settlers = exec.parameters.slice(0, 2).map((p) => (ts.isIdentifier(p.name) ? p : null));
    const settles = (n) => {
      let which = -1;
      const go = (x) => {
        if (which < 0 && ts.isIdentifier(x)) which = settlers.indexOf(declOf(x));
        if (which < 0) ts.forEachChild(x, go);
      };
      go(n);
      return which;
    };
    let found = null;
    const go = (n) => {
      if (found) return;
      if (ts.isCallExpression(n) && isHostTimer(n.expression) && n.arguments[0]) {
        const which = settles(n.arguments[0]);
        if (which >= 0)
          found = {
            delay: n.arguments[1] ?? ts.factory.createNumericLiteral(1),
            rejects: which === 1,
          };
      }
      ts.forEachChild(n, go);
    };
    go(exec.body);
    return found;
  }

  /**
   * A `catch` that goes on without looking at what was thrown: any rejection, the timer's
   * included, becomes the outcome. One that reads the error tells a guard's timeout apart.
   */
  function ignoresError(clause) {
    if (endsInThrow(clause.block)) return false;
    const v = clause.variableDeclaration;
    if (!v) return true;
    let used = false;
    const go = (n) => {
      if (!used && ts.isIdentifier(n) && declOf(n) === v) used = true;
      if (!used) ts.forEachChild(n, go);
    };
    go(clause.block);
    return !used;
  }

  /** A rejection between `node` and `top` turned into a value: `.catch`, `then(_, f)`, `allSettled`, a `catch` that ignores it. */
  function converted(node, top) {
    for (let p = node.parent; p; p = p.parent) {
      if (ts.isCallExpression(p) && ts.isPropertyAccessExpression(p.expression)) {
        const m = p.expression.name.text;
        if (m === 'catch' || (m === 'then' && p.arguments.length > 1) || m === 'allSettled')
          return true;
      }
      if (ts.isTryStatement(p) && p.catchClause && ignoresError(p.catchClause)) return true;
      if (p === top || isFn(p)) {
        if (p === top) continue;
        return false;
      }
    }
    return false;
  }

  /** `setTimeout(ms)` / `scheduler.wait(ms)` of node:timers/promises, `x.waitForTimeout(ms)`. */
  function promiseTimerDelay(call) {
    const c = strip(call.expression);
    if (ts.isPropertyAccessExpression(c) && c.name.text === 'waitForTimeout')
      return call.arguments[0] ?? null;
    const id = ts.isIdentifier(c)
      ? c
      : ts.isPropertyAccessExpression(c)
        ? strip(c.expression)
        : null;
    const d = id && ts.isIdentifier(id) ? localDecl(id) : null;
    if (!d || !/^(node:)?timers\/promises$/.test(importSource(d) ?? '')) return null;
    const name = ts.isIdentifier(c)
      ? ts.isImportSpecifier(d)
        ? (d.propertyName ?? d.name).text
        : ''
      : c.name.text;
    if (name === 'setTimeout') return call.arguments[0] ?? ts.factory.createNumericLiteral(1);
    if (name === 'wait') return call.arguments[0] ?? null;
    return null;
  }

  const delayMemo = new Map();
  /** A function that waits a fixed time when awaited: its wait (delay in its own terms) or null. */
  function delayOf(fn) {
    if (delayMemo.has(fn)) return delayMemo.get(fn);
    delayMemo.set(fn, null);
    let found = null;
    const consider = (expr) => {
      for (const w of waitsIn(expr)) if (!found && !inPollLoop(w.node, fn)) found = w;
    };
    if (!ts.isBlock(fn.body)) consider(fn.body);
    else
      walkBody(fn.body, (n) => {
        if (found) return false;
        if (ts.isReturnStatement(n) && n.expression) consider(n.expression);
        if (ts.isAwaitExpression(n)) consider(n.expression);
      });
    delayMemo.set(fn, found);
    return found;
  }

  /**
   * Timed waits in `expr` (not in nested functions): `{ node, delayExpr, ms, via }`, `ms`
   * undefined when unknown. A helper's delay is computed with the call's arguments bound.
   */
  function waitsIn(expr, params) {
    const out = [];
    const visit = (n) => {
      if (ts.isNewExpression(n)) {
        const t = timerPromise(n);
        if (t && (!t.rejects || converted(n, expr)))
          out.push({ node: n, delayExpr: t.delay, ms: num(t.delay, params) });
      }
      if (ts.isCallExpression(n)) {
        const d = promiseTimerDelay(n);
        const fn = d ? null : fnOf(n.expression);
        const inner = fn && delayOf(fn);
        if (d) out.push({ node: n, delayExpr: d, ms: num(d, params) });
        else if (inner) {
          const bound = new Map(params ?? []);
          fn.parameters.forEach((p, i) => {
            const arg = n.arguments[i];
            const v = arg ? num(arg, params) : p.initializer ? num(p.initializer) : undefined;
            if (v !== undefined) bound.set(p, v);
          });
          const ms = num(inner.delayExpr, bound);
          out.push({ node: n, delayExpr: inner.delayExpr, ms, via: fn });
        }
      }
      if (n !== expr && isFn(n)) return;
      ts.forEachChild(n, visit);
    };
    visit(expr);
    return out;
  }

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

  /** Counters of a `for`: declared in its initializer. */
  function counters(loop) {
    const out = new Set();
    if (
      ts.isForStatement(loop) &&
      loop.initializer &&
      ts.isVariableDeclarationList(loop.initializer)
    )
      for (const d of loop.initializer.declarations) out.add(d);
    return out;
  }

  /** Whether a test reads more than the loop's counters, constants and the clock. */
  function testsWorld(expr, own) {
    let hit = false;
    const go = (n) => {
      if (hit) return;
      if (ts.isExpression(n) && readings.operandKind(n) === 'stamp') return;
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
        exitTests(p).some((t) => testsWorld(t, counters(p)))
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
    return tests.some(onClock) && !tests.some((t) => testsWorld(t, counters(loop)));
  }

  // ---- retries --------------------------------------------------------------------------

  function endsFlow(s) {
    if (ts.isThrowStatement(s) || ts.isReturnStatement(s) || ts.isBreakStatement(s)) return true;
    if (ts.isBlock(s)) return s.statements.length > 0 && endsFlow(s.statements.at(-1));
    if (ts.isIfStatement(s))
      return !!s.elseStatement && endsFlow(s.thenStatement) && endsFlow(s.elseStatement);
    return false;
  }

  /**
   * A loop re-running the same attempt: a `try` whose `catch` falls through to the next iteration
   * and whose block reads nothing the loop changes outside it (not the next item, not a bisection).
   */
  function retryLoop(loop) {
    if (ts.isForOfStatement(loop)) return false;
    const tries = [];
    walkBody(loop.statement, (n) => {
      if (isLoop(n)) return false;
      if (ts.isTryStatement(n) && n.catchClause && !endsFlow(n.catchClause.block)) tries.push(n);
    });
    return tries.some((t) => !readsAny(t.tryBlock, varyingIn(loop, t)));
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

  function readsAny(node, decls) {
    let hit = false;
    const go = (n) => {
      if (!hit && ts.isIdentifier(n) && decls.has(declOf(n))) hit = true;
      if (!hit) ts.forEachChild(n, go);
    };
    go(node);
    return hit;
  }

  /** `fn` calls itself from its own `catch` or from a `.catch(…)` handler. */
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
      if (
        ts.isCallExpression(n) &&
        ts.isPropertyAccessExpression(n.expression) &&
        n.expression.name.text === 'catch'
      ) {
        const handler = n.arguments[0] && strip(n.arguments[0]);
        if (handler && isFn(handler)) callsFn(handler.body);
      }
      if (isFn(n)) return;
      ts.forEachChild(n, go);
    };
    if (fn.body) go(fn.body);
    return hit;
  }

  /** A callback that acts on the page (`click`, `fill`, `goto` …). */
  function acts(fn) {
    let hit = false;
    const check = (n) => {
      if (
        ts.isCallExpression(n) &&
        ts.isPropertyAccessExpression(n.expression) &&
        ACTIONS.test(n.expression.name.text)
      )
        hit = true;
    };
    if (ts.isBlock(fn.body)) walkBody(fn.body, check);
    else {
      check(fn.body);
      walkBody(fn.body, check);
    }
    return hit;
  }

  // ---- expect -----------------------------------------------------------------------------

  /** `{ subject, matcher, args, not, poll }` of a matcher call, or null. */
  function expectChain(call) {
    if (!ts.isPropertyAccessExpression(call.expression)) return null;
    const matcher = call.expression.name.text;
    let x = strip(call.expression.expression);
    let not = false;
    while (ts.isPropertyAccessExpression(x) && /^(not|resolves|rejects)$/.test(x.name.text)) {
      if (x.name.text === 'not') not = !not;
      x = strip(x.expression);
    }
    if (!ts.isCallExpression(x) || x.arguments.length === 0) return null;
    const head = strip(x.expression);
    const name = ts.isIdentifier(head)
      ? head.text
      : ts.isPropertyAccessExpression(head) && ts.isIdentifier(head.expression)
        ? `${head.expression.text}.${head.name.text}`
        : '';
    if (!/^expect(\.(soft|poll))?$/.test(name)) return null;
    return {
      subject: x.arguments[0],
      matcher,
      args: [...call.arguments],
      not,
      poll: name === 'expect.poll',
    };
  }

  function literalList(e) {
    const x = strip(e);
    if (ts.isArrayLiteralExpression(x)) return x;
    if (!ts.isIdentifier(x)) return null;
    const d = declOf(x);
    const init = d && ts.isVariableDeclaration(d) && d.initializer && strip(d.initializer);
    return init &&
      ts.isArrayLiteralExpression(init) &&
      init.elements.length > 1 &&
      ts.getCombinedNodeFlags(d) & ts.NodeFlags.Const
      ? init
      : null;
  }

  const LITERAL_KINDS = new Set([
    ts.SyntaxKind.TrueKeyword,
    ts.SyntaxKind.FalseKeyword,
    ts.SyntaxKind.NullKeyword,
  ]);
  const isLiteral = (e) => {
    const x = strip(e);
    return (
      ts.isStringLiteralLike(x) ||
      ts.isNumericLiteral(x) ||
      LITERAL_KINDS.has(x.kind) ||
      (ts.isIdentifier(x) && x.text === 'undefined')
    );
  };

  /** The value an any-of assertion accepts several outcomes for, or null. */
  function anyOfValue(chain) {
    const s = strip(chain.subject);
    if (chain.not) return null;
    if (ANY_OF.has(chain.matcher) && literalList(s)) return chain.args[0] ?? null;
    if (chain.matcher === 'toBeOneOf') return s;
    const truthy =
      chain.matcher === 'toBeTruthy' ||
      (['toBe', 'toEqual'].includes(chain.matcher) &&
        strip(chain.args[0])?.kind === ts.SyntaxKind.TrueKeyword);
    if (!truthy) return null;
    if (ts.isCallExpression(s) && ts.isPropertyAccessExpression(s.expression)) {
      const obj = strip(s.expression.expression);
      const m = s.expression.name.text;
      if (m === 'includes' && literalList(obj)) return s.arguments[0] ?? null;
      if (
        m === 'has' &&
        ts.isNewExpression(obj) &&
        obj.arguments?.[0] &&
        literalList(obj.arguments[0])
      )
        return s.arguments[0] ?? null;
    }
    const eqs = comparisons(s);
    if (eqs.length < 2 || !eqs.every((p) => p.op === '==')) return null;
    const value = [eqs[0].a, eqs[0].b].find((x) => !isLiteral(x));
    const key = value && norm(value);
    const sameValue = eqs.every(
      (p) => [p.a, p.b].some((x) => norm(x) === key) && [p.a, p.b].some(isLiteral),
    );
    return key && sameValue ? value : null;
  }

  // ---- scan -------------------------------------------------------------------------------

  /** Comments of the statement holding `node`: leading, and trailing on its own lines. */
  function annotationOf(node) {
    let stmt = node;
    while (stmt.parent && !ts.isBlock(stmt.parent) && !ts.isSourceFile(stmt.parent))
      stmt = stmt.parent;
    const sf = node.getSourceFile();
    const lead = (ts.getLeadingCommentRanges(sf.text, stmt.pos) ?? []).map((r) =>
      sf.text.slice(r.pos, r.end),
    );
    const starts = sf.getLineStarts();
    const from = starts[sf.getLineAndCharacterOfPosition(stmt.getStart()).line];
    const to = starts[sf.getLineAndCharacterOfPosition(stmt.getEnd()).line + 1] ?? sf.text.length;
    const own = sf.text.slice(from, to);
    return [...lead, ...(own.match(/\/\/.*$/gm) ?? [])].join('\n');
  }

  /** `describe › it` titles around `node` ('' at module level). */
  function titleOf(node) {
    const parts = [];
    for (let p = node.parent; p; p = p.parent) {
      if (!ts.isCallExpression(p) || !TEST_FN.has(chainRoot(p.expression) ?? '')) continue;
      const a = p.arguments[0] && strip(p.arguments[0]);
      if (a) parts.unshift(ts.isStringLiteralLike(a) ? a.text : norm(a));
    }
    return parts.join(' › ');
  }

  /** A helper's own wait on its parameter is reported where it is called. */
  function waitsOnOwnParam(expr, fn) {
    let hit = false;
    const go = (n) => {
      if (!hit && ts.isIdentifier(n)) {
        const d = declOf(n);
        if (d && ts.isParameter(d) && d.parent === fn) hit = true;
      }
      if (!hit) ts.forEachChild(n, go);
    };
    go(expr);
    return hit;
  }

  const endsInThrow = (s) => {
    const last = ts.isBlock(s) ? s.statements.at(-1) : s;
    return !!last && ts.isThrowStatement(last);
  };
  const loopHead = (n) =>
    ts.isDoStatement(n)
      ? `do … while (${norm(n.expression)})`
      : n
          .getText()
          .slice(0, n.statement.getStart() - n.getStart())
          .replace(/\s+/g, ' ')
          .trim();
  const fnName = (fn) =>
    fn.name?.getText() ??
    (ts.isVariableDeclaration(fn.parent) ? fn.parent.name.getText() : '<anonymous>');

  /** Findings of one file: `{ rule, file, line, test, text, detail }`. */
  function scanFile(rel) {
    const sf = sfOf(rel);
    if (!sf) return [];
    const out = [];
    const add = (rule, node, detail, text = norm(node)) =>
      out.push({
        rule,
        file: rel,
        line: sf.getLineAndCharacterOfPosition(node.getStart()).line + 1,
        test: titleOf(node),
        text,
        detail,
      });

    const sleeps = (n) => {
      const fn = enclosingFn(n);
      for (const w of waitsIn(n.expression)) {
        if (w.ms !== undefined && w.ms < SLEEP_MIN_MS) continue;
        if (fn && inPollLoop(w.node, fn)) continue;
        const own = w.via ? w.node : w.delayExpr;
        if (fn && w.ms === undefined && delayOf(fn) && waitsOnOwnParam(own, fn)) continue;
        const ms = w.ms === undefined ? '?' : String(w.ms);
        add('sleep', n, `waits ${ms} ms`, `${norm(n)} ⟨${ms} ms⟩`);
      }
    };

    const expects = (chain, call) => {
      if (chain.matcher === 'toPass')
        add('retry', call, '`toPass` re-runs its block until it passes');
      const subject = strip(chain.subject);
      if (chain.poll && isFn(subject) && acts(subject))
        add('retry', call, 'a polled callback acts on the page');
      for (const why of readings.physicalProblems(expectComparisons(chain), annotationOf(call)))
        add('reading', call, why);
      const value = anyOfValue(chain);
      if (!value || isLiteral(value)) return;
      const note = /invariant:\s*\S.*?parity:\s*([^\s),;]+)/s.exec(annotationOf(call));
      if (note && exists(note[1].split(':')[0])) return;
      add(
        'race',
        call,
        note
          ? `parity reference ${note[1]} is not a repo path`
          : 'any-of outcomes with no `// invariant: … parity: <path>`',
      );
    };

    const retryOption = (call) => {
      if (!TEST_FN.has(chainRoot(call.expression) ?? '')) return;
      for (const a of call.arguments) {
        const o = strip(a);
        if (!ts.isObjectLiteralExpression(o)) continue;
        for (const p of o.properties)
          if (
            ts.isPropertyAssignment(p) &&
            /^(retry|retries)$/.test(p.name.getText()) &&
            num(p.initializer) !== 0
          )
            add('retry', p, 'per-test retry setting');
      }
    };

    const visit = (n) => {
      if (ts.isAwaitExpression(n)) sleeps(n);
      if (isLoop(n) && clockLoop(n))
        add('sleep', n, 'a loop waits on the clock alone', `${loopHead(n)} {…}`);
      if (isLoop(n) && retryLoop(n))
        add('retry', n, 'a loop re-runs a failed attempt', `${loopHead(n)} {…catch…}`);
      if (isFn(n) && retriesItself(n))
        add('retry', n, 'a function re-calls itself after a failure', `${fnName(n)}(…) ↺`);
      if (ts.isCallExpression(n)) {
        retryOption(n);
        const chain = expectChain(n);
        if (chain) expects(chain, n);
      }
      if (ts.isIfStatement(n) && endsInThrow(n.thenStatement)) {
        const pairs = comparisons(n.expression).map((p) => ({ ...p, op: negate(p.op) }));
        for (const why of readings.physicalProblems(pairs, annotationOf(n)))
          add('reading', n, why, `if (${norm(n.expression)}) throw`);
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
    return out;
  }

  return { scanFile, program: core.program };
}
