// Goal I5 merged-diff audit: diffs that raise a bound, skip a test or set retries without the
// justification line the goal names. Code lines read as JS tokens (TypeScript's scanner); what a
// rule cannot account for exactly is listed unreadable, never clean.
import ts from 'typescript';

/**
 * @typedef {import('./source.mjs').PullFile} PullFile
 * @typedef {{ kind: string, where: string, text: string }} Signal
 */

// a runner config at any depth (apps/*/vitest.config.ts is in the gating workspace)
export const CONFIG_RE =
  /(?:^|\/)(?:playwright[\w.-]*\.config|vitest\.(?:config|workspace))\.[cm]?[jt]s$/;
export const RETRY_RE = /\bretr(?:ies|y)\s*:\s*([^,}\n]+)/;

// test code only: bounds and skips live in JS/TS (fixtures' data and binaries carry none)
const TEST_PATH_RE =
  /\.(?:test|spec)(?:-[\w-]+)?\.[cm]?[jt]sx?$|(?:^|\/)(?:tests?|__tests__|_?(?:test-)?fixtures?)\/.*\.[cm]?[jt]sx?$/;
const SKIP_RE =
  /\b(?:test|it|describe)(?:\.(?:describe|serial|parallel|concurrent|only))*\.(skip|skipIf|runIf|fixme|slow|todo)\b/;
// a list of skipped cases declared as data: a `…SKIP…` constant, a runner's `--skip=` filter
const SKIP_TABLE_RE = /\b[A-Z\d_]*SKIP[A-Z\d_]*\b|--skip=/;
// the parity runner's harness (not its cases) holds test bounds: `DEFAULT_CASE_TIMEOUT_MS = 30_000`
const HARNESS_RE = /^tools\/node-parity-runner\/src\/.*\.[cm]?[jt]sx?$/;
// every blocking browser lane runs Chromium: a skip on it (`=== 'chromium'`, `!== 'webkit'`) runs
// in none (goal: ≥ 1 blocking lane)
const ON_CHROMIUM_RE =
  /\bbrowserName\s*(?:===?\s*['"`]chromium['"`]|!==?\s*['"`](?!chromium['"`]))|['"`](?:chromium['"`]\s*===?|(?!chromium['"`])[\w-]+['"`]\s*!==?)\s*browserName\b/;
const onChromium = (/** @type {string} */ text) => ON_CHROMIUM_RE.test(code(text));
const CAPABILITY_RE = /crossOriginIsolated|typeof\s+SharedArrayBuffer|browserName/;
/**
 * Whether a skip condition (code, strings emptied) reads a capability. It runs in Node (Vitest
 * `environment: 'node'`, Playwright's runner), where `crossOriginIsolated` is never true: a read
 * outside a page's own `evaluate(…)` skips everywhere, whatever else the condition reads.
 * @param {string} cond
 */
