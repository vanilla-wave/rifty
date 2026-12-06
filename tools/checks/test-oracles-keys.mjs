/**
 * Pin keys of `check:test-oracles`: what makes a pinned finding the same one. A verdict's key
 * carries the constants it reads and a hash of what its values derive from, so weakening the
 * oracle anywhere upstream is new — but only along the data a value flows from (a helper by what
 * it returns for this call's arguments, a destructured field by that field), in test and support
 * code: a product helper or limit is the code under test, and an unrelated line or another caller
 * of a shared helper must not re-key. A verdict inside a helper derives from every caller's
 * argument: a caller passing a new value is a new instance.
 */
import { createHash } from 'node:crypto';
import ts from 'typescript';
import {
  PAGE_FNS,
  calleeOf,
  enclosingFn,
  fieldOfWrite,
  isAssignment,
  isFn,
  norm,
  strip,
  walkBody,
} from './test-oracles-ast.mjs';

const hash = (text) => createHash('sha256').update(text).digest('hex').slice(0, 8);

export function createKeys(core, scanned) {
  const { declOf, fileOf, fnOf, memberOf, num, sfOf, writesVia } = core;
  const mine = (n) => !!n && scanned.has(fileOf(n));

  /** `NAME=value` of each named constant of test code `node` reads: raising one is new. */
  function constsOf(node) {
    const out = [];
    const go = (n) => {
      const named =
        ts.isIdentifier(n) || (ts.isPropertyAccessExpression(n) && ts.isIdentifier(n.expression));
      const at =
        named &&
        (ts.isIdentifier(n)
          ? declOf(n)
          : (memberOf(n.expression, n.name.text) ?? declOf(n.expression)));
      const v = named && (!at || mine(at)) ? num(n) : undefined;
      if (v !== undefined && !out.includes(`${norm(n)}=${v}`)) out.push(`${norm(n)}=${v}`);
      if (v === undefined) ts.forEachChild(n, go);
    };
    go(node);
    return out;
  }

  /** `head {…} #hash`: a loop or function pinned by its whole canonical text and constants. */
  const fingerprint = (head, node) =>
    `${head} #${hash(`${norm(node)}|${constsOf(node).join(',')}`)}`;

  /**
   * What a function returns (its own `return`s, not nested functions'), and the conditions that
   * pick among them (`if (mode) return a; return b;`).
   */
  function returnsOf(fn) {
    if (!fn.body) return [];
    if (!ts.isBlock(fn.body)) return [fn.body];
    const out = [];
    walkBody(fn.body, (n) => {
      if (ts.isReturnStatement(n) && n.expression)
        out.push(n.expression, ...controlsOf(n, fn.body));
    });
    return [...new Set(out)];
  }

  const LOGICAL = new Set([
    ts.SyntaxKind.AmpersandAmpersandToken,
    ts.SyntaxKind.BarBarToken,
    ts.SyntaxKind.QuestionQuestionToken,
  ]);
  /**
   * What decides whether and how often `node` runs, up to `stop`: the conditions around it, and the
   * call a closure holding it is handed to with its other arguments (`setInterval(…, 10)`).
   */
  function controlsOf(node, stop) {
    const out = [];
    for (let c = node, p = node.parent; p; c = p, p = p.parent) {
      const handedHere = ts.isCallExpression(p) && p.arguments.includes(c);
      // A named closure (`function sample()` too, declared right in `stop`) by its calls.
      if (isFn(c) && !handedHere) out.push(...handedByName(c));
      if (p === stop) break;
      if (ts.isIfStatement(p) || ts.isWhileStatement(p) || ts.isDoStatement(p))
        out.push(p.expression);
      else if (ts.isForStatement(p) && p.condition) out.push(p.condition);
      else if ((ts.isForOfStatement(p) || ts.isForInStatement(p)) && c === p.statement)
        out.push(p.expression);
      else if (ts.isConditionalExpression(p) && c !== p.condition) out.push(p.condition);
      else if (ts.isBinaryExpression(p) && c === p.right && LOGICAL.has(p.operatorToken.kind))
        out.push(p.left);
      else if (ts.isCaseClause(p) || ts.isDefaultClause(p))
        // `default:` runs when no case matches: every case decides it.
        out.push(
          p.parent.parent.expression,
          ...(ts.isCaseClause(p) ? [p] : p.parent.clauses.filter(ts.isCaseClause)).map(
            (k) => k.expression,
          ),
        );
      else if (ts.isCatchClause(p)) out.push(p.parent.tryBlock);
      else if (isFn(c) && handedHere)
        out.push(
          p.expression,
          ...p.arguments.filter((a) => a !== c),
          ...windowOf(p),
          ...(isTimer(p) ? [c.body] : []),
        );
    }
    // Followed through data flow only in the verdict's own file: a shared helper's machinery (the
    // emitter a callback is handed to, its own timers) counts by its text, not by the script it runs.
    return out.map((n) => (n?.tagged ? { ...n, ctl: true } : { tagged: n, ctl: true }));
  }
  /** A clock stamp (`Date.now()`, `performance.now()`, `process.hrtime…`). */
  const isStamp = (e) => {
    const x = strip(e);
    const k = ts.isCallExpression(x) ? (calleeOf(x) ?? '') : '';
    return /(?:^|\.)(?:now|hrtime|hrtime\.bigint)$/.test(k) && !/^vi\.|^jest\./.test(k);
  };
  /**
   * What runs between a stamp's capture and its use — the interval it measures (`const started =
   * Date.now()` moved below the work is new): the calls and awaits of the statements in between.
   */
  function measured(decl, use) {
    let st = decl.parent;
    while (st && !ts.isVariableStatement(st)) st = st.parent;
    const list = st?.parent?.statements;
    if (!list) return [];
    let to = use;
    while (to && to.parent !== st.parent) to = to.parent;
    const from = list.indexOf(st);
    const end = to ? list.indexOf(to) : -1;
    if (end <= from) return [];
    const out = [];
    const walk = (n) => {
      if (isFn(n)) return;
      if (ts.isAwaitExpression(n) || ts.isCallExpression(n) || ts.isNewExpression(n)) out.push(n);
      else ts.forEachChild(n, walk);
    };
    for (const n of list.slice(from + 1, end)) walk(n);
    return out;
  }
  const isTimer = (call) => /(?:^|\.)set(?:Interval|Timeout|Immediate)$/.test(calleeOf(call) ?? '');
  // A timer's callback is a sampler: its whole body decides what it samples (it cancelling
  // itself, an early `return`), not only the write and its conditions.
  /**
   * A closure handed to a timer whose handle is held (`const timer = setInterval(…)`) samples only
   * from there to where the handle is handed on (`clearInterval(timer)`): what runs in that window, and
   * what is awaited before it in its block, tagged by side — cancelling before the work, or
   * starting after it, is new; a field added to the result is not.
   */
  function windowOf(call) {
    if (!isTimer(call)) return [];
    let x = call;
    // `(setInterval(…) as T)`, `setInterval(…)!`, `setInterval(…).unref()`: still the handle.
    for (;;)
      if (
        ts.isParenthesizedExpression(x.parent) ||
        ts.isAwaitExpression(x.parent) ||
        ts.isAsExpression(x.parent) ||
        ts.isNonNullExpression(x.parent) ||
        ts.isSatisfiesExpression(x.parent)
      )
        x = x.parent;
      else if (
        ts.isPropertyAccessExpression(x.parent) &&
        /^(?:unref|ref)$/.test(x.parent.name.text) &&
        ts.isCallExpression(x.parent.parent)
      )
        x = x.parent.parent;
      else break;
    const target =
      ts.isVariableDeclaration(x.parent) && x.parent.initializer === x
        ? x.parent
        : isAssignment(x.parent) && x.parent.right === x && ts.isIdentifier(strip(x.parent.left))
          ? declOf(strip(x.parent.left))
          : null;
    if (!target) return [];
    let st = x.parent;
    while (st && !ts.isVariableStatement(st) && !ts.isExpressionStatement(st)) st = st.parent;
    const list =
      st?.parent && (ts.isBlock(st.parent) || ts.isSourceFile(st.parent))
        ? st.parent.statements
        : [];
    // Before it: what is awaited. From it, in source order (into `try`, then `finally`): what runs,
    // call by call, up to where the handle is handed to a call (`clearInterval(timer)`,
    // also in a callback passed inline: `.finally(() => clearInterval(timer))`) or closed
    // (`timer.close()`); never, the rest of its block.
    const handle = (a) => ts.isIdentifier(strip(a)) && declOf(strip(a)) === target;
    const cuts = (n) =>
      ts.isCallExpression(n) &&
      (n.arguments.some(handle) ||
        (ts.isPropertyAccessExpression(n.expression) &&
          n.expression.name.text === 'close' &&
          handle(n.expression.expression)));
    const inline = (n) => ts.isCallExpression(n.parent) && n.parent.arguments.includes(n);
    const out = [];
    let done = false;
    // A whole call: followed as one, a helper is entered with this call's own arguments.
    const add = (n, tag) => out.push({ tagged: n, tag });
    const walk = (n, tag, collect, awaited = false) => {
      if (done) return;
      if (isFn(n)) {
        if (inline(n)) walk(n.body, tag, false);
        return;
      }
      if (cuts(n)) {
        add(n, tag);
        done = true;
        return;
      }
      if (ts.isAwaitExpression(n)) {
        const e = strip(n.expression);
        if (!ts.isCallExpression(e) && !ts.isNewExpression(e) && collect)
          out.push({ tagged: e, tag: `${tag} await` });
        walk(e, tag, collect, true);
        return;
      }
      if (
        collect &&
        (ts.isCallExpression(n) || ts.isNewExpression(n)) &&
        (awaited || tag === 'during')
      )
        add(n, awaited ? `${tag} await` : tag);
      ts.forEachChild(n, (k) => void walk(k, tag, collect));
    };
    for (const n of list.slice(0, list.indexOf(st))) walk(n, 'before', true);
    done = false;
    for (const n of list.slice(list.indexOf(st) + 1)) walk(n, 'during', true);
    return out;
  }
  const handed = new Map(); // named closure → what the calls handing it by name add
  /** Calls handing a named closure in its scope, with their other arguments (`setInterval(f, 10)`). */
  function handedByName(fn) {
    const decl =
      ts.isVariableDeclaration(fn.parent) && fn.parent.initializer === fn ? fn.parent : fn;
    if (!decl.name || !ts.isIdentifier(decl.name)) return [];
    if (handed.has(decl)) return handed.get(decl);
    const out = [];
    handed.set(decl, out);
    const named = (a) => ts.isIdentifier(strip(a)) && declOf(strip(a)) === decl;
    const go = (n) => {
      if (ts.isCallExpression(n) && n.arguments.some(named))
        out.push(
          n.expression,
          ...n.arguments.filter((a) => !named(a)),
          ...windowOf(n),
          ...(isTimer(n) ? [fn.body] : []),
        );
      ts.forEachChild(n, go);
    };
    go(enclosingFn(decl)?.body ?? decl.getSourceFile());
    return out;
  }
  /** Where the variable a write targets is declared: its controls stop there. */
  const scopeOfWrite = (w) => {
    let x = strip(
      isAssignment(w) ? w.left : ts.isCallExpression(w) ? w.expression.expression : w.operand,
    );
    while (ts.isPropertyAccessExpression(x) || ts.isElementAccessExpression(x))
      x = strip(x.expression);
    const d = ts.isIdentifier(x) && declOf(x);
    return d ? (enclosingFn(d)?.body ?? d.getSourceFile()) : null;
  };

  /**
   * A value at a place in the data flow: `env` binds the parameters of the helpers entered on the
   * way to it to the arguments of the very call that entered them (`{ n, env }` each).
   */
  const at = (n, env) =>
    n?.tagged ? { n: strip(n.tagged), env, tag: n.tag, ctl: n.ctl } : { n: strip(n), env };
  /** `env` plus `fn`'s parameters bound to the arguments of `call` (made in `env`); `fn` marks it entered. */
  const bind = (fn, call, env) =>
    new Map([
      ...(env ?? []),
      [fn, null],
      ...fn.parameters.map((p, i) => [p, call.arguments[i] ? at(call.arguments[i], env) : null]),
    ]);

  // An env by what it binds, not by identity: the same chain of calls rebuilt on another path is
  // one env — else every pass through a write a helper makes on its caller's object doubles.
  const ids = new Map(); // node or interned signature text → small number
  const idOf = (k) => {
    if (!ids.has(k)) ids.set(k, ids.size);
    return ids.get(k);
  };
  const sigs = new WeakMap();
  function sigOf(env) {
    if (!env) return -1;
    let s = sigs.get(env);
    if (s === undefined) {
      const parts = [...env].map(
        ([k, v]) => `${idOf(k)}:${v ? `${idOf(v.n)}@${sigOf(v.env)}` : '-'}`,
      );
      s = idOf(parts.sort().join(','));
      sigs.set(env, s);
    }
    return s;
  }

  /** Whether evaluating `e` runs code (a call, an await), not just reads values. */
  function runs(e) {
    if (ts.isCallLikeExpression(e) || ts.isAwaitExpression(e)) return true;
    return !isFn(e) && !!ts.forEachChild(e, (c) => runs(c) || undefined);
  }

  /** What `v` yields for field `name`: that property of an object it builds or a test helper returns. */
  function project(v, name, depth = 0) {
    if (v.tag) return [v]; // a sampler's window decides the value, it does not hold it
    if (v.ctl)
      return project({ n: v.n, env: v.env }, name, depth).map((r) => ({ ...r, ctl: true }));
    let x = v.n;
    if (ts.isAwaitExpression(x)) x = strip(x.expression);
    if (ts.isObjectLiteralExpression(x)) {
      const p = x.properties.find(
        (q) => q.name && !ts.isComputedPropertyName(q.name) && q.name.text === name,
      );
      if (!p || !(ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)))
        return [at(x, v.env)];
      const own = ts.isPropertyAssignment(p) ? p.initializer : p.name;
      // What runs before it: `{ value: await work(), lagMs }` reads `lagMs` after `work`; a
      // constant reads the same whatever ran.
      if (num(own) !== undefined) return [at(own, v.env)];
      const before = x.properties.slice(0, x.properties.indexOf(p)).flatMap((q) => {
        const e = ts.isPropertyAssignment(q)
          ? q.initializer
          : ts.isSpreadAssignment(q)
            ? q.expression
            : null;
        return e && runs(e) ? [at(e, v.env)] : [];
      });
      return [at(own, v.env), ...before];
    }
    // `h` handed in: the field of what `h` holds, and the writes to that field only.
    const d = ts.isIdentifier(x) && depth < 4 ? declOf(x) : null;
    if (d && mine(d))
      return fieldSources(d, x, v.env, name).flatMap((s) => project(s, name, depth + 1));
    const fn = ts.isCallExpression(x) && depth < 4 ? fnOf(x.expression) : null;
    if (!fn || !mine(fn) || v.env?.has(fn)) return [at(x, v.env)];
    const env = bind(fn, x, v.env);
    // What the call is handed is an input of what it returns (`consumer(guestScript)`).
    const inputs = x.arguments.map((a) => at(a, v.env));
    return [...returnsOf(fn).flatMap((r) => project(at(r, env), name, depth + 1)), ...inputs];
  }

  let callsByName = null;
  const pageByName = new Map(); // callback name → `page.evaluate(name, arg)` calls
  const aliases = new Map(); // name → names it is also called by (`import { a as b }`, `const b = a`)
  const alias = (from, to) => {
    if (!aliases.has(from)) aliases.set(from, new Set());
    aliases.get(from).add(to);
  };
  /** Argument lists `fn` is called with in scanned files, by its name and every alias of it. */
  function callsOf(fn) {
    const name =
      fn.name && ts.isIdentifier(fn.name)
        ? fn.name.text
        : ts.isVariableDeclaration(fn.parent) && ts.isIdentifier(fn.parent.name)
          ? fn.parent.name.text
          : null;
    if (!callsByName) {
      callsByName = new Map();
      const go = (n) => {
        if (ts.isCallExpression(n)) {
          const k = calleeOf(n);
          if (k) {
            if (!callsByName.has(k)) callsByName.set(k, []);
            callsByName.get(k).push(n);
          }
          // `page.evaluate(capped, arg)` calls `capped` with `arg`.
          const f = n.arguments[0] && strip(n.arguments[0]);
          if (PAGE_FNS.test(k) && f && ts.isIdentifier(f)) {
            if (!pageByName.has(f.text)) pageByName.set(f.text, []);
            pageByName.get(f.text).push(n);
          }
        }
        if ((ts.isImportSpecifier(n) || ts.isExportSpecifier(n)) && n.propertyName)
          alias(n.propertyName.text, n.name.text);
        if (ts.isImportClause(n) && n.name) alias('default', n.name.text);
        if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer) {
          const x = strip(n.initializer);
          if (ts.isIdentifier(x)) alias(x.text, n.name.text);
          if (ts.isPropertyAccessExpression(x)) alias(x.name.text, n.name.text);
        }
        ts.forEachChild(n, go);
      };
      for (const rel of scanned) {
        const sf = sfOf(rel);
        if (sf) go(sf);
      }
    }
    const names = new Set(name ? [name] : []);
    const flags = ts.canHaveModifiers(fn) ? ts.getCombinedModifierFlags(fn) : 0;
    if (flags & ts.ModifierFlags.Default || ts.isExportAssignment(fn.parent)) names.add('default');
    if (names.size === 0) return [];
    for (const n of names) for (const a of aliases.get(n) ?? []) names.add(a);
    const direct = [...names]
      .flatMap((n) => callsByName.get(n) ?? [])
      .filter((c) => fnOf(c.expression) === fn)
      .map((c) => c.arguments);
    const page = [...names]
      .flatMap((n) => pageByName.get(n) ?? [])
      .filter((c) => fnOf(c.arguments[0]) === fn)
      .map((c) => c.arguments.slice(1));
    return [...direct, ...page];
  }

  /** What callers pass parameter `p`: its default, its function's call sites, `page.evaluate(fn, arg)`. */
  function argumentsFor(p) {
    const fn = p.parent;
    const i = fn.parameters.indexOf(p);
    const page =
      i === 0 &&
      ts.isCallExpression(fn.parent) &&
      fn.parent.arguments[0] === fn &&
      PAGE_FNS.test(calleeOf(fn.parent))
        ? [fn.parent.arguments[1]]
        : [];
    return [p.initializer, ...page, ...callsOf(fn).map((args) => args[i])];
  }

  /**
   * What defines the value `d` names, as reached in `env`: initializer, iterated list, writes, a
   * helper; a parameter is the argument of the call that entered its function — or, for a verdict
   * inside the helper itself, what any caller passes.
   */
  function sourcesOf(d, id, env) {
    let decl = d;
    const fields = []; // `const { a: { b } } = …` → ['a', 'b']; null for an array position
    const defaults = []; // `{ gapMs = 30 } = {}`: what a missing field falls back to
    while (decl && ts.isBindingElement(decl)) {
      const named = ts.isObjectBindingPattern(decl.parent);
      fields.unshift(named ? (decl.propertyName ?? decl.name).getText() : null);
      if (decl.initializer) defaults.push(at(decl.initializer, env));
      decl = decl.parent.parent;
    }
    const list = decl?.parent?.parent;
    const iterated =
      decl &&
      ts.isVariableDeclaration(decl) &&
      list &&
      (ts.isForOfStatement(list) || ts.isForInStatement(list))
        ? list.expression
        : null;
    let base;
    if (decl && ts.isParameter(decl))
      base = env?.has(decl)
        ? [env.get(decl) ?? (decl.initializer && at(decl.initializer, env))]
        : // A call site inside a function entered on this path keeps that path's bindings.
          argumentsFor(decl).map((a) => a && at(a, env));
    else {
      const init = (decl && ts.isVariableDeclaration(decl) && decl.initializer) || iterated;
      const fn = init ? null : fnOf(id);
      base = [(init || fn) && at(init || fn, env)];
    }
    for (const f of fields) base = base.filter(Boolean).flatMap((v) => (f ? project(v, f) : [v]));
    // A write (and what decides it runs) — one a helper makes on `d` with that helper's
    // parameters bound by each chain of calls handing it.
    const writes = [...writesVia(d)].flatMap(([w, vias]) =>
      vias.flatMap((via) => {
        const e = via.reduce((acc, call) => {
          const fn = fnOf(call.expression);
          return fn ? bind(fn, call, acc) : acc;
        }, env);
        const field = fieldOfWrite(w);
        return [w, ...controlsOf(w, scopeOfWrite(w))].map((n) => ({
          ...at(n, e),
          field,
        }));
      }),
    );
    const between =
      decl && ts.isVariableDeclaration(decl) && decl.initializer && isStamp(decl.initializer)
        ? measured(decl, id).map((n) => at({ tagged: n, tag: 'between', ctl: true }, env))
        : [];
    return [...base, ...defaults, ...writes, ...between].filter((v) => v && mine(v.n));
  }

  /** Sources of `d` that bear on its field `field`: all but writes to its other fields. */
  const fieldSources = (d, id, env, field) =>
    sourcesOf(d, id, env).filter((v) => !v.field || v.field === '*' || v.field === field);

  /** `name=source` of what `node`'s values derive from, transitively, along data flow. */
  function derivation(node) {
    const home = fileOf(node);
    const out = new Set();
    const seen = new Map(); // declaration → signatures of the envs it was followed in
    const once = (key, env) => {
      const envs = seen.get(key) ?? new Set();
      const s = sigOf(env);
      if (envs.has(s)) return false;
      seen.set(key, envs.add(s));
      return true;
    };
    const follow = (name, v, depth) => {
      if (depth > 16) return;
      if (isFn(v.n)) {
        for (const r of returnsOf(v.n)) follow(`${name}()`, at(r, v.env), depth + 1);
        return;
      }
      out.add(`${name}${v.tag ? ` ${v.tag}` : ''}=${norm(v.n)}`);
      if (!v.ctl || fileOf(v.n) === home) go(v.n, v.env, depth + 1);
    };
    const go = (n, env, depth) => {
      // `f(…)` of a test helper: what it returns, its parameters bound to this call's arguments.
      const fn = ts.isCallExpression(n) ? fnOf(n.expression) : null;
      if (fn && mine(fn)) {
        // A recursive call adds nothing its first entry did not.
        if (!env?.has(fn) && once(n, env)) {
          const inner = bind(fn, n, env);
          for (const r of returnsOf(fn)) follow(`${norm(n.expression)}()`, at(r, inner), depth);
          for (const a of n.arguments) follow(`${norm(n.expression)}(…)`, at(a, env), depth);
        }
        return;
      }
      if (ts.isPropertyAccessExpression(n) && ts.isIdentifier(n.expression)) {
        const x = n.expression;
        const field = n.name.text;
        // `timing.elapsed`: a namespace member by its own declaration.
        const m = memberOf(x, field);
        const d = declOf(x);
        if (m && mine(m) && once(m, env)) follow(norm(n), at(m.initializer ?? m, env), depth);
        else if (!m && d && once(`${fileOf(d)}:${d.pos}.${field}`, env))
          // `r.ms`: only the field of what `r` holds.
          for (const v of fieldSources(d, x, env, field).flatMap((v) => project(v, field)))
            if (mine(v.n)) follow(norm(n), v, depth);
        return;
      }
      if (ts.isIdentifier(n)) {
        const d = declOf(n);
        if (d && once(d, env)) for (const v of sourcesOf(d, n, env)) follow(n.text, v, depth);
      }
      if (!isFn(n)) ts.forEachChild(n, (c) => go(c, env, depth));
    };
    go(node, null, 0);
    // A set, sorted: the same value reached twice, or callers listed in another order, is one key.
    return [...out].sort();
  }

  const derivedFrom = (node) => {
    const d = derivation(node);
    return d.length > 0 ? ` #${hash(d.join('|'))}` : '';
  };

  /** A verdict's key (a reading, an outcome list): text, constants read, derivation hash. */
  const keyText = (text, node) => {
    const c = constsOf(node);
    return `${text}${c.length > 0 ? ` [${c.join(', ')}]` : ''}${derivedFrom(node)}`;
  };

  return { fingerprint, keyText, derivedFrom };
}
