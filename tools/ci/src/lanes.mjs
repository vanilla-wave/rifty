// Job → lane, and a red test job's log → its failing test ids. Rules, not judgment:
// an unknown job name in the gating workflow is reported, never guessed (goal I2 counts test jobs).

/** @typedef {'change-scope' | 'static' | 'build' | 'node' | 'browser' | 'gate'} GatingLane */

/** Gating-workflow job name → lane. First match wins; matrix children carry `(…)`. */
export const GATING_LANES = /** @type {const} */ ([
  [/^Change scope$/, 'change-scope'],
  [/^lint-and-typecheck\b/, 'static'],
  [/^static-queue$/, 'static'], // a candidate's static stage (ADR-0323 correction 2026-12-07)
  [/^build$/, 'build'], // playground-dist for e2e-deploy: no test job
  [/^unit-and-conformance\b/, 'node'],
  [/^(?:e2e-chromium|e2e-deploy|browser-unit-chromium|no-coi-chromium)\b/, 'browser'],
  [/^CI gate$/, 'gate'],
]);

export const GATE_JOB = 'CI gate';

/**
 * @param {string} name
 * @returns {GatingLane | null}
 */
export function gatingLane(name) {
  for (const [re, lane] of GATING_LANES) if (re.test(name)) return lane;
  return null;
}

/** @param {GatingLane | null} lane */
export const isTestLane = (lane) => lane === 'node' || lane === 'browser';

/**
 * Report lane: browser lanes split by suite, node by matrix value; other workflows by name.
 * @param {string} workflow
 * @param {string} name
 * @param {boolean} gating
 */
export function reportLane(workflow, name, gating) {
  if (!gating) return `workflow:${workflow}`;
  const lane = gatingLane(name);
  if (lane === 'browser') return name.replace(/\s*\(.*$/, '');
  if (lane === 'node') {
    const m = /\(([^,)]+)/.exec(name);
    return m ? `node:${m[1]}` : 'node';
  }
  return lane ?? `unknown:${name}`;
}

/** A job concluded red. `cancelled` counts only when not a run-level cancel (caller decides). */
export const RED = new Set(['failure', 'timed_out']);

const TS = /^\d{4}-\d\d-\d\dT[\d:.]+Z ?/;
// biome-ignore lint/suspicious/noControlCharactersInRegex: ANSI escapes in raw CI logs
const ANSI = /\x1b\[[0-9;]*[A-Za-z]/g;
// file-level failure: `FAIL file [ file ]`; a test title keeps its own trailing `[…]`
const VITEST_FAIL =
  /^\s*FAIL\s+(?:\|[^|]+\|\s+)?(\S+\.(?:test|spec)\.[cm]?[jt]sx?)(?:\s+>\s+(.+?)|\s+\[[^\]]*\])?\s*$/;
const PW_COUNT = /^\s+(\d+) (failed|flaky)$/;
const PW_TEST =
  /^\s{3,}(?:\[[^\]]+\]\s+›\s+)?(\S+?\.(?:spec|test)\.[cm]?[jt]sx?):\d+(?::\d+)?\s+›\s+(.+?)\s*$/;
const PARITY_FAIL = /^\s+✗\s+(\S+\.case\.[cm]?[jt]sx?)\b/;

/**
 * Test id: `file > title path`, line/column and project dropped so the id survives edits
 * above the test and lane renames.
 * @param {string} file
 * @param {string | undefined} title
 */
