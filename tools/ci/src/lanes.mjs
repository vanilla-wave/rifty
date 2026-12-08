// Job → lane, and a red test job's log → its failing test ids. Rules, not judgment:
// an unknown job name in the gating workflow is reported, never guessed (goal I2 counts test jobs).
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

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

/** The lane reporter's outage head (`tools/registry/src/lane-reporter.ts` REGISTRY_OUTAGE). */
const OUTAGE_HEAD = 'upstream failed — registry outage, not the test:';
const SPEC_FILE = /\.(?:spec|test)\.[cm]?[jt]sx?$/;

// Playwright's numbered failure header: `  1) [project] › file:line:col › title ───`
const PW_HEADER =
  /^\s+\d+\)\s+(?:\[[^\]]+\]\s+›\s+)?(\S+?\.(?:spec|test)\.[cm]?[jt]sx?):\d+(?::\d+)?\s+›\s+(.+?)\s*$/;
const ASSERTION_MAX = 200;

/**
 * @typedef {{
 *   failed: string[], flaky: string[],
 *   outage: { first: string | null, during: string[] } | null,
 *   assertions: Record<string, string>,
 * }} LogDigest what a job log tells: its size never matters, one pass over its lines
 */

/**
 * One pass over a job log's lines (`line(raw)` in order, then `done()`):
 * - failed/flaky: vitest `FAIL` lines, Playwright's end summary (`N failed` / `N flaky` blocks),
 *   parity `✗` rows;
 * - outage: the lane reporter's first registry-outage block — its first outage line and the tests
 *   (`file > title path`, project dropped) it names as running then (`during:`);
 * - assertions: each failing id's first non-empty line after its failure header (vitest `FAIL`,
 *   Playwright `N) …`, parity `✗`), the last header winning (the end summary); one line,
 *   whitespace collapsed, at most 200 chars: what a public record of the red may carry.
 */
export function createLogReader() {
  const failed = new Set();
  const flaky = new Set();
  /** @type {Set<string> | null} */
  let block = null;
  /** @type {'before' | 'in' | 'done'} */
  let outageAt = 'before';
  /** @type {string | null} */
  let first = null;
  const during = new Set();
  /** @type {Record<string, string>} */
  const assertions = {};
  /** @type {string | null} */
  let pending = null;

  /** @param {string} line */
  function tests(line) {
    const count = PW_COUNT.exec(line);
    if (count) {
      block = count[2] === 'failed' ? failed : flaky;
      return;
    }
    if (block) {
      const t = PW_TEST.exec(line);
      if (t) {
        block.add(testId(t[1], t[2]));
        return;
      }
      block = null;
    }
    const v = VITEST_FAIL.exec(line);
    if (v) {
      failed.add(testId(v[1], v[2]));
      return;
    }
    const p = PARITY_FAIL.exec(line);
    if (p) failed.add(`parity:${p[1]}`);
  }

  /** @param {string} line */
  function outage(line) {
    if (outageAt === 'before') {
      if (line.endsWith(OUTAGE_HEAD)) outageAt = 'in';
      return;
    }
    if (outageAt === 'done') return;
    const item = /^\s+- (.+)$/.exec(line);
    if (item) {
      first ??= item[1] ?? null;
      return;
    }
    const named = /^\s+during: (.+)$/.exec(line);
    if (!named) {
      outageAt = 'done';
      return;
    }
    for (const test of (named[1] ?? '').split(' | ')) {
      const parts = test.split(' › ');
      const file = parts.findIndex((x) => SPEC_FILE.test(x));
      if (file >= 0) during.add(parts.slice(file).join(' > '));
    }
  }

  /** @param {string} line */
  function assertion(line) {
    const v = VITEST_FAIL.exec(line);
    const h = PW_HEADER.exec(line);
    const p = PARITY_FAIL.exec(line);
    const id = v ? testId(v[1], v[2]) : h ? testId(h[1], h[2]) : p ? `parity:${p[1]}` : null;
    if (id !== null) {
      pending = id;
      return;
    }
    const body = line.trim().replace(/\s+/g, ' ');
    if (pending === null || body === '' || /^Retry #\d+\b/.test(body)) return;
    assertions[pending] =
      body.length > ASSERTION_MAX ? `${body.slice(0, ASSERTION_MAX - 1)}…` : body;
    pending = null;
  }

  return {
    /** @param {string} raw one log line, without its `\n` */
    line(raw) {
      const line = raw.replace(TS, '').replace(ANSI, '').replace(/\r$/, '');
      tests(line);
      outage(line);
      assertion(line);
    },
    /** @returns {LogDigest} */
    done: () => ({
      failed: [...failed].sort(),
      flaky: [...flaky].sort(),
      outage: outageAt === 'before' ? null : { first, during: [...during] },
      assertions,
    }),
  };
}

/** The log reader's rules (this file): a cached digest is keyed by them, so a rule change re-reads. */
export const LOG_READER = createHash('sha256')
  .update(readFileSync(new URL(import.meta.url)))
  .digest('hex')
  .slice(0, 16);

/** A line longer than this is read up to it (every rule above reads a line's start). */
export const LINE_MAX = 64 * 1024;

/**
 * Lines of a byte stream, decoded as UTF-8 across chunk ends; a line past LINE_MAX is cut there.
 * The whole text is never one string: a 1 GB log reads in bounded memory.
 * @param {AsyncIterable<Uint8Array>} chunks
 * @returns {AsyncGenerator<string>}
 */
export async function* linesOf(chunks) {
  const decoder = new TextDecoder();
  let carry = '';
  let cut = false; // dropping the rest of a line past LINE_MAX
  /** @param {string} text @returns {Generator<string>} */
  function* split(text) {
    let from = 0;
    for (let nl = text.indexOf('\n'); nl >= 0; nl = text.indexOf('\n', from)) {
      const line = cut ? carry : carry + text.slice(from, nl);
      carry = '';
      cut = false;
      from = nl + 1;
      yield line.length > LINE_MAX ? line.slice(0, LINE_MAX) : line;
    }
    if (!cut) {
      carry += text.slice(from);
      if (carry.length > LINE_MAX) {
        carry = carry.slice(0, LINE_MAX);
        cut = true;
      }
    }
  }
  for await (const chunk of chunks) yield* split(decoder.decode(chunk, { stream: true }));
  yield* split(decoder.decode());
  if (carry !== '' || cut) yield carry;
}

/** @param {string} text a whole job log already in memory (tests, small logs) */
export function readLog(text) {
  const r = createLogReader();
  for (const line of text.split('\n')) r.line(line);
  return r.done();
}