function capability(cond) {
  let runner = cond;
  for (let m = /\bevaluate\s*\(/.exec(runner); m; m = /\bevaluate\s*\(/.exec(runner)) {
    let i = m.index + m[0].length;
    for (let depth = 0; i < runner.length; i++) {
      if ('([{'.includes(runner[i])) depth++;
      else if (')]}'.includes(runner[i]) && depth-- === 0) break;
    }
    runner = runner.slice(0, m.index) + runner.slice(i + 1);
  }
  return CAPABILITY_RE.test(cond) && !/crossOriginIsolated/.test(runner);
}
// CI in any flag spelling (`CI`, `isCI`, `IS_CI`, `inCi`), GitHub Actions, runner, lane
const NAMES_RUNNER_RE = /\b(?:ci|runners?|lanes?|github actions)\b/i;
/** Whether `text` names CI/runner/lane in any identifier spelling (`isCI`, `RUNNER_OS`, `isNodeLane`). */
const namesRunner = (/** @type {string} */ text) =>
  NAMES_RUNNER_RE.test(text.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/_/g, ' '));
const MEASURED_RE =
  /\bbefore\b[^\n]*?(\d+(?:\.\d+)?)\s*(ms|s|min)\b[^\n]*?\bafter\b[^\n]*?(\d+(?:\.\d+)?)\s*(ms|s|min)\b/i;
const UNIT_MS = /** @type {Record<string, number>} */ ({ ms: 1, s: 1000, min: 60_000 });
const NUM_RE = /(?<![\w$.])\d[\d_]*(?:\.\d+)?/g; // not a digit of a name (`p95`, `T_V1`)

/** Work growth: a `before … <n><unit> … after … <m><unit>` line with after > before. */
const grew = (/** @type {string} */ line) => {
  const m = MEASURED_RE.exec(line);
  if (!m) return false;
  return Number(m[3]) * UNIT_MS[m[4].toLowerCase()] > Number(m[1]) * UNIT_MS[m[2].toLowerCase()];
};
/**
 * A line as JS tokens (TypeScript's scanner: quotes inside comments, `//` inside strings, regex
 * aside): comments dropped; `strings: false` empties every string/template literal to `''`.
 * @param {string} line
 * @param {boolean} strings
 */
function lex(line, strings, errors = { count: 0 }) {
  // a block comment's inner line (`* timeout: 1000`) or its close (`*/ code`): the comment part is no code
  const text = line.replace(/^[ \t]*\*(?!\/).*$/gm, '').replace(/^[ \t]*\*\//gm, '');
  const s = ts.createScanner(
    ts.ScriptTarget.Latest,
    false,
    ts.LanguageVariant.Standard,
    text,
    () => {
      errors.count++;
    },
  );
  let out = '';
  let depth = 0;
  let prev = K.Unknown;
  /** @type {number[]} brace depth at each open `${` */
  const tpl = [];
  for (let k = s.scan(); k !== K.EndOfFileToken; k = s.scan()) {
    if (k === K.CloseBraceToken && tpl.at(-1) === depth) k = s.reScanTemplateToken(false);
    // `/` where no operand ends: a regex literal, its quotes no string
    const operand =
      ENDS_OPERAND.has(prev) || (prev > K.LastReservedWord && ts.tokenIsIdentifierOrKeyword(prev));
    if ((k === K.SlashToken || k === K.SlashEqualsToken) && !operand) k = s.reScanSlashToken();
    if (k === K.SingleLineCommentTrivia || k === K.MultiLineCommentTrivia) {
      out += s.getTokenText().replace(/[^\n]/g, '') || ' ';
      continue;
    }
    if (k !== K.WhitespaceTrivia && k !== K.NewLineTrivia) prev = k;
    if (k === K.OpenBraceToken) depth++;
    else if (k === K.CloseBraceToken) depth--;
    else if (k === K.TemplateHead) tpl.push(depth);
    else if (k === K.TemplateTail) tpl.pop();
    // an emptied literal keeps its line breaks: callers count the lines a call spans
    out +=
      !strings && LITERALS.has(k)
        ? `''${s.getTokenText().replace(/[^\n]/g, '')}`
        : s.getTokenText();
  }
  return out;
}
const K = ts.SyntaxKind;
const ENDS_OPERAND = new Set([
  K.Identifier,
  K.NumericLiteral,
  K.BigIntLiteral,
  K.StringLiteral,
  K.NoSubstitutionTemplateLiteral,
  K.TemplateTail,
  K.RegularExpressionLiteral,
  K.CloseParenToken,
  K.CloseBracketToken,
  K.CloseBraceToken,
  K.ThisKeyword,
  K.TrueKeyword,
  K.FalseKeyword,
  K.NullKeyword,
  K.PlusPlusToken,
  K.MinusMinusToken,
]);
const LITERALS = new Set([
  K.StringLiteral,
  K.NoSubstitutionTemplateLiteral,
  K.TemplateHead,
  K.TemplateMiddle,
  K.TemplateTail,
]);
/** Code of a line: comments (edited alongside a bound or not) never hide or move it. */
export const code = (/** @type {string} */ s) => lex(s, true);
/** The scanner reads the line alone without an error (no string or regex left open). */
const lexable = (/** @type {string} */ s) => {
  const errors = { count: 0 };
  lex(s, true, errors);
  return errors.count === 0;
};
const noStrings = (/** @type {string} */ s) => lex(s, false);
const flat = (/** @type {string} */ s) => code(s).replace(/\s+/g, ' ').trim();
const shape = (/** @type {string} */ s) => flat(s).replace(NUM_RE, '#');
// a bound's name: timeout/budget/deadline/memory limit anywhere in it, a time in ms (`RUN_CAP_MS`,
// `harnessMs`), or an upper assertion (`toBeLessThan(`); then its value after `:`/`=`/`(`
const BOUND_NAME =
  '\\w*(?:[Tt]imeout|TIMEOUT|[Bb]udget|BUDGET|[Dd]eadline|DEADLINE|[Mm]emory_?[Ll]imit|MEMORY_?LIMIT)\\w*' +
  '|\\w*[a-z\\d]Ms|\\w*_MS|toBeLessThan(?:OrEqual)?';
// a key quoted (`"memoryLimitMb":32` in a JSON frame, `{ 'timeoutMs': n }`) is a name too
const BOUND_HINT_RE = new RegExp(`(?:${BOUND_NAME})["'\`]?\\s*(?::|=(?![=>])|\\()`);
// a global `setTimeout(fn, n)` waits, it bounds nothing (`test.setTimeout(n)` does)
const BOUND_RE = new RegExp(
  `\\b(?!(?<!\\.)(?:set|clear)Timeout\\b)(?:${BOUND_NAME})["'\`]?\\s*(?::|=(?![=>])|\\()`,
  'g',
);
/**
 * Every number in the line's bound value expressions (`timeout: n`, `testTimeout = isCI ? a : b`,
 * `timeoutMs: x ?? n`, `memoryLimitMb: Math.max(n, m)`): from the `:`/`=` to the first `,`/`;`
 * outside brackets or the bracket that closes around it; a call's (`withTimeout(p, 'x', n)`) every
 * argument. Strings dropped.
 */
function boundVals(/** @type {string} */ s, strings = false) {
  return boundExprs(s, strings).flatMap((e) =>
    (e.match(NUM_RE) ?? []).map((x) => Number(x.replace(/_/g, ''))),
  );
}

/** Bound values named inside the line's strings: options a harness runs (`'{ timeoutMs: 1500 }'`). */
function stringBoundVals(/** @type {string} */ s) {
  const outside = boundVals(s);
  return boundVals(s, true).filter((v) => {
    const i = outside.indexOf(v);
    if (i < 0) return true;
    outside.splice(i, 1);
    return false;
  });
}

/** The line's bound value expressions, strings emptied unless `strings`. */
function boundExprs(/** @type {string} */ s, strings = false) {
  const src = strings ? code(s) : noStrings(s);
  return [...src.matchAll(BOUND_RE)].map((m) => {
    const from = /** @type {number} */ (m.index) + m[0].length;
    return src.slice(from, exprEnd(src, from, m[0].endsWith('(')));
  });
}
const NON_MONOTONE_RE = /[-/%]/;

/**
 * End of the expression starting at `from`: the first `,`/`;` outside brackets (a call's arguments:
 * `;` only) or the bracket closing around it.
 */
function exprEnd(
  /** @type {string} */ src,
  /** @type {number} */ from,
  /** @type {boolean} */ args = false,
) {
  let i = from;
  for (let depth = 0; i < src.length; i++) {
    const ch = src[i];
    if ('([{'.includes(ch)) depth++;
    else if (')]}'.includes(ch) && depth-- === 0) break;
    else if (((ch === ',' && !args) || ch === ';') && depth === 0) break;
  }
  return i;
}

/**
 * A skip conditioned on a capability read and naming no CI/runner/lane: `test.skip(<cond>, …)` /
 * `it.skipIf(<cond>)` whose condition reads one, the call read across the lines it spans; a skip
 * as a value (`crossOriginIsolated ? it : it.skip`) by its own line. Unconditional: a skipped
 * declaration (`test.skip(title, body)`, `it.skip(…)`, `describe…skip(…)`), `test.skip()`, a
 * call that does not close within the lines read.
 * @param {string[]} lines the added line and the ones after it in the hunk
 */
function skipJustified(lines) {
  const src = noStrings(lines.join('\n'));
  const s = SKIP_RE.exec(src);
  if (!s) return false;
  const after = s.index + s[0].length;
  const open = /^\s*\(/.exec(src.slice(after));
  if (!open)
    return capability(src.split('\n')[0]) && !namesRunner(lines[0]) && !onChromium(lines[0]);
  // `describe…skip(…)` declares a skipped group: never conditional
  if (s[1] === 'skip' && /\bdescribe\b/.test(s[0])) return false;
  const from = after + open[0].length;
  let close = from;
  for (let depth = 0; close < src.length; close++) {
    if ('([{'.includes(src[close])) depth++;
    else if (')]}'.includes(src[close]) && depth-- === 0) break;
  }
  if (close === src.length) return false; // the call does not end where it can be read
  const spans = src.slice(0, close).split('\n').length;
  const end = exprEnd(src, from);
  // `test.skip(title, body)` declares a skipped test; Playwright's conditional form is
  // `test.skip(cond[, description])`
  if (src[end] === ',' && /=>|\bfunction\b/.test(src.slice(end + 1, exprEnd(src, end + 1))))
    return false;
  const call = lines.slice(0, spans).join('\n');
  return capability(src.slice(from, end)) && !namesRunner(call) && !onChromium(call);
}

/**
 * A skip call from `lines[0]`: how many lines it spans (all read when it does not close) and its
 * code over them, strings kept. Equal code on both sides of a hunk = the skip moved, not added. A
 * declaration (`test.skip(title, body)`, curried `skipIf(c)(title, body)`) spans to its title's end:
 * an edit of the body does not touch the skip.
 * @param {string[]} lines
 */
function skipCall(lines) {
  const src = noStrings(lines.join('\n'));
  const s = SKIP_RE.exec(src);
  let end = s ? s.index + s[0].length : src.length;
  // the skip's own call, then a curried one (`it.skipIf(cond)(title, …)`)
  for (let call = 0; call < 2; call++) {
    const paren = /^\s*\(/.exec(src.slice(end));
    if (!paren) break;
    const from = end + paren[0].length;
    const title = exprEnd(src, from);
    if (
      src[title] === ',' &&
      /=>|\bfunction\b/.test(src.slice(title + 1, exprEnd(src, title + 1)))
    ) {
      end = title;
      break;
    }
    end = from;
    for (let depth = 0; end < src.length; end++) {
      if ('([{'.includes(src[end])) depth++;
      else if (')]}'.includes(src[end]) && depth-- === 0) break;
    }
    end++;
  }
  const n = src.slice(0, end).split('\n').length; // unclosed: every line read
  return { n, text: flat(lines.slice(0, n).join('\n')) };
}

/**
 * One side of a hunk as it reads: its lines, which are its own change (`own`), and which follow a
 * change of the other side (`gap`: a line removed or added just before).
 * @param {string[]} lines hunk lines with their ` `/`-`/`+` prefix
 * @param {string} mine `-` or `+`
 */
function side(lines, mine) {
  /** @type {string[]} */
  const text = [];
  /** @type {boolean[]} */
  const own = [];
  /** @type {boolean[]} */
  const gap = [];
  let pending = false;
  for (const raw of lines) {
    if (raw.startsWith('\\')) continue;
    if (raw.startsWith(mine === '+' ? '-' : '+')) {
      pending = true;
      continue;
    }
    text.push(raw.slice(1));
    own.push(raw.startsWith(mine));
    gap.push(pending);
    pending = false;
  }
  /** Skip calls the change touches: a line of the call is its own, or a change sits inside it. */
  const skips = () =>
    text.flatMap((l, i) => {
      if (!SKIP_RE.test(noStrings(l))) return [];
      const call = skipCall(text.slice(i, i + 6));
      const touched =
        own.slice(i, i + call.n).some(Boolean) || gap.slice(i + 1, i + call.n).some(Boolean);
      return touched ? [{ i, ...call }] : [];
    });
  return { text, own, skips };
}

/**
 * A line setting runner retries above 0. In a runner config any value but 0 counts; in test code
 * only a number or a ternary outside a string literal (`{ retry: 2 }`, `configure({ retries: 1 })`)
 * — an app's retry policy (`retry: { … }`, `retry: async …`) or a message/fixture string is not.
 * @param {string} line
 * @param {boolean} config
 */
function runnerRetry(line, config) {
  // test code: a `retry:` inside a message or fixture string is not one
  const m = RETRY_RE.exec(config ? code(line) : noStrings(line));
  if (!m) return false;
  const value = m[1].trim().replace(/['"]/g, '');
  if (value === '0' || value === 'false') return false;
  if (config) return true;
  // test code: an app's retry policy object or function is not a count
  return (
    !/^(?:\{|async\b|function\b)/.test(value) && (/^[\d_]+$/.test(value) || value.includes('?'))
  );
}

/**
 * Where a bound's value read from `from` stands at the line's end: its bracket depth while open,
 * -1 once a `,`/`;`/closing bracket ends it or a callback (`setTimeout(() => {`) takes it over.
 */
function valueOpen(
  /** @type {string} */ src,
  /** @type {number} */ from,
  /** @type {number} */ open,
  /** @type {boolean} */ args,
) {
  if (/=>|\bfunction\b/.test(src.slice(from))) return -1;
  let depth = open;
  for (let i = from; i < src.length; i++) {
    const ch = src[i];
    if ('([{'.includes(ch)) depth++;
    else if (')]}'.includes(ch) && depth-- === 0) return -1;
    else if (((ch === ',' && !args) || ch === ';') && depth === 0) return -1;
  }
  return depth;
}

/**
 * Changed lines carrying a number inside a bound's value that runs past its name's line
 * (`test.setTimeout(`, `timeout: isCI`, `= Math.max(` ending it): not paired, not read.
 * @param {string[]} lines hunk lines with prefix
 * @returns {Array<[string, string]>} [prefix, line]
 */
function continuedBounds(lines) {
  /** @type {Array<[string, string]>} */
  const out = [];
  for (const mine of ['-', '+']) {
    let depth = -1;
    let args = false;
    for (const raw of lines) {
      if (raw.startsWith(mine === '-' ? '+' : '-')) continue;
      const src = noStrings(raw.slice(1));
      if (depth >= 0) {
        if (raw.startsWith(mine) && src.match(NUM_RE)) out.push([mine, raw.slice(1)]);
        depth = valueOpen(src, 0, depth, args);
        continue;
      }
      const m = [...src.matchAll(BOUND_RE)].at(-1);
      if (!m) continue;
      args = m[0].endsWith('(');
      depth = valueOpen(src, /** @type {number} */ (m.index) + m[0].length, 0, args);
    }
  }
  return out;
}

/**
 * Changed lines that are only a number, no bracket opened inside the hunk enclosing them: an
 * argument or value whose call/name sits above the hunk's context (`withTimeout(…` 12 lines up)
 * is not read.
 * @param {string[]} lines hunk lines with prefix
 * @returns {Array<[string, string]>} [prefix, line]
 */
function orphanNumbers(lines) {
  /** @type {Array<[string, string]>} */
  const out = [];
  for (const mine of ['-', '+']) {
    let open = 0;
    for (const raw of lines) {
      if (raw.startsWith(mine === '-' ? '+' : '-')) continue;
      const src = noStrings(raw.slice(1));
      if (raw.startsWith(mine) && open === 0 && /^\s*\d[\d_]*(?:\.\d+)?\s*,?\s*$/.test(src))
        out.push([mine, raw.slice(1)]);
      for (const ch of src) {
        if ('([{'.includes(ch)) open++;
        else if (')]}'.includes(ch) && open > 0) open--;
      }
    }
  }
  return out;
}

/**
 * Removed and added numbers, equal ones cancelled one for one: `was → now` when a removed one is
 * left with no added one or, `named` (the added side brings a new name), with any (replaced by a
 * name, the added one another check's), or a larger added one is left (grown), else ''.
 * @param {number[]} was
 * @param {number[]} now
 * @param {boolean} named
 */
function grownOrGone(was, now, named = false) {
  const rest = [...was];
  const left = now.filter((n) => {
    const i = rest.indexOf(n);
    if (i < 0) return true;
    rest.splice(i, 1);
    return false;
  });
  // grown: over the smallest removed one, whichever added copy cancelled it (a new test copying
  // the old value must not hide the raise beside it)
  const min = Math.min(...was);
  return (rest.length && (named || !left.length)) || left.some((n) => n > min)
    ? `${was.join(', ')} → ${left.join(', ') || 'none'}`
    : '';
}

/** Titles of the tests/groups the lines declare: `it('t', …`, or `it(` with the title next line. */
const timeoutNamed = (/** @type {string} */ s) =>
  [...noStrings(s).matchAll(BOUND_RE)].some((m) => /timeout|budget/i.test(m[0]));
const RUNNER_CALLEE_RE =
  /(?:^|[^\w$.])(?:it|test|describe|bench|beforeEach|afterEach|beforeAll|afterAll)(?:\.\w+)*$/;
// a chain, `.each(table)`/`.for(table)` included: `it.each([1, 2])('row %i', …`
const CHAIN = '(?:\\.(?:each|for)\\s*\\([^()]*\\)|\\.\\w+)*';
const DECL_OPEN = `\\b(?:it|test|describe|bench)${CHAIN}\\s*\\(\\s*`;
const TABLE_RE = /\.(?:each|for)\s*\([^()]*\)$/;
/** Callee of the call whose `(` encloses `src[at]` (strings emptied); null when it opens above. */
function calleeAt(/** @type {string} */ src, /** @type {number} */ at) {
  for (let i = at - 1, depth = 0; i >= 0; i--) {
    if (')]}'.includes(src[i])) depth++;
    else if ('([{'.includes(src[i]) && depth-- === 0)
      return src[i] === '('
        ? /[\w$.]*$/.exec(src.slice(0, i).trimEnd().replace(TABLE_RE, ''))?.[0] || null
        : '';
  }
  return null;
}

/** A declaration's arguments after its title carry a budget: a timeout option, a number, a name. */
function declBudget(/** @type {string} */ rest) {
  const src = noStrings(rest);
  const args = /** @type {string[]} */ ([]);
  let [from, i] = [0, 0];
  for (let depth = 0; i < src.length; i++) {
    if ('([{'.includes(src[i])) depth++;
    else if (')]}'.includes(src[i]) && depth-- === 0) break;
    else if (src[i] === ',' && depth === 0) {
      args.push(src.slice(from, i).trim());
      from = i + 1;
    }
  }
  args.push(src.slice(from, i).trim());
  const fn = args.findIndex((a) => /=>|^(?:async\s+)?function\b/.test(a));
  // the call closes on this line with no arrow: its last argument is the callback
  const opts = fn >= 0 ? args.slice(0, fn) : i < src.length ? args.slice(0, -1) : args;
  return opts.some((a) => /^\d[\d_]*$|^[A-Za-z_$][\w$.]*$/.test(a) || timeoutNamed(a));
}

/**
 * A runner budget `text[i]` (one side of a hunk) sets, not an operation's `{ timeout }`: a test or
 * group's options (`describe(t, ROW_BUDGET, …`, `it(t, { timeout }, …`, the line after a title), a
 * last argument closing a test/hook call, `test.setTimeout(n)`, `testTimeout:`/`hookTimeout:`,
 * `configure`/`setConfig({ timeout })`; in a runner config any timeout-named bound.
 */
function runnerBudget(/** @type {string[]} */ text, /** @type {number} */ i, config = false) {
  if (config) return timeoutNamed(text[i]);
  const all = noStrings(text.slice(0, i + 1).join('\n'));
  const base = all.lastIndexOf('\n') + 1;
  const src = all.slice(base);
  const named =
    /(?:^|[^\w$.])(?:test|t|testInfo|test\.info\(\))\.setTimeout\s*\(\s*[^\s)]|\b(?:test|hook|teardown)Timeout\s*:|\b(?:configure|setConfig)\s*\(\s*\{[^}]*\btimeout\b/i;
  if (named.test(src)) return true;
  // `}, 12_000)`, `run(), 30_000)`, `beforeAll(f, n)`; a `}` one whose call opens above: counted
  for (const m of src.matchAll(/(\}\s*)?,\s*(?:(\d[\d_]*)|\{[^{}]*\btimeout\s*:[^{}]*\})\s*\)/g)) {
    if (m[2] && Number(m[2].replace(/_/g, '')) < 1000) continue;
    const callee = calleeAt(all, base + /** @type {number} */ (m.index) + m[0].length - 1);
    if (callee === null ? m[1] : RUNNER_CALLEE_RE.test(callee)) return true;
  }
  const d = new RegExp(`${DECL_OPEN}(['"\`])(?:\\\\.|(?!\\1).)*\\1\\s*,(.*)$`).exec(code(text[i]));
  if (d) return declBudget(d[2]);
  return (
    i >= 2 &&
    /^\s*(['"`]).*\1\s*,\s*$/.test(code(text[i - 1])) &&
    new RegExp(`${DECL_OPEN}$`).test(code(text[i - 2])) &&
    declBudget(code(text[i]))
  );
}

/** `text[i]` declares a test (not a group or step): `it('t', …`, or `it(` titled next line. */
function declaresTest(/** @type {string[]} */ text, /** @type {number} */ i) {
  const m = new RegExp(`\\b(?:it|test)(${CHAIN})\\s*\\(\\s*(.*)$`).exec(code(text[i]));
  if (!m || /describe|step|configure|setTimeout|use|extend|info/.test(m[1].replace(/\(.*\)/, '')))
    return false;
  return /^['"`]/.test(m[2] || code(text[i + 1] ?? '').trim());
}

/**
 * Runs of removed/added lines between context lines: a removed and an added line pair only
 * inside one.
 * @param {string[]} lines hunk lines with prefix
 */
function changeBlocks(lines) {
  /** @type {Array<{ minus: string[], plus: string[] }>} */
  const out = [];
  let open = false;
  for (const l of lines) {
    if (l.startsWith('\\')) continue; // `\ No newline at end of file` is no context
    if (!l.startsWith('-') && !l.startsWith('+')) {
      open = false;
      continue;
    }
    if (!open) out.push({ minus: [], plus: [] });
    open = true;
    out[out.length - 1][l[0] === '-' ? 'minus' : 'plus'].push(l.slice(1));
  }
  return out;
}

/** `lines` less those matched, one for one, by the same code in `other`. */
function unmatched(/** @type {string[]} */ lines, /** @type {string[]} */ other) {
  const left = other.map(flat);
  return lines.filter((l) => {
    const i = left.indexOf(flat(l));
    if (i < 0) return true;
    left.splice(i, 1);
    return false;
  });
}

/** Whether a bound number of `now` exceeds its place in `was`. */
function grows(/** @type {string} */ was, /** @type {string} */ now) {
  const before = boundVals(was);
  return boundVals(now).some((v, i) => v > before[i]);
}

/**
 * Added lines no one-to-one pairing with removed ones leaves without a grown bound number: as
 * many as a maximum pairing of not-grown (old, new) pairs falls short of min(|olds|, |news|).
 * Surplus added lines are new bounds, not raised ones.
 * @param {string[]} olds
 * @param {string[]} news
 */
function raisedOver(olds, news) {
  const ok = (/** @type {number} */ p, /** @type {number} */ m) => !grows(olds[m], news[p]);
  /** @type {Array<number | undefined>} old index → new index */
  const owner = [];
  const take = (/** @type {number} */ p, /** @type {Set<number>} */ seen) => {
    for (let m = 0; m < olds.length; m++) {
      if (seen.has(m) || !ok(p, m)) continue;
      seen.add(m);
      const q = owner[m];
      if (q === undefined || take(q, seen)) {
        owner[m] = p;
        return true;
      }
    }
    return false;
  };
  const unpaired = news.filter((_, p) => !take(p, new Set()));
  return unpaired.slice(0, Math.min(olds.length, news.length) - (news.length - unpaired.length));
}

/**
 * Merged-diff signals of one PR: a raised numeric timeout/budget/deadline/`memoryLimitMb` (a
 * removed and an added line of one hunk, the same but for the bound's own number, grown), a timeout
 * added over the runner default (`added bound`), an added
 * `test.slow`/`skip`/`skipIf`/`runIf`/`fixme`/`todo`, an added `retries:`/`retry:` other than 0. Justified
 * only by an added line of the same diff: a bound or slow by measured growth `before … <n>ms …
 * after … <m>ms` (m > n); a skip by its own line reading a capability and naming no
 * CI/runner/lane. fixme/todo/retries never; `runIf` (a skip on `!cond`, the polarity the capability
 * reads do not judge) never.
 * @param {number} pr
 * @param {PullFile[]} files
 * @returns {{ signals: Signal[], unreadable: string[] }}
 */
export function auditDiff(pr, files) {
  /** @type {Signal[]} */
  const signals = [];
  /** @type {string[]} */
  const unreadable = [];
  const added = files.flatMap((f) => (f.patch ?? '').split('\n').filter((l) => l.startsWith('+')));
  const measured = added.some(grew);
  for (const f of files) {
    if (![TEST_PATH_RE, CONFIG_RE, HARNESS_RE].some((re) => re.test(f.filename))) continue;
    if (f.patch === null) {
      unreadable.push(`#${pr} ${f.filename}: patch not served`);
      continue;
    }
    for (const hunk of f.patch.split(/^(?=@@)/m)) {
      const [header, ...lines] = hunk.startsWith('@@')
        ? hunk.split('\n')
        : ['', ...hunk.split('\n')];
      const minus = lines.filter((l) => l.startsWith('-')).map((l) => l.slice(1));
      const plus = lines.filter((l) => l.startsWith('+')).map((l) => l.slice(1));
      const where = `#${pr} ${f.filename}`;
      // a declared skip table (`WORKBENCH_SKIPPED = { row: why }`, `--skip=`) the hunk sits in or
      // names on any line, grown: which row is new is not read
      if (plus.length && [header, ...lines].some((l) => SKIP_TABLE_RE.test(l)))
        unreadable.push(`${where}: skip table changed`);
      if (!measured) {
        // Every bound-hinted line takes part, kept-as-is copies too (a new test copying an old
        // value must not cancel the old line's pair). A bound line the scanner cannot read alone
        // (moved lines aside), or a change of form among the hinted lines (title edited, test
        // split, a number for a name) has no reliable pair: unreadable, never clean.
        const hinted = (/** @type {string} */ l) => BOUND_HINT_RE.test(l);
        const was = minus.filter(hinted);
        const now = plus.filter(hinted);
        for (const l of [...unmatched(was, plus), ...unmatched(now, minus)].filter(
          (x) => !lexable(x),
        ))
          unreadable.push(`${where}: bound line the scanner cannot read alone: ${l.trim()}`);
        const shapesWas = new Set(was.map(shape));
        const shapesNow = new Set(now.map(shape));
        if (
          was.length &&
          now.length &&
          [...shapesWas, ...shapesNow].some((x) => !shapesWas.has(x) || !shapesNow.has(x))
        )
          unreadable.push(
            `${where}: bound lines changed form (${was.length} removed / ${now.length} added)`,
          );
        // a bound whose value sits on the line after its name (`test.setTimeout(` / `timeout:`
        // ending a line): a changed number there is not read
        /** `-`/`+` lines already listed unreadable */
        const listed = new Set();
        for (const [mine, l] of continuedBounds(lines)) {
          listed.add(mine + l);
          unreadable.push(
            `${where}: bound value on the line after its name (${mine}): ${l.trim()}`,
          );
        }
        for (const [mine, l] of orphanNumbers(lines)) {
          listed.add(mine + l);
          unreadable.push(
            `${where}: number whose call or name is above the hunk (${mine}): ${l.trim()}`,
          );
        }
        const bound = (/** @type {string} */ l) => boundVals(l).length > 0;
        const blocks = changeBlocks(lines);
        // a runner budget added where the default applied: a raise over the implicit default.
        // Per hunk (a bound moved between blocks is no new one): budgets added beyond those
        // removed and the tests the hunk adds (each may bring its own); a new file brings its own.
        const config = CONFIG_RE.test(f.filename);
        const [rm, ad] = ['-', '+'].map((mine) => {
          const { text, own } = side(lines, mine);
          const mineIdx = text.flatMap((_, i) => (own[i] ? [i] : []));
          return {
            budgets: mineIdx.filter((i) => runnerBudget(text, i, config)).map((i) => text[i]),
            tests: mineIdx.filter((i) => declaresTest(text, i)).length,
          };
        });
        const surplus = /^@@ -0,0 /.test(header)
          ? 0
          : ad.budgets.length - rm.budgets.length - Math.max(0, ad.tests - rm.tests);
        const gone = rm.budgets.map(shape);
        const left = ad.budgets.filter((l) => {
          const i = gone.indexOf(shape(l));
          if (i >= 0) gone.splice(i, 1);
          return i < 0;
        });
        if (surplus > 0)
          for (const l of left.slice(-surplus))
            signals.push({ kind: 'added bound', where, text: l.trim() });
        for (const sh of new Set(now.filter(bound).map(shape))) {
          const of = (/** @type {string[]} */ ls) => ls.filter((l) => bound(l) && shape(l) === sh);
          const o = of(was);
          const n = of(now);
          if (!o.length) continue;
          // a number under `/` `-` `%` shrinks as the bound grows: not comparable by its numbers
          if ([...o, ...n].some((l) => NON_MONOTONE_RE.test(boundExprs(l).join(' ')))) {
            if (new Set([...o, ...n].map(flat)).size > 1)
              unreadable.push(`${where}: \`${sh}\` bound not monotone in its numbers`);
            continue;
          }
          const per = blocks.map((b) => [of(b.minus), of(b.plus)]);
          for (const [bo, bn] of per) {
            if (!bo.length || !bn.length) continue;
            const raised = raisedOver(bo, bn);
            for (const line of raised)
              signals.push({
                kind: 'raised bound',
                where,
                text: `${bo[0].trim()} → ${line.trim()}`,
              });
            // more than one line a side: which removed line an added one replaced is unknown
            // (tests regrouped, swapped) — a pairing with a grown number is possible, so neither
            // raised nor not
            if (
              !raised.length &&
              Math.max(bo.length, bn.length) > 1 &&
              bn.some((p) => bo.some((m) => grows(m, p)))
            )
              unreadable.push(
                `${where}: ${bo.length} removed / ${bn.length} added \`${sh}\` pair ambiguously`,
              );
          }
          // one block lost bound lines, another gained some (a test moved, its bound with it):
          // which pairs is unknown
          if (
            per.some(([bo, bn]) => bo.length > bn.length) &&
            per.some(([bo, bn]) => bn.length > bo.length) &&
            n.some((p) => o.some((m) => grows(m, p)))
          )
            unreadable.push(`${where}: \`${sh}\` bound lines move across change blocks`);
        }
        // numbers ≥ 1000 (a time in ms) in a change block's code no bound name reads (a helper's
        // positional timeout, a race timer's `setTimeout(reject, n)`, a number replaced by a
        // constant): equal ones cancel one for one; a removed one left over with no added one left
        // (replaced by a name) or with a larger one left (grown) is not read. Strings emptied;
        // however the block is wrapped or whatever else it edits.
        const unnamed = (/** @type {string} */ mine) => (/** @type {string} */ l) =>
          boundVals(l).length === 0 && !listed.has(mine + l);
        const big = (/** @type {string[]} */ ls) =>
          ls.flatMap((l) =>
            (noStrings(l).match(NUM_RE) ?? [])
              .map((x) => Number(x.replace(/_/g, '')))
              .filter((n) => n >= 1000),
          );
        const names = (/** @type {string} */ l) =>
          noStrings(l).match(/(?<![\w$])[A-Za-z_$][\w$]*/g) ?? [];
        for (const b of blocks) {
          // a block only removing (a test deleted) raises nothing
          if (!b.plus.length) continue;
          // removed bound lines no added bound line takes over (`{ timeout: n }` → a helper's
          // position) count as unnamed: their numbers went somewhere
          const named = b.plus.some((l) => boundVals(l).length > 0);
          const was = new Set(b.minus.flatMap(names));
          const left = grownOrGone(
            big(b.minus.filter((l) => !listed.has(`-${l}`) && (!named || unnamed('-')(l)))),
            big(b.plus.filter(unnamed('+'))),
            b.plus.some((l) => names(l).some((x) => !was.has(x))),
          );
          if (left)
            unreadable.push(`${where}: numbers ≥ 1000 no bound name reads changed (${left})`);
          // a bound inside a string the harness runs (`'{ timeoutMs: 1500 }'`): same rule, any size;
          // a line the scanner cannot read is listed already
          const inStrings = grownOrGone(
            b.minus.filter(lexable).flatMap(stringBoundVals),
            b.plus.filter(lexable).flatMap(stringBoundVals),
          );
          if (inStrings) unreadable.push(`${where}: bound inside a string changed (${inStrings})`);
        }
      }
      // exact code, not shape (`retries: 0` → `retries: 2` is a change, not a move), a removed
      // copy consumed one for one
      const removedCode = minus.map(flat);
      for (const raw of lines) {
        if (!raw.startsWith('+')) continue;
        const line = raw.slice(1);
        if (!runnerRetry(line, CONFIG_RE.test(f.filename))) continue;
        const was = removedCode.indexOf(flat(line));
        if (was >= 0) removedCode.splice(was, 1);
        else signals.push({ kind: 'retries', where, text: line.trim() });
      }
      // skip calls as the hunk reads after the change (context and added lines) that the change
      // touches; one whose whole code a removed call had (consumed one for one) moved
      const removed = side(lines, '-')
        .skips()
        .map((c) => c.text);
      const after = side(lines, '+');
      for (const call of after.skips()) {
        const was = removed.indexOf(call.text);
        if (was >= 0) {
          removed.splice(was, 1);
          continue;
        }
        const read = after.text.slice(call.i, call.i + 6);
        const kind = /** @type {RegExpExecArray} */ (SKIP_RE.exec(noStrings(read[0])))[1];
        const ok =
          kind === 'slow'
            ? measured
            : (kind === 'skip' || kind === 'skipIf') && skipJustified(read);
        if (!ok) signals.push({ kind: `added ${kind}`, where, text: read[0].trim() });
      }
    }
  }
  return { signals, unreadable };
}
