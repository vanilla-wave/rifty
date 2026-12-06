// Goal I5 audit: CI test-runner retries, re-rolls of red runs, and merged diffs that raise a
// bound or skip a test without the justification line the goal names. Every rule is a regex
// over API data (code lines as JS tokens); what a rule cannot read is listed, and an unbuilt rule
// keeps I5 from green.
import ts from 'typescript';

/**
 * @typedef {import('./model.mjs').Model} Model
 * @typedef {import('./model.mjs').RunX} RunX
 * @typedef {import('./source.mjs').Source} Source
 * @typedef {import('./source.mjs').Pull} Pull
 * @typedef {import('./source.mjs').PullFile} PullFile
 * @typedef {{ kind: string, where: string, text: string }} Signal
 */

// a runner config at any depth (apps/*/vitest.config.ts is in the gating workspace)
const CONFIG_RE = /(?:^|\/)(?:playwright[\w.-]*\.config|vitest\.(?:config|workspace))\.[cm]?[jt]s$/;
const RETRY_RE = /\bretr(?:ies|y)\s*:\s*([^,}\n]+)/;
const CLI_RETRY_RE = /--retr(?:ies|y)[= ]([^\s"',;]+)/;

/**
 * Retry settings at a main commit: every Playwright/Vitest config in the tree (`retries:` /
 * `retry:`), `--retries` in root package.json scripts and workflow files. Anything but literal 0
 * is a signal;
 * a listing or file not served is unreadable (missing data, not a signal and not a pass).
 * @param {Source} source
 * @param {string} ref
 * @returns {Promise<{ signals: Signal[], unreadable: string[] }>}
 */
export async function retrySettings(source, ref) {
  /** @type {Signal[]} */
  const out = [];
  /** @type {string[]} */
  const unreadable = [];
  const at = `@${ref.slice(0, 9)}`;
  const tree = await source.tree(ref);
  if (tree === null) return { signals: out, unreadable: [`tree${at} not served`] };
  const paths = [
    ...tree.filter((p) => CONFIG_RE.test(p)),
    'package.json',
    ...tree.filter((p) => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(p)),
  ];
  for (const path of paths) {
    const text = await source.file(path, ref);
    if (text === null) {
      unreadable.push(`${path}${at}: listed but not served`);
      continue;
    }
    const yaml = /\.ya?ml$/.test(path);
    text.split('\n').forEach((line, i) => {
      // a commented-out setting is not one
      const src = yaml ? line.replace(/(^|\s)#.*$/, '') : code(line);
      const m = (CONFIG_RE.test(path) ? RETRY_RE : CLI_RETRY_RE).exec(src);
      if (m && m[1].trim().replace(/['"]/g, '') !== '0') {
        out.push({
          kind: 'retries',
          where: `${path}:${i + 1}${at}`,
          text: line.trim(),
        });
      }
    });
  }
  return { signals: out, unreadable };
}

/**
 * Re-roll: attempt n > 1 of a gating run whose attempt n − 1 had a red test job.
 * @param {Model} model
 * @returns {Signal[]}
 */
export function reRolls(model) {
  /** @type {Signal[]} */
  const out = [];
  for (const r of model.runs) {
    if (!r.gating) continue;
    for (const a of r.attempts) {
      const prev = r.attempts.find((x) => x.n === a.n - 1);
      if (prev?.jobs.some((j) => j.red && !j.duplicate)) {
        out.push({
          kind: 're-roll',
          where: `run ${r.id} attempt ${a.n}`,
          text: `${r.head_branch} @ ${r.head_sha.slice(0, 9)}`,
        });
      }
    }
  }
  return out;
}

/**
 * The PR whose branch a `pull_request` run ran for (branch names are reused: by time span).
 * @param {Pull[]} pulls
 * @param {RunX} run
 * @returns {Pull | null | 'ambiguous'}
 */
export function pullOf(pulls, run) {
  if (run.event !== 'pull_request') return null;
  const open = pulls.filter(
    (p) =>
      p.head_ref === run.head_branch &&
      p.created_at <= run.created_at &&
      (p.closed_at === null || run.created_at <= p.closed_at),
  );
  // two open PRs on one branch name (forks' `patch-1`): the one at this head, else unknown
  if (open.length < 2) return open[0] ?? null;
  const at = open.filter((p) => p.head_sha === run.head_sha);
  return at.length === 1 ? at[0] : 'ambiguous';
}

/**
 * A PR's next gating run after its red run, when the diff since that red changes none of the
 * PR's own files: a re-roll by push. flake-sentry (map unit 12) is not shipped, so no main
 * commit closes a flake-sentry issue and its exception never applies.
 * @param {Model} model
 * @param {Source} source
 * @param {Pull[]} pulls
 * @returns {Promise<{ signals: Signal[], unknown: string[] }>}
 */
export async function nextRunsWithoutChange(model, source, pulls) {
  /** @type {Signal[]} */
  const signals = [];
  /** @type {string[]} */
  const unknown = [];
  /** @type {Map<number, RunX[]>} */
  const byPr = new Map();
  for (const r of model.runs) {
    const p = r.gating ? pullOf(pulls, r) : null;
    if (p === 'ambiguous')
      unknown.push(`run ${r.id}: branch ${r.head_branch} names several open PRs`);
    else if (p) byPr.set(p.number, [...(byPr.get(p.number) ?? []), r]);
  }
  const pullByNumber = new Map(pulls.map((p) => [p.number, p]));
  for (const [n, runs] of [...byPr].sort((a, b) => a[0] - b[0])) {
    /** @type {Set<string> | null | undefined} */
    let own;
    for (const red of runs) {
      if (red.redTestJobs.length === 0) continue;
      // "after its red": created once the red was out, not a run raced alongside it
      const seen =
        red.redTestJobs
          .map((j) => String(j.completed_at))
          .sort()
          .at(-1) ?? red.created_at;
      const next = runs.find((r) => r.created_at >= seen && r.id !== red.id);
      if (!next) continue;
      if (own === undefined) {
        const files = await source.pullFiles(/** @type {Pull} */ (pullByNumber.get(n)));
        own = files === null ? null : new Set(files.map((f) => f.filename));
      }
      const cmp = await source.compare(red.head_sha, next.head_sha);
      if (own === null || cmp === null || cmp.files === null) {
        unknown.push(`#${n}: run ${red.id} → ${next.id} (files unavailable)`);
        continue;
      }
      const ownFiles = own;
      if (!cmp.files.some((f) => ownFiles.has(f))) {
        signals.push({
          kind: 'next run, no own change',
          where: `#${n} run ${red.id} → ${next.id}`,
          text: `${red.head_sha.slice(0, 9)} → ${next.head_sha.slice(0, 9)}: ${cmp.files.length} file(s), none of the PR's`,
        });
      }
    }
  }
  return { signals, unknown };
}

// test code only: bounds and skips live in JS/TS (fixtures' data and binaries carry none)
const TEST_PATH_RE =
  /\.(?:test|spec)(?:-[\w-]+)?\.[cm]?[jt]sx?$|(?:^|\/)(?:tests?|__tests__|_?(?:test-)?fixtures?)\/.*\.[cm]?[jt]sx?$/;
const SKIP_RE =
  /\b(?:test|it|describe)(?:\.(?:describe|serial|parallel|concurrent|only))*\.(skip|skipIf|fixme|slow|todo)\b/;
// a list of skipped cases declared as data: a `…SKIP…` constant, a runner's `--skip=` filter
const SKIP_TABLE_RE = /\b[A-Z\d_]*SKIP[A-Z\d_]*\b|--skip=/;
// the parity runner's harness (not its cases) holds test bounds: `DEFAULT_CASE_TIMEOUT_MS = 30_000`
const HARNESS_RE = /^tools\/node-parity-runner\/src\/.*\.[cm]?[jt]sx?$/;
const CAPABILITY_RE = /crossOriginIsolated|typeof\s+SharedArrayBuffer|browserName/;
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
const code = (/** @type {string} */ s) => lex(s, true);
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
const BOUND_HINT_RE = new RegExp(`(?:${BOUND_NAME})\\s*(?::|=(?![=>])|\\()`);
// a global `setTimeout(fn, n)` waits, it bounds nothing (`test.setTimeout(n)` does)
const BOUND_RE = new RegExp(
  `\\b(?!(?<!\\.)(?:set|clear)Timeout\\b)(?:${BOUND_NAME})\\s*(?::|=(?![=>])|\\()`,
  'g',
);
/**
 * Every number in the line's bound value expressions (`timeout: n`, `testTimeout = isCI ? a : b`,
 * `timeoutMs: x ?? n`, `memoryLimitMb: Math.max(n, m)`): from the `:`/`=` to the first `,`/`;`
 * outside brackets or the bracket that closes around it; a call's (`withTimeout(p, 'x', n)`) every
 * argument. Strings dropped.
 */
function boundVals(/** @type {string} */ s) {
  return boundExprs(s).flatMap((e) =>
    (e.match(NUM_RE) ?? []).map((x) => Number(x.replace(/_/g, ''))),
  );
}

/** The line's bound value expressions, strings emptied. */
function boundExprs(/** @type {string} */ s) {
  const src = noStrings(s);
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
  if (!open) return CAPABILITY_RE.test(src.split('\n')[0]) && !namesRunner(lines[0]);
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
  return CAPABILITY_RE.test(src.slice(from, end)) && !namesRunner(lines.slice(0, spans).join('\n'));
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
  return { text, skips };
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
  /** @type {number} */ depth,
  /** @type {boolean} */ args,
) {
  if (/=>|\bfunction\b/.test(src.slice(from))) return -1;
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
 * removed and an added line of one hunk, the same but for the bound's own number, grown), an added
 * `test.slow`/`skip`/`skipIf`/`fixme`/`todo`, an added `retries:`/`retry:` other than 0. Justified
 * only by an added line of the same diff: a bound or slow by measured growth `before … <n>ms …
 * after … <m>ms` (m > n); a skip by its own line reading a capability and naming no
 * CI/runner/lane. fixme/todo/retries never.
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
        /** added lines already listed unreadable */
        const listed = new Set();
        for (const [mine, l] of continuedBounds(lines)) {
          if (mine === '+') listed.add(l);
          unreadable.push(
            `${where}: bound value on the line after its name (${mine}): ${l.trim()}`,
          );
        }
        for (const [mine, l] of orphanNumbers(lines)) {
          if (mine === '+') listed.add(l);
          unreadable.push(
            `${where}: number whose call or name is above the hunk (${mine}): ${l.trim()}`,
          );
        }
        const bound = (/** @type {string} */ l) => boundVals(l).length > 0;
        const blocks = changeBlocks(lines);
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
        // a number ≥ 1000 (a time in ms) grown where no bound name reads it (in code) — a helper's
        // positional timeout (`expectTerminalContains(page, 'x', 30_000)` → `150_000`): what it
        // bounds is not read. Compared with strings emptied (a message edited beside it), spacing
        // and a trailing comma dropped, line by line and, re-wrapped by the formatter, block by block.
        const unnamed = (/** @type {string} */ l) => !BOUND_HINT_RE.test(noStrings(l));
        const bare = (/** @type {string} */ l) =>
          noStrings(l)
            .replace(/\s*([()[\]{},])\s*/g, '$1')
            .replace(/,([)\]}])/g, '$1')
            .replace(/\s+/g, ' ')
            .trim()
            .replace(NUM_RE, '#');
        const nums = (/** @type {string} */ l) =>
          (noStrings(l).match(NUM_RE) ?? []).map((x) => Number(x.replace(/_/g, '')));
        const raised = (/** @type {string} */ was, /** @type {string} */ now) => {
          const n = nums(now);
          return bare(was) === bare(now) && nums(was).some((v, i) => n[i] > v && n[i] >= 1000);
        };
        for (const b of blocks) {
          const olds = b.minus.filter(unnamed);
          const news = b.plus.filter(unnamed);
          const hits = news.filter((l) => !listed.has(l) && olds.some((o) => raised(o, l)));
          for (const l of hits)
            unreadable.push(
              `${where}: a number ≥ 1000 grew where no bound name reads it: ${l.trim()}`,
            );
          if (olds.length !== news.length && raised(olds.join('\n'), news.join('\n')))
            unreadable.push(
              `${where}: a number ≥ 1000 grew in a re-wrapped call no bound name reads: ${flat(news.join(' '))}`,
            );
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
