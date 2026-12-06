/**
 * Readings of `check:test-oracles`: where a clock, RSS or heap reading flows, and whether a
 * comparison it reaches makes the verdict depend on the machine.
 *
 * Abstract value of an expression: `false`, `'stamp'` (a clock reading: carries order only),
 * `'dur'` (a duration) or `'mem'` (memory, load, CPU: an amount), or a Map field → kind for an
 * object holding readings. Calls carry a value only through pure builtins, a reading's own methods, functions
 * that return one and callbacks that return one (`page.evaluate(() => performance.now())`). A string
 * built from a reading (a unique marker) carries none.
 */
import ts from 'typescript';
import {
  calleeName,
  chainRoot,
  inPage,
  isAssignment,
  isFn,
  strip,
  walkBody,
} from './test-oracles-ast.mjs';

const MEMORY_METHODS = new Set([
  'getHeapStatistics',
  'getHeapSpaceStatistics',
  'measureUserAgentSpecificMemory',
  'freemem',
  'loadavg',
]);
const MEMORY_PROPS = new Set(['usedJSHeapSize', 'totalJSHeapSize', 'used_heap_size', 'maxRSS']);
/** The kind a name says it holds (`rssBytes`, `heapUsed` → mem, `elapsedMs` → dur), not a limit. */
export function readingName(name) {
  if (/[Ll]imit|[Cc]eiling|[Bb]udget|[Cc]ap(?:[A-Z]|$)|[Mm]ax(?!RSS)|[Ss]napshot/.test(name))
    return null;
  if (MEMORY_PROPS.has(name) || /(?:^|[a-z_])(?:rss|Rss|RSS|heap|Heap)(?:[A-Z_]|$)/.test(name))
    return 'mem';
  return /^elapsed|Elapsed/.test(name) ? 'dur' : null;
}

const PURE = new Set(['Math', 'Number', 'BigInt', 'parseFloat', 'parseInt']);
const STRINGIFY = new Set([
  'toString',
  'toFixed',
  'toISOString',
  'toLocaleString',
  'toUTCString',
  'toPrecision',
  'join',
]);
const KEEP = new Set([
  'filter',
  'slice',
  'sort',
  'toSorted',
  'reverse',
  'concat',
  'at',
  'find',
  'findLast',
  'getTime',
  'valueOf',
]);
const PREDICATES = new Set(['some', 'every', 'includes', 'indexOf', 'findIndex', 'has']);
const RANK = { false: 0, stamp: 1, dur: 2, mem: 3 };
const isQty = (k) => k === 'dur' || k === 'mem';

export const CMP = new Map([
  [ts.SyntaxKind.LessThanToken, '<'],
  [ts.SyntaxKind.LessThanEqualsToken, '<='],
  [ts.SyntaxKind.GreaterThanToken, '>'],
  [ts.SyntaxKind.GreaterThanEqualsToken, '>='],
  [ts.SyntaxKind.EqualsEqualsEqualsToken, '=='],
  [ts.SyntaxKind.EqualsEqualsToken, '=='],
  [ts.SyntaxKind.ExclamationEqualsEqualsToken, '!='],
  [ts.SyntaxKind.ExclamationEqualsToken, '!='],
]);
const MATCHER_OP = new Map([
  ['toBeLessThan', '<'],
  ['toBeLessThanOrEqual', '<='],
  ['toBeGreaterThan', '>'],
  ['toBeGreaterThanOrEqual', '>='],
  ['toBe', '=='],
  ['toEqual', '=='],
  ['toStrictEqual', '=='],
  ['toBeCloseTo', '=='],
]);
/** `x > b` refuted is `x <= b`. */
export const negate = (op) => ({ '<': '>=', '<=': '>', '>': '<=', '>=': '<' })[op] ?? '!=';

/**
 * Comparisons inside a condition, as `{ a, b, op }` (through `&&`, `||`, `!`, and identifiers
 * `held` resolves to the condition they hold).
 */
