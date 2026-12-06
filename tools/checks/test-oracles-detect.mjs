/**
 * Rules of `check:test-oracles` (see test-oracles.mjs) over one TypeScript program of test files
 * and the helpers they import.
 */
import { createHash } from 'node:crypto';
import ts from 'typescript';
import {
  calleeOf,
  createCore,
  enclosingFn,
  isFn,
  isLoop,
  norm,
  strip,
  walkBody,
} from './test-oracles-ast.mjs';
import { createFakeTimers } from './test-oracles-fake.mjs';
import { createLoops } from './test-oracles-loops.mjs';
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
export const BLOCKING = ['sleep', 'reading', 'retry', 'race'];
export const RULES = BLOCKING;
/** A parity reference names a test that runs the case (in Node and rifty). */
const PARITY_RE = /\.(?:test|spec)\.[cm]?[jt]sx?$/;

const ANY_OF = new Set(['toContain', 'toContainEqual']);
const TIMER_MODULES = /^(node:)?timers(\/promises)?$/;

export function createAnalyzer(opts) {
  const core = createCore(opts);
  const {
    declOf,
    localDecl,
    importSource,
    fnOf,
    isTestCall,
    num,
    sfOf,
    exists,
    fileOf,
    memberOf,
    resolveConst,
    writesOf,
  } = core;
  // Test and support files: code the oracle is written in. The rest is the code under test.
  const scanned = new Set(opts.scanned ?? opts.files);
  const readings = createReadings(core);
  const { inPollLoop, clockLoop, retryLoop, retriesItself, acts } = createLoops(core, readings);
  const { fakeAt } = createFakeTimers(core);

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
        const h = m === 'catch' ? p.arguments[0] : m === 'then' ? p.arguments[1] : null;
        const handler = h && strip(h);
        // `.catch((e) => { throw e; })` keeps the rejection a failure.
        const rethrows =
          handler && isFn(handler) && ts.isBlock(handler.body) && endsInThrow(handler.body);
        if ((h && !rethrows) || m === 'allSettled') return true;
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
  /** A function's waits when awaited, not known short (delays in its own terms); [] if none. */
  function delayOf(fn) {
    if (delayMemo.has(fn)) return delayMemo.get(fn);
    delayMemo.set(fn, []);
    if (fn.asteriskToken) return []; // a generator's call returns at once
    const found = [];
    const consider = (expr) => {
      for (const w of waitsIn(expr))
        if (!(w.ms < SLEEP_MIN_MS) && !inPollLoop(w.node, fn)) found.push(w);
    };
    if (!ts.isBlock(fn.body)) consider(fn.body);
    else
      walkBody(fn.body, (n) => {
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
    const held = new Set();
    // `sites`: where held consts were read: their context decides whether a rejection is accepted.
    const visit = (n, sites) => {
      // `const p = sleep(300); … await p`: the wait is where `p` is awaited.
      const callee = ts.isCallExpression(n.parent) && n.parent.expression === n;
      const member = ts.isPropertyAccessExpression(n.parent) && n.parent.name === n;
      if (ts.isIdentifier(n) && !callee && !member) {
        const d = declOf(n);
        const init = d && ts.isVariableDeclaration(d) && d.initializer && strip(d.initializer);
        // An initializer that awaits was reported there; a function is not a pending wait.
        if (init && !held.has(d) && !isFn(init) && !ts.isAwaitExpression(init)) {
          held.add(d);
          visit(init, [...sites, n]);
        }
      }
      if (ts.isNewExpression(n)) {
        const t = timerPromise(n);
        if (t && (!t.rejects || [n, ...sites].some((s) => converted(s, expr))))
          out.push({ node: n, delayExpr: t.delay, ms: num(t.delay, params), host: true });
      }
      if (ts.isCallExpression(n)) {
        const d = promiseTimerDelay(n);
        const fn = d ? null : fnOf(n.expression);
        const inner = fn ? delayOf(fn) : [];
        if (d) out.push({ node: n, delayExpr: d, ms: num(d, params) });
        else if (inner.length > 0) {
          const bound = new Map(params ?? []);
          fn.parameters.forEach((p, i) => {
            const arg = n.arguments[i];
            const v = arg ? num(arg, params) : p.initializer ? num(p.initializer) : undefined;
            if (v !== undefined) bound.set(p, v);
          });
          // A wait on the helper's own parameter is this call's argument, in the caller's terms.
          const here = (w) => {
            const x = strip(w.delayExpr);
            const i = ts.isIdentifier(x) ? fn.parameters.indexOf(declOf(x)) : -1;
            return i >= 0 && n.arguments[i] ? n.arguments[i] : null;
          };
          const waits = inner.map((w) => {
            const arg = here(w);
            const delayExpr = arg ?? w.delayExpr;
            return { w, delayExpr, ms: arg ? num(arg, params) : num(w.delayExpr, bound) };
          });
          // With this call's arguments: its first wait not short, else its first.
          const { w, delayExpr, ms } = waits.find((x) => !(x.ms < SLEEP_MIN_MS)) ?? waits[0];
          out.push({ node: n, delayExpr, ms, via: fn, host: w.host });
        }
      }
      if (n !== expr && isFn(n)) return;
      ts.forEachChild(n, (c) => visit(c, sites));
    };
    visit(expr, []);
    return out;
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

  /** A list of candidates: a literal, or a const holding one. */
  /** Candidates written as a list (a spread of a written list flattened), or null. */
  function candidates(e, depth = 0) {
    const x = resolveConst(e);
    if (!ts.isArrayLiteralExpression(x) || depth > 8) return null;
    const out = [];
    for (const el of x.elements) {
      if (!ts.isSpreadElement(el)) out.push(el);
      else {
        const inner = candidates(el.expression, depth + 1);
        if (!inner) return null; // a spread of anything else is collected data
        out.push(...inner);
      }
    }
    return out;
  }
  const literalList = (e) => (candidates(e)?.length ?? 0) > 1;

  const LITERAL_KINDS = new Set([
    ts.SyntaxKind.TrueKeyword,
    ts.SyntaxKind.FalseKeyword,
    ts.SyntaxKind.NullKeyword,
  ]);
  /** A literal, or an object/array literal of literals: a static value, not an outcome. */
  const isLiteral = (e) => {
    const x = resolveConst(e);
    if (ts.isObjectLiteralExpression(x))
      return x.properties.every((p) => ts.isPropertyAssignment(p) && isLiteral(p.initializer));
    if (ts.isArrayLiteralExpression(x)) return x.elements.every(isLiteral);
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
    if (chain.matcher === 'toBeOneOf') return literalList(chain.args[0]) ? s : null;
    const truthy =
      chain.matcher === 'toBeTruthy' ||
      (['toBe', 'toEqual'].includes(chain.matcher) &&
        strip(chain.args[0])?.kind === ts.SyntaxKind.TrueKeyword);
    if (!truthy) return null;
    const c = resolveConst(s);
    if (ts.isCallExpression(c) && ts.isPropertyAccessExpression(c.expression)) {
      const obj = resolveConst(c.expression.expression);
      const m = c.expression.name.text;
      if (m === 'includes' && literalList(obj)) return c.arguments[0] ?? null;
      if (
        m === 'has' &&
        ts.isNewExpression(obj) &&
        obj.arguments?.[0] &&
        literalList(obj.arguments[0])
      )
        return c.arguments[0] ?? null;
    }
    const eqs = comparisons(c, heldCondition);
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
      if (!ts.isCallExpression(p) || !isTestCall(p)) continue;
      const a = p.arguments[0] && strip(p.arguments[0]);
      // A hook's callback or `extend`'s fixtures are no title.
      if (a && !isFn(a) && !ts.isObjectLiteralExpression(a))
        parts.unshift(ts.isStringLiteralLike(a) ? a.text : norm(a));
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

  /**
   * `head {…} #hash`: a loop or function pinned by its whole canonical text and the constants it
   * reads, so editing its body or raising its bound makes a new key.
   */
  function fingerprint(head, node) {
    const hash = createHash('sha256')
      .update(`${norm(node)}|${constsOf(node).join(',')}`)
      .digest('hex')
      .slice(0, 8);
    return `${head} #${hash}`;
  }

  /** `NAME=value` of each named constant `node` reads: part of its key, so raising one is new. */
  function constsOf(node) {
    const out = [];
    const go = (n) => {
      const named =
        ts.isIdentifier(n) || (ts.isPropertyAccessExpression(n) && ts.isIdentifier(n.expression));
      // A product constant is the code under test, not the oracle (see `derivation`).
      const at =
        named &&
        (ts.isIdentifier(n)
          ? declOf(n)
          : (memberOf(n.expression, n.name.text) ?? declOf(n.expression)));
      const v = named && (!at || scanned.has(fileOf(at))) ? num(n) : undefined;
      if (v !== undefined && !out.includes(`${norm(n)}=${v}`)) out.push(`${norm(n)}=${v}`);
      if (v === undefined) ts.forEachChild(n, go);
    };
    go(node);
    return out;
  }
  /** What defines the value `d` names: its initializer (a destructured one's too), later writes, a helper. */
  function sourcesOf(d, id) {
    let decl = d;
    while (decl && ts.isBindingElement(decl)) decl = decl.parent.parent;
    // `for (const ms of times)`: each value comes from what the loop iterates.
    const list = decl?.parent?.parent;
    const iterated =
      decl &&
      ts.isVariableDeclaration(decl) &&
      list &&
      (ts.isForOfStatement(list) || ts.isForInStatement(list))
        ? list.expression
        : null;
    const init = (decl && ts.isVariableDeclaration(decl) && decl.initializer) || iterated;
    const fn = init || ts.isParameter(d) ? null : fnOf(id);
    // A parameter holds what its function's callers pass (and its default).
    const passed = ts.isParameter(d) ? [d.initializer, ...argumentsFor(d)] : [];
    return [init, fn, ...passed, ...writesOf(d)]
      .filter((s) => s && scanned.has(fileOf(s)))
      .map(strip);
  }

  let callsByName = null;
  /** Arguments passed for parameter `p` at the calls of its (named) function in scanned files. */
  function argumentsFor(p) {
    const fn = p.parent;
    const name =
      fn.name && ts.isIdentifier(fn.name)
        ? fn.name.text
        : ts.isVariableDeclaration(fn.parent) && ts.isIdentifier(fn.parent.name)
          ? fn.parent.name.text
          : null;
    if (!name) return [];
    if (!callsByName) {
      callsByName = new Map();
      for (const rel of scanned) {
        const go = (n) => {
          if (ts.isCallExpression(n)) {
            const c = strip(n.expression);
            const k = ts.isIdentifier(c)
              ? c.text
              : ts.isPropertyAccessExpression(c)
                ? c.name.text
                : '';
            if (k) {
              if (!callsByName.has(k)) callsByName.set(k, []);
              callsByName.get(k).push(n);
            }
          }
          ts.forEachChild(n, go);
        };
        const sf = sfOf(rel);
        if (sf) go(sf);
      }
    }
    const i = fn.parameters.indexOf(p);
    return (callsByName.get(name) ?? [])
      .filter((c) => fnOf(c.expression) === fn)
      .map((c) => c.arguments[i])
      .filter(Boolean);
  }

  /**
   * What `node`'s values derive from, `name=source`, transitively: initializers (destructured too),
   * later writes of any operator, to it or its properties, helpers' text and what their bodies
   * read. Test and support code only: a product helper or limit is what the test checks, edited
   * by product PRs.
   */
  function derivation(node) {
    const out = [];
    const seen = new Set();
    const follow = (name, s, inFn) => {
      out.push(`${name}=${norm(s)}`);
      if (isFn(s)) ts.forEachChild(s, (c) => go(c, true));
      else go(s, inFn);
    };
    const go = (n, inFn) => {
      if (ts.isIdentifier(n)) {
        const d = declOf(n);
        if (d && !seen.has(d)) {
          seen.add(d);
          for (const s of sourcesOf(d, n)) follow(n.text, s, inFn);
        }
      }
      // `timing.elapsed()`: a namespace import's member, by its own declaration.
      if (ts.isPropertyAccessExpression(n) && ts.isIdentifier(n.expression)) {
        const m = memberOf(n.expression, n.name.text);
        const s = m && (m.initializer ?? m);
        if (s && !seen.has(m) && scanned.has(fileOf(m))) {
          seen.add(m);
          follow(norm(n), strip(s), inFn);
        }
      }
      if (inFn || !isFn(n)) ts.forEachChild(n, (c) => go(c, inFn));
    };
    go(node, false);
    return out;
  }
  const derivedFrom = (node) => {
    const d = derivation(node);
    return d.length > 0
      ? ` #${createHash('sha256').update(d.join('|')).digest('hex').slice(0, 8)}`
      : '';
  };
  /**
   * The key of a verdict (a reading, an outcome list): its text, the constants it reads, and a hash
   * of what its values derive from, so weakening any of them is new.
   */
  const keyText = (text, node) => {
    const c = constsOf(node);
    const consts = c.length > 0 ? ` [${c.join(', ')}]` : '';
    return `${text}${consts}${derivedFrom(node)}`;
  };

  /** What a `const` named by `id` holds (a condition, an options object), or null. */
  const heldCondition = (id) => {
    const r = resolveConst(id);
    return r === strip(id) ? null : r;
  };

  /** A clock loop under fake timers covering every clock it reads. */
  const fakeLoop = (loop) => {
    const fake = fakeAt(loop);
    const clocks = fake.size > 0 ? readings.clocks(loop) : new Set();
    return clocks.size > 0 && [...clocks].every((c) => fake.has(c));
  };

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
      const fakeTimers = fakeAt(n).has('setTimeout');
      const fn = enclosingFn(n);
      for (const w of waitsIn(n.expression)) {
        if (fakeTimers && w.host) continue;
        if (w.ms !== undefined && w.ms < SLEEP_MIN_MS) continue;
        if (fn && inPollLoop(w.node, fn)) continue;
        const own = w.via ? w.node : w.delayExpr;
        if (fn && w.ms === undefined && delayOf(fn).length > 0 && waitsOnOwnParam(own, fn))
          continue;
        const ms = w.ms === undefined ? '?' : String(w.ms);
        // An unknown delay is keyed by what it derives from: raising it is new.
        const from = ms === '?' ? derivedFrom(w.delayExpr) : '';
        add('sleep', n, `waits ${ms} ms`, `${norm(n)} ⟨${ms} ms⟩${from}`);
      }
    };

    const expects = (chain, call) => {
      if (chain.matcher === 'toPass')
        add('retry', call, '`toPass` re-runs its block until it passes');
      const subject = strip(chain.subject);
      const polled = isFn(subject) ? subject : fnOf(subject);
      if (chain.poll && polled && acts(polled))
        add('retry', call, 'a polled callback acts on the page');
      const pairs = expectComparisons(chain, heldCondition);
      const opts = { fake: fakeAt(call) };
      for (const why of readings.physicalProblems(pairs, annotationOf(call), opts))
        add('reading', call, why, keyText(norm(call), call));
      const value = anyOfValue(chain);
      if (!value || isLiteral(value)) return;
      const note = /invariant:\s*\S.*?parity:\s*([^\s),;]+)/s.exec(annotationOf(call));
      const ref = note?.[1].split(':')[0];
      if (ref && ref !== rel && PARITY_RE.test(ref) && exists(ref)) return;
      add(
        'race',
        call,
        note
          ? `parity reference ${note[1]} is not a test file in the repo`
          : 'any-of outcomes with no `// invariant: … parity: <test file>`',
        keyText(norm(call), call),
      );
    };

    const retryOption = (call) => {
      if (!isTestCall(call)) return;
      for (const a of call.arguments) {
        let o = strip(a);
        if (ts.isIdentifier(o)) o = heldCondition(o) && strip(heldCondition(o));
        if (!o || !ts.isObjectLiteralExpression(o)) continue;
        for (const p of o.properties)
          if (
            ts.isPropertyAssignment(p) &&
            (ts.isIdentifier(p.name) || ts.isStringLiteralLike(p.name)) &&
            /^(retry|retries)$/.test(p.name.text) &&
            num(p.initializer) !== 0
          )
            add('retry', p, 'per-test retry setting');
      }
    };

    /** `vi.waitFor(cb)` re-runs `cb` until it stops throwing: one that acts is a retry. */
    const waitForActs = (call) => {
      if (calleeOf(call) !== 'waitFor' || !call.arguments[0]) return;
      const cb = strip(call.arguments[0]);
      const fn = isFn(cb) ? cb : fnOf(cb);
      if (fn && acts(fn)) add('retry', call, 'a waitFor callback acts on the page');
    };

    const visit = (n) => {
      if (ts.isAwaitExpression(n)) sleeps(n);
      if (isLoop(n) && clockLoop(n) && !fakeLoop(n))
        add('sleep', n, 'a loop waits on the clock alone', fingerprint(`${loopHead(n)} {…}`, n));
      if (isLoop(n) && retryLoop(n))
        add(
          'retry',
          n,
          'a loop re-runs a failed attempt',
          fingerprint(`${loopHead(n)} {…catch…}`, n),
        );
      if (isFn(n) && retriesItself(n))
        add(
          'retry',
          n,
          'a function re-calls itself after a failure',
          fingerprint(`${fnName(n)}(…) ↺`, n),
        );
      if (ts.isCallExpression(n)) {
        retryOption(n);
        waitForActs(n);
        const chain = expectChain(n);
        if (chain) expects(chain, n);
      }
      // A poll's own deadline (`if (Date.now() > end) throw` in a loop re-testing the world) is how
      // a wait on a condition ends, not a verdict on time.
      if (ts.isIfStatement(n) && endsInThrow(n.thenStatement) && !inPollLoop(n, enclosingFn(n))) {
        const pairs = comparisons(n.expression, heldCondition).map((p) => ({
          ...p,
          op: negate(p.op),
        }));
        const opts = { fake: fakeAt(n) };
        for (const why of readings.physicalProblems(pairs, annotationOf(n), opts))
          add('reading', n, why, keyText(`if (${norm(n.expression)}) throw`, n.expression));
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
    return out;
  }

  return { scanFile, program: core.program };
}
