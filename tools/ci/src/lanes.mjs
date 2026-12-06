// Job → lane, and a red test job's log → its failing test ids. Rules, not judgment:
// an unknown job name in the gating workflow is reported, never guessed (goal I2 counts test jobs).

/** @typedef {'change-scope' | 'static' | 'node' | 'browser' | 'gate'} GatingLane */

/** Gating-workflow job name → lane. First match wins; matrix children carry `(…)`. */
export const GATING_LANES = /** @type {const} */ ([
  [/^Change scope$/, 'change-scope'],
  [/^lint-and-typecheck\b/, 'static'],
  [/^unit-and-conformance\b/, 'node'],
  [/^(?:e2e-chromium|browser-unit-chromium|no-coi-chromium)\b/, 'browser'],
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
const VITEST_FAIL =
  /^\s*FAIL\s+(?:\|[^|]+\|\s+)?(\S+\.(?:test|spec)\.[cm]?[jt]sx?)(?:\s+>\s+(.+?))?(?:\s+\[[^\]]*\])?\s*$/;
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