export function comparisons(e, held = () => null, depth = 0) {
  const x = strip(e);
  if (!x || depth > 8) return [];
  const go = (y) => comparisons(y, held, depth + 1);
  if (ts.isIdentifier(x)) {
    const init = held(x);
    return init ? go(init) : [];
  }
  if (ts.isPrefixUnaryExpression(x) && x.operator === ts.SyntaxKind.ExclamationToken)
    return go(x.operand).map((p) => ({ ...p, op: negate(p.op) }));
  if (!ts.isBinaryExpression(x)) return [];
  const k = x.operatorToken.kind;
  if (k === ts.SyntaxKind.AmpersandAmpersandToken || k === ts.SyntaxKind.BarBarToken)
    return [...go(x.left), ...go(x.right)];
  return CMP.has(k) ? [{ a: x.left, b: x.right, op: CMP.get(k) }] : [];
}

/** `// physical: observed <n>[unit], margin <k>× (<reference>)` */
export const PHYSICAL_RE =
  /physical:\s*observed\s+([\d_.]+)[^,\n]*,\s*margin\s+([\d.]+)\s*×\s*\(([^)]*\S[^)]*)\)/;

/** Comparisons an `expect(…)` chain asserts: `{ a, b, op }`. */
export function expectComparisons(chain, held) {
  const s = strip(chain.subject);
  const cmp = comparisons(s, held);
  const bool = ['toBe', 'toBeTruthy', 'toBeFalsy', 'toEqual'].includes(chain.matcher);
  if (cmp.length > 0 && bool) {
    const arg = chain.args[0] && strip(chain.args[0]);
    const refuted =
      chain.not !== (chain.matcher === 'toBeFalsy' || arg?.kind === ts.SyntaxKind.FalseKeyword);
    return cmp.map((p) => ({ ...p, op: refuted ? negate(p.op) : p.op }));
  }
  const op = MATCHER_OP.get(chain.matcher);
  if (!op) return [];
  return [{ a: s, b: chain.args[0] ?? null, op: chain.not ? negate(op) : op }];
}