function testId(file, title) {
  const t = (title ?? '')
    // Playwright pads the summary line with `─` to the terminal width: length varies with :line
    .replace(/\s*─+\s*$/, '')
    .replace(/\s+\(retry #\d+\)$/, '')
    .replace(/\s+\(\d+(?:\.\d+)?m?s\)$/, '')
    .replace(/\s+›\s+/g, ' > ')
    .trim();
  return t ? `${file} > ${t}` : file;
}

/**
 * Failing and flaky (passed on a runner retry) test ids of one job log.
 * vitest `FAIL` lines, Playwright's end summary (`N failed` / `N flaky` blocks), parity `✗` rows.
 * @param {string} text raw job log
 * @returns {{ failed: string[], flaky: string[] }}
 */
export function parseTestLog(text) {
  const failed = new Set();
  const flaky = new Set();
  /** @type {Set<string> | null} */
  let block = null;
  for (const raw of text.split('\n')) {
    const line = raw.replace(TS, '').replace(ANSI, '').replace(/\r$/, '');
    const count = PW_COUNT.exec(line);
    if (count) {
      block = count[2] === 'failed' ? failed : flaky;
      continue;
    }
    if (block) {
      const t = PW_TEST.exec(line);
      if (t) {
        block.add(testId(t[1], t[2]));
        continue;
      }
      block = null;
    }
    const v = VITEST_FAIL.exec(line);
    if (v) {
      failed.add(testId(v[1], v[2]));
      continue;
    }
    const p = PARITY_FAIL.exec(line);
    if (p) failed.add(`parity:${p[1]}`);
  }
  return { failed: [...failed].sort(), flaky: [...flaky].sort() };
}

/** The lane reporter's outage head (`tools/registry/src/lane-reporter.ts` REGISTRY_OUTAGE). */
const OUTAGE_HEAD = 'upstream failed — registry outage, not the test:';
const SPEC_FILE = /\.(?:spec|test)\.[cm]?[jt]sx?$/;

/**
 * The lane reporter's registry-outage block of one job log: its first outage line and the tests
 * (`file > title path`, project dropped) it names as running then (`during:`).
 * @param {string} text raw job log
 * @returns {{ first: string | null, during: string[] } | null}
 */
export function parseOutage(text) {
  const lines = text
    .split('\n')
    .map((raw) => raw.replace(TS, '').replace(ANSI, '').replace(/\r$/, ''));
  const at = lines.findIndex((line) => line.endsWith(OUTAGE_HEAD));
  if (at < 0) return null;
  /** @type {string | null} */
  let first = null;
  const during = new Set();
  for (const line of lines.slice(at + 1)) {
    const item = /^\s+- (.+)$/.exec(line);
    if (item) {
      first ??= item[1] ?? null;
      continue;
    }
    const tests = /^\s+during: (.+)$/.exec(line);
    if (!tests) break;
    for (const test of (tests[1] ?? '').split(' | ')) {
      const parts = test.split(' › ');
      const file = parts.findIndex((p) => SPEC_FILE.test(p));
      if (file >= 0) during.add(parts.slice(file).join(' > '));
    }
  }
  return { first, during: [...during] };
}

// Playwright's numbered failure header: `  1) [project] › file:line:col › title ───`
const PW_HEADER =
  /^\s+\d+\)\s+(?:\[[^\]]+\]\s+›\s+)?(\S+?\.(?:spec|test)\.[cm]?[jt]sx?):\d+(?::\d+)?\s+›\s+(.+?)\s*$/;
const ASSERTION_MAX = 200;

/**
 * Each failing test id's assertion line: the first non-empty line after its failure header (vitest
 * `FAIL`, Playwright `N) …`, parity `✗`), the last header winning (the end summary). One line,
 * whitespace collapsed, at most 200 chars: what a public record of the red may carry.
 * @param {string} text raw job log
 * @returns {Map<string, string>}
 */
export function assertionLines(text) {
  /** @type {Map<string, string>} */
  const out = new Map();
  /** @type {string | null} */
  let pending = null;
  for (const raw of text.split('\n')) {
    const line = raw.replace(TS, '').replace(ANSI, '').replace(/\r$/, '');
    const v = VITEST_FAIL.exec(line);
    const h = PW_HEADER.exec(line);
    const p = PARITY_FAIL.exec(line);
    const id = v ? testId(v[1], v[2]) : h ? testId(h[1], h[2]) : p ? `parity:${p[1]}` : null;
    if (id !== null) {
      pending = id;
      continue;
    }
    const body = line.trim().replace(/\s+/g, ' ');
    if (pending === null || body === '' || /^Retry #\d+\b/.test(body)) continue;
    out.set(pending, body.length > ASSERTION_MAX ? `${body.slice(0, ASSERTION_MAX - 1)}…` : body);
    pending = null;
  }
  return out;
}
