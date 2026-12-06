/**
 * Pin keys of `check:test-oracles`: what makes a pinned finding the same one. A verdict's key
 * carries the constants it reads and a hash of what its values derive from, so weakening the
 * oracle anywhere upstream is new — but only along the data a value flows from (a helper by
 * what it returns, a destructured field by that field), in test and support code: a product
 * helper or limit is the code under test, and editing an unrelated line must not re-key.
 */
import { createHash } from 'node:crypto';
import ts from 'typescript';
import { PAGE_FNS, calleeOf, isFn, norm, strip, walkBody } from './test-oracles-ast.mjs';

const hash = (text) => createHash('sha256').update(text).digest('hex').slice(0, 8);

export function createKeys(core, scanned) {
  const { declOf, fileOf, fnOf, memberOf, num, sfOf, writesOf } = core;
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

  /** What a function returns (its own `return`s, not nested functions'). */
  function returnsOf(fn) {
    if (!fn.body) return [];
    if (!ts.isBlock(fn.body)) return [fn.body];
    const out = [];
    walkBody(fn.body, (n) => {
      if (ts.isReturnStatement(n) && n.expression) out.push(n.expression);
    });
    return out;
  }

  /** What `e` yields for field `name`: that property of an object it builds or a test helper returns. */
  function project(e, name, depth = 0) {
    let x = strip(e);
    if (ts.isAwaitExpression(x)) x = strip(x.expression);
    if (ts.isObjectLiteralExpression(x)) {
      const p = x.properties.find(
        (q) => q.name && !ts.isComputedPropertyName(q.name) && q.name.text === name,
      );
      if (p && ts.isPropertyAssignment(p)) return [p.initializer];
      if (p && ts.isShorthandPropertyAssignment(p)) return [p.name];
      return [x];
    }
    const fn = ts.isCallExpression(x) && depth < 4 ? fnOf(x.expression) : null;
    return fn && mine(fn) ? returnsOf(fn).flatMap((r) => project(r, name, depth + 1)) : [x];
  }

  let callsByName = null;
  const aliases = new Map(); // name → names it is also called by (`import { a as b }`, `const b = a`)
  const alias = (from, to) => {
    if (!aliases.has(from)) aliases.set(from, new Set());
    aliases.get(from).add(to);
  };
  /** Calls of `fn` in scanned files, by its name and every alias of it. */
  function callsOf(fn) {
    const name =
      fn.name && ts.isIdentifier(fn.name)
        ? fn.name.text
        : ts.isVariableDeclaration(fn.parent) && ts.isIdentifier(fn.parent.name)
          ? fn.parent.name.text
          : null;
    if (!name) return [];
    if (!callsByName) {
      callsByName = new Map();
      const go = (n) => {
        if (ts.isCallExpression(n)) {
          const k = calleeOf(n);
          if (k) {
            if (!callsByName.has(k)) callsByName.set(k, []);
            callsByName.get(k).push(n);
          }
        }
        if ((ts.isImportSpecifier(n) || ts.isExportSpecifier(n)) && n.propertyName)
          alias(n.propertyName.text, n.name.text);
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
    const names = new Set([name]);
    for (const n of names) for (const a of aliases.get(n) ?? []) names.add(a);
    return [...names]
      .flatMap((n) => callsByName.get(n) ?? [])
      .filter((c) => fnOf(c.expression) === fn);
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
    return [p.initializer, ...page, ...callsOf(fn).map((c) => c.arguments[i])];
  }

  /** What defines the value `d` names: initializer, iterated list, callers' arguments, writes, a helper. */
  function sourcesOf(d, id) {
    let decl = d;
    const fields = []; // `const { a: { b } } = …` → ['a', 'b']; null for an array position
    while (decl && ts.isBindingElement(decl)) {
      const named = ts.isObjectBindingPattern(decl.parent);
      fields.unshift(named ? (decl.propertyName ?? decl.name).getText() : null);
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
    let base =
      decl && ts.isParameter(decl)
        ? argumentsFor(decl)
        : [(decl && ts.isVariableDeclaration(decl) && decl.initializer) || iterated];
    if (!base[0] && !ts.isParameter(decl ?? d)) base = [fnOf(id)];
    for (const f of fields) base = base.filter(Boolean).flatMap((s) => (f ? project(s, f) : [s]));
    return [...base, ...writesOf(d)].filter(mine).map(strip);
  }

  /** `name=source` of what `node`'s values derive from, transitively, along data flow. */
  function derivation(node) {
    const out = [];
    const seen = new Set();
    const follow = (name, s) => {
      if (isFn(s)) {
        for (const r of returnsOf(s)) follow(`${name}()`, r);
        return;
      }
      out.push(`${name}=${norm(s)}`);
      go(s);
    };
    const go = (n) => {
      if (ts.isPropertyAccessExpression(n) && ts.isIdentifier(n.expression)) {
        const x = n.expression;
        const field = n.name.text;
        // `timing.elapsed()`: a namespace member by its own declaration.
        const m = memberOf(x, field);
        const d = declOf(x);
        const key = `${d?.pos}:${d && fileOf(d)}.${field}`;
        if (m && mine(m) && !seen.has(m)) {
          seen.add(m);
          follow(norm(n), strip(m.initializer ?? m));
        } else if (!m && d && !seen.has(d) && !seen.has(key)) {
          // `r.ms`: only the field of what `r` holds.
          seen.add(key);
          for (const s of sourcesOf(d, x)
            .flatMap((s) => project(s, field))
            .filter(mine))
            follow(norm(n), strip(s));
        }
        return;
      }
      if (ts.isIdentifier(n)) {
        const d = declOf(n);
        if (d && !seen.has(d)) {
          seen.add(d);
          for (const s of sourcesOf(d, n)) follow(n.text, s);
        }
      }
      if (!isFn(n)) ts.forEachChild(n, go);
    };
    go(node);
    return out;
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