export function createReadings(core) {
  const { declOf, fnOf, memberOf, num, resolveConst, writesOf } = core;
  const declState = new Map();
  const fnState = new Map();
  const bound = new Set();

  /** The names a callee goes by: as called, and as declared through imports and `const` aliases. */
  function namesOf(c) {
    const names = [];
    for (let x = c, i = 0; x && i < 8; i++) {
      if (ts.isPropertyAccessExpression(x)) return [...names, x.name.text];
      if (!ts.isIdentifier(x)) return names;
      names.push(x.text);
      const d = declOf(x);
      if (d && ts.isImportSpecifier(d)) return [...names, (d.propertyName ?? d.name).text];
      if (d && isFn(d)) return d.name ? [...names, d.name.text] : names;
      if (!d || !ts.isVariableDeclaration(d) || !ts.isIdentifier(d.name)) return names;
      names.push(d.name.text);
      x = d.initializer && strip(d.initializer);
    }
    return names;
  }

  function sourceKind(n) {
    if (ts.isCallExpression(n)) {
      const c = strip(n.expression);
      if (ts.isPropertyAccessExpression(c)) {
        const name = c.name.text;
        const obj = strip(c.expression);
        const owner = ts.isIdentifier(obj)
          ? obj.text
          : ts.isPropertyAccessExpression(obj)
            ? obj.name.text
            : '';
        if ((owner === 'Date' || owner === 'performance') && name === 'now') return 'stamp';
        if (owner === 'process' && (name === 'hrtime' || name === 'uptime')) return 'stamp';
        if (owner === 'hrtime' && name === 'bigint') return 'stamp';
        if (owner === 'process' && /^(memoryUsage|resourceUsage|cpuUsage)$/.test(name))
          return 'mem';
        if (owner === 'memoryUsage' || MEMORY_METHODS.has(name)) return 'mem';
      } else if (ts.isIdentifier(c) && MEMORY_METHODS.has(c.text)) return 'mem';
      // A helper named for what it returns (`rssKb(pid)`, `heapBytes()`), like a variable.
      const named = namesOf(c).map(readingName).find(Boolean);
      if (named) return named;
      if (/^readFile(Sync)?$/.test(calleeName(n) ?? '')) {
        const path = n.arguments[0] && strip(n.arguments[0]);
        if (path && /\/proc\/.*\/(?:status|statm|smaps)/.test(path.getText())) return 'mem';
      }
      // `ps -o rss=` run by a child process: memory however the helper is named.
      if (/^(?:exec|execFile|spawn)(?:Sync)?$/.test(calleeName(n) ?? '')) {
        const [cmd, args] = n.arguments.map((a) => strip(a).getText());
        if (
          /^['"`](?:[\w./-]*\/)?ps(?=['"`\s])/.test(cmd ?? '') &&
          /(?:rss(?:ize)?|vsz)=?(?![a-z])/.test(`${cmd} ${args ?? ''}`)
        )
          return 'mem';
      }
    }
    if (ts.isNewExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'Date')
      return (n.arguments?.length ?? 0) === 0 ? 'stamp' : null;
    if (ts.isPropertyAccessExpression(n)) {
      // A constant field named like a reading (`{ elapsedMs: 50 }.elapsedMs`) is not one.
      const k = num(n) === undefined && readingName(n.name.text);
      if (k) return k;
      if (n.name.text === 'memory' && strip(n.expression).getText() === 'performance') return 'mem';
    }
    // A constant named like a reading (`const elapsedMs = 50`) is not one.
    if (ts.isIdentifier(n) && !ts.isPropertyAccessExpression(n.parent) && num(n) === undefined)
      return readingName(n.text);
    return null;
  }

  function join2(a, b) {
    if (a instanceof Map && b instanceof Map) {
      const m = new Map(a);
      for (const [k, v] of b) m.set(k, join2(m.get(k) ?? false, v));
      return m;
    }
    if (a instanceof Map) return b === false ? a : b;
    if (b instanceof Map) return a === false ? b : a;
    return RANK[String(a)] >= RANK[String(b)] ? a : b;
  }
  const same = (a, b) =>
    a === b ||
    (a instanceof Map &&
      b instanceof Map &&
      a.size === b.size &&
      [...a].every(([k, v]) => b.get(k) === v));
  const scalar = (v) => (v instanceof Map ? false : v);

  /** Fixpoint over the bindings of one file (once). */
  function bindFile(sf) {
    if (bound.has(sf)) return;
    bound.add(sf);
    const edges = [];
    const collect = (n) => {
      if (ts.isVariableDeclaration(n) && n.initializer) edges.push([n.name, n.initializer, true]);
      else if (ts.isForOfStatement(n) && ts.isVariableDeclarationList(n.initializer))
        for (const d of n.initializer.declarations) edges.push([d.name, n.expression, false]);
      else if (isAssignment(n)) edges.push([n.left, n.right, true]);
      else if (
        ts.isCallExpression(n) &&
        ts.isPropertyAccessExpression(n.expression) &&
        /^(push|unshift)$/.test(n.expression.name.text)
      )
        for (const a of n.arguments) edges.push([n.expression.expression, a, false]);
      ts.forEachChild(n, collect);
    };
    collect(sf);
    for (let pass = 0; pass < 8; pass++) {
      let grew = false;
      for (const [target, value, whole] of edges) {
        const v = whole ? valueOf(value) : scalar(valueOf(value));
        if (assign(target, v)) grew = true;
      }
      if (!grew) break;
    }
  }

  function assign(target, v) {
    if (v === false) return false;
    const t = strip(target);
    const put = (d, val) => {
      if (!d) return false;
      const old = declState.get(d) ?? false;
      const next = join2(old, val);
      if (same(old, next)) return false;
      declState.set(d, next);
      return true;
    };
    if (ts.isIdentifier(t))
      return put(
        ts.isVariableDeclaration(t.parent) || ts.isBindingElement(t.parent) ? t.parent : declOf(t),
        v,
      );
    if (ts.isPropertyAccessExpression(t) && ts.isIdentifier(strip(t.expression)))
      return put(
        declOf(strip(t.expression)),
        v instanceof Map ? false : new Map([[t.name.text, v]]),
      );
    if (ts.isObjectBindingPattern(t)) {
      let grew = false;
      for (const el of t.elements) {
        const key = (el.propertyName ?? el.name).getText();
        const own = v instanceof Map ? (v.get(key) ?? false) : v;
        if (own && (ts.isIdentifier(el.name) ? put(el, own) : assign(el.name, own))) grew = true;
      }
      return grew;
    }
    if (ts.isArrayBindingPattern(t) && !(v instanceof Map)) {
      let grew = false;
      for (const el of t.elements)
        if (ts.isBindingElement(el) && ts.isIdentifier(el.name) && put(el, v)) grew = true;
      return grew;
    }
    return false;
  }

  function fnValue(fn) {
    if (fnState.has(fn)) return fnState.get(fn);
    fnState.set(fn, false);
    bindFile(fn.getSourceFile());
    let v = false;
    if (!ts.isBlock(fn.body)) v = valueOf(fn.body);
    else
      walkBody(fn.body, (n) => {
        if (ts.isReturnStatement(n) && n.expression) v = join2(v, valueOf(n.expression));
      });
    fnState.set(fn, v);
    return v;
  }

  function binaryValue(e) {
    const k = e.operatorToken.kind;
    if (k === ts.SyntaxKind.CommaToken || isAssignment(e)) return valueOf(e.right);
    if (CMP.has(k) || k === ts.SyntaxKind.AmpersandAmpersandToken) return false;
    const l = scalar(valueOf(e.left));
    const r = scalar(valueOf(e.right));
    if (!l && !r) return false;
    if (k === ts.SyntaxKind.QuestionQuestionToken || k === ts.SyntaxKind.BarBarToken)
      return join2(l, r);
    const text = (x) => ts.isStringLiteralLike(strip(x)) || ts.isTemplateExpression(strip(x));
    if (k === ts.SyntaxKind.PlusToken && (text(e.left) || text(e.right))) return false;
    if (k === ts.SyntaxKind.MinusToken && l === 'stamp' && r === 'stamp') return 'dur';
    // A reading shifted or scaled by a non-reading keeps its kind (`BigInt(Date.now()) * 1e6`).
    const arith = [
      ts.SyntaxKind.MinusToken,
      ts.SyntaxKind.PlusToken,
      ts.SyntaxKind.AsteriskToken,
      ts.SyntaxKind.SlashToken,
    ];
    if (arith.includes(k) && (!l || !r)) return l || r;
    return join2(join2(l, r), 'dur');
  }

  function callValue(e) {
    const c = strip(e.expression);
    const recv = ts.isPropertyAccessExpression(c) ? scalar(valueOf(c.expression)) : false;
    if (recv) {
      const m = c.name.text;
      if (STRINGIFY.has(m) || PREDICATES.has(m)) return false;
      return KEEP.has(m) ? recv : join2(recv, 'dur');
    }
    for (const a of e.arguments) {
      const f = strip(a);
      if (isFn(f) && fnValue(f)) return fnValue(f);
    }
    const root = chainRoot(c);
    let left = c;
    while (ts.isPropertyAccessExpression(left) || ts.isCallExpression(left))
      left = strip(left.expression);
    if (root && PURE.has(root) && ts.isIdentifier(left) && !declOf(left))
      return e.arguments.reduce((v, a) => join2(v, scalar(valueOf(a))), false);
    const fn = fnOf(c);
    return fn ? fnValue(fn) : false;
  }

  function objectValue(e) {
    const fields = new Map();
    for (const p of e.properties) {
      if (!p.name || ts.isComputedPropertyName(p.name)) continue;
      const v = ts.isPropertyAssignment(p)
        ? scalar(valueOf(p.initializer))
        : ts.isShorthandPropertyAssignment(p)
          ? scalar(valueOf(p.name))
          : false;
      if (v) fields.set(p.name.getText(), v);
    }
    return fields.size > 0 ? fields : false;
  }

  function valueOf(expr) {
    const e = strip(expr);
    if (!e) return false;
    const src = sourceKind(e);
    if (src) return src;
    if (ts.isAwaitExpression(e) || ts.isSpreadElement(e)) return valueOf(e.expression);
    if (ts.isIdentifier(e)) {
      bindFile(e.getSourceFile());
      const d = declOf(e);
      if (d) bindFile(d.getSourceFile()); // imported: bound where it is declared
      return (d && declState.get(d)) ?? false;
    }
    if (ts.isPropertyAccessExpression(e)) {
      // `ns.t0` of `import * as ns`: the export's own binding.
      const obj = strip(e.expression);
      const member = ts.isIdentifier(obj) ? memberOf(obj, e.name.text) : null;
      if (member && ts.isVariableDeclaration(member)) {
        bindFile(member.getSourceFile());
        const v = declState.get(member);
        if (v) return v;
      }
      const base = valueOf(e.expression);
      if (base instanceof Map) return base.get(e.name.text) ?? false;
      return e.name.text === 'length' ? false : base;
    }
    if (ts.isElementAccessExpression(e)) return scalar(valueOf(e.expression));
    if (ts.isBinaryExpression(e)) return binaryValue(e);
    if (ts.isPrefixUnaryExpression(e) || ts.isPostfixUnaryExpression(e))
      return e.operator === ts.SyntaxKind.ExclamationToken ? false : scalar(valueOf(e.operand));
    if (ts.isConditionalExpression(e)) return join2(valueOf(e.whenTrue), valueOf(e.whenFalse));
    if (ts.isArrayLiteralExpression(e))
      return e.elements.reduce((v, x) => join2(v, scalar(valueOf(x))), false);
    if (ts.isObjectLiteralExpression(e)) return objectValue(e);
    if (ts.isCallExpression(e)) return callValue(e);
    if (isFn(e)) return fnValue(e);
    return false;
  }

  /** 'dur' | 'mem' | 'stamp' | 'num' (a numeric constant) | 'other'. */
  function operandKind(e) {
    if (!e) return 'other';
    const v = scalar(valueOf(e));
    if (v) return v;
    return num(e) !== undefined ? 'num' : 'other';
  }

  /** `stamp ± k`: `{ k }` (k undefined when not a constant), or null. */
  function shifted(e) {
    const x = resolveConst(e);
    if (!ts.isBinaryExpression(x)) return null;
    const plus = x.operatorToken.kind === ts.SyntaxKind.PlusToken;
    if (!plus && x.operatorToken.kind !== ts.SyntaxKind.MinusToken) return null;
    const [l, r] = [operandKind(x.left), operandKind(x.right)];
    if (l === 'stamp' && r !== 'stamp') {
      const k = num(x.right);
      return { k: k === undefined ? undefined : plus ? k : -k };
    }
    return plus && r === 'stamp' && l !== 'stamp' ? { k: num(x.left) } : null;
  }

  /**
   * Machine-dependent verdicts among `pairs`, with why. A quantity (duration, memory) against
   * anything, or a clock stamp against a numeric constant (or a shifted stamp: a deadline),
   * depends on the machine; stamps against stamps or product times carry order only
   * (`t0 ≤ mtime ≤ t1`), which no load breaks, and so does a floor on a duration (load only
   * lengthens it) or a quantity asserted positive. Under a fake clock no clock reading is the
   * machine's. Else the comparison passes only as an order (`<`, `<=`, `>`, `>=`) against a
   * constant bound annotated `// physical: observed <n>, margin <k>× (<ref>)` with observed > 0
   * and bound/observed (an upper bound) or observed/bound (a lower one) at least 2 and at least
   * k: equality, or a bound that is not a constant, has no margin to state.
   */
  function physicalProblems(pairs, annotation, { fake = new Set() } = {}) {
    const problems = [];
    for (const p of pairs) {
      const own = fake.size > 0 ? new Set([...clocks(p.a), ...clocks(p.b)]) : new Set();
      const fakeClock = own.size > 0 && [...own].every((c) => fake.has(c));
      const kindOf = (e) => {
        const k = operandKind(e);
        return fakeClock && (k === 'stamp' || k === 'dur') ? 'other' : k;
      };
      let ka = kindOf(p.a);
      let kb = kindOf(p.b);
      let limit;
      let flip = false;
      if (ka === 'stamp' && kb === 'stamp') {
        // (sA + kA) op (sB + kB) ⇔ (sA − sB) op (kB − kA)
        const [sa, sb] = [shifted(p.a), shifted(p.b)];
        if (!sa && !sb) continue;
        const [x, y] = [sa ? sa.k : 0, sb ? sb.k : 0];
        ka = 'dur';
        kb = 'num';
        limit = x === undefined || y === undefined ? undefined : y - x;
      } else {
        const machine =
          isQty(ka) ||
          isQty(kb) ||
          (ka === 'stamp' && kb === 'num') ||
          (kb === 'stamp' && ka === 'num');
        if (!machine) continue;
        flip = ka === 'num';
        limit = num(flip ? p.a : p.b);
      }
      const order = /^[<>]/.test(p.op);
      const upper = p.op.startsWith('<') !== flip;
      const reading = flip ? kb : ka;
      if (
        order &&
        limit !== undefined &&
        !upper &&
        (reading === 'dur' || (isQty(reading) && limit <= 0))
      )
        continue;
      if (!order || limit === undefined || limit <= 0) {
        problems.push(
          'a clock/RSS/heap quantity reaches a verdict with no constant bound to carry a margin',
        );
        continue;
      }
      const note = PHYSICAL_RE.exec(annotation);
      if (!note) {
        problems.push(
          'a clock/RSS/heap quantity against a bound with no `// physical: observed <n>, margin <k>× (<ref>)`',
        );
        continue;
      }
      const observed = Number(note[1].replaceAll('_', ''));
      const claimed = Number(note[2]);
      const real = upper ? limit / observed : observed / limit;
      if (!(observed > 0 && claimed >= 2 && real >= 2 && real >= claimed * 0.95))
        problems.push(
          `annotated margin ${claimed}× but bound ${limit} against observed ${observed} gives ${real.toFixed(2)}×`,
        );
    }
    return problems;
  }

  const clockMemo = new Map();
  /**
   * Clocks `e` reads (`Date`, `performance`, `process`), through the bindings and functions it
   * uses: a fake clock covers a verdict only if it fakes each of them. Memoized per node.
   */
  function clocks(e) {
    if (!e) return new Set();
    if (clockMemo.has(e)) return clockMemo.get(e);
    const out = new Set();
    clockMemo.set(e, out); // a cycle reads what is found so far
    // A clock read in a browser callback is the page's: no Node fake covers it.
    const found = (n, clock) => out.add(inPage(n) ? `page:${clock}` : clock);
    const add = (set) => {
      for (const c of set) out.add(c);
    };
    const go = (n) => {
      if (ts.isPropertyAccessExpression(n)) {
        const owner = strip(n.expression).getText();
        if (owner === 'Date' && n.name.text === 'now') found(n, 'Date');
        if (owner === 'performance') found(n, 'performance');
        if (/^process(\.hrtime)?$/.test(owner) && /^(hrtime|uptime|bigint)$/.test(n.name.text))
          found(n, 'process');
      }
      if (ts.isNewExpression(n) && n.expression.getText() === 'Date') found(n, 'Date');
      if (ts.isIdentifier(n)) {
        let d = declOf(n);
        while (d && ts.isBindingElement(d)) d = d.parent?.parent;
        if (d && ts.isVariableDeclaration(d)) {
          add(clocks(d.initializer));
          for (const w of writesOf(d)) add(clocks(w));
        }
      }
      if (ts.isCallExpression(n)) add(clocks(fnOf(n.expression)?.body));
      ts.forEachChild(n, go);
    };
    go(e);
    return out;
  }

  return { valueOf, operandKind, physicalProblems, clocks };
}
