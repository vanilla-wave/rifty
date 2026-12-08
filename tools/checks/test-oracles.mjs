#!/usr/bin/env node
/**
 * Test-oracle ratchet (docs/process/rules/testing.md §Machine-dependent oracles). A verdict that
 * depends on the machine — a sleep standing in for an event, a clock/RSS/heap amount asserted
 * without a stated margin, a retry — reaches every PR as a flake. Over test files (vitest and
 * Playwright) and the helpers they import, by AST (other relative imports are read for what they
 * define, not scanned):
 * - `sleep`: an awaited timer of ≥ SLEEP_MIN_MS outside a poll loop (direct, `timers/promises`,
 *   `waitForTimeout`, or a helper that waits, in any file), or a loop exiting on the clock alone;
 * - `reading`: a duration or memory amount (or a clock stamp against a number) reaching an
 *   `expect`/`if … throw` without `// physical: observed <n>, margin <k>× (<ref>)`, k ≥ 2,
 *   checked against the constant bound;
 * - `retry`: a loop re-running a failed attempt, a function re-calling itself after a failure,
 *   `toPass`, a polled callback that acts, a per-test `retry`/`retries`; and runner-level
 *   `retries` other than 0 in a lane's Playwright config (repo-root `playwright*.config.*`) or
 *   `--retries` on a command line (workflows, root `package.json`): a flake passing unseen;
 * - `race`: an any-of outcome list without `// invariant: … parity: <test file>` — reported with
 *   locations, never red: a static enumeration of valid values is the same syntax.
 *
 * Today's blocking findings are pinned in test-oracles-pins.json, keyed rule + test title + normalized
 * code (the file only groups them): exact match, so a new one is red and a fixed one must leave
 * the list. Against the origin/main merge-base nothing may be added: the base's own detectors
 * (from git) run on this tree and may find no more than the base pins, so a detector change
 * admits nothing the base detectors see. Renaming or moving a file keeps keys (re-record with
 * --write); editing a pinned line or its test's title makes a new key.
 *
 * Not seen: guest code in strings, a product deadline the test only configures, outcome
 * branching (`if (r.x) expect… else expect…`), helpers imported from packages.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { importsOf, parse, resolveImport } from './test-oracles-ast.mjs';
import { BLOCKING, RULES, createAnalyzer } from './test-oracles-detect.mjs';

export const PINS = 'tools/checks/test-oracles-pins.json';
/** This check's own modules: the base's copies judge what is new. */
const SELF_RE = /^tools\/checks\/test-oracles[^/]*\.mjs$/;
export const TEST_RE = /\.(?:test|spec)\.[cm]?[jt]sx?$/;
/** Non-test modules a test imports that are test code themselves (helpers, fixtures). */
export const SUPPORT_RE =
  /(?:^|\/)(?:tests?|__tests__|e2e|fixtures?|helpers?|test-fixtures|_test-fixtures)\/|[._-]test[._-]|(?:^|\/)test-[^/]*$/;
const CODE_RE = /\.[cm]?[jt]sx?$/;
const SEP = ' ⟫ ';

/**
 * Test files (outside `docs/`: reference probes never run), the test helpers they import, and
 * other modules reached by relative imports (`lookup`: read for definitions, not scanned).
 */
export function discover(root, paths, readFile) {
  const code = new Set(paths.filter((p) => CODE_RE.test(p)));
  const tests = paths.filter((p) => TEST_RE.test(p) && !p.startsWith('docs/'));
  const parsed = new Map();
  const support = new Set();
  const lookup = new Set();
  const queue = [...tests];
  const seen = new Set(tests);
  while (queue.length > 0) {
    const file = queue.pop();
    const sf = parse(join(root, file), readFile(file) ?? '');
    parsed.set(file, sf);
    for (const spec of importsOf(sf)) {
      const target = resolveImport(file, spec, (p) => code.has(p));
      if (!target || seen.has(target)) continue;
      seen.add(target);
      (SUPPORT_RE.test(target) ? support : lookup).add(target);
      queue.push(target);
    }
  }
  return { tests, support: [...support].sort(), lookup: [...lookup].sort(), parsed };
}

/** Findings of every test file and helper under `root`. */
export function measure(root, paths, readFile) {
  const { tests, support, lookup, parsed } = discover(root, paths, readFile);
  const files = [...tests, ...support];
  const { scanFile } = createAnalyzer({
    root,
    files: [...files, ...lookup],
    scanned: files,
    readFile,
    parsed,
  });
  return {
    files: files.length,
    findings: [...files.flatMap((f) => scanFile(f)), ...runnerRetries(paths, readFile)],
  };
}

const LANE_CONFIG_RE = /^playwright[^/]*\.config\.[cm]?[jt]s$/;
const COMMAND_FILE_RE = /^(?:\.github\/workflows\/[^/]+\.ya?ml|package\.json)$/;

/** Runner retries other than 0: `retries: <x>` in a lane config, `--retries <x>` in a command. */
function runnerRetries(paths, readFile) {
  const out = [];
  for (const file of paths) {
    const re = LANE_CONFIG_RE.test(file)
      ? /\bretries\s*:\s*([^,}\n]+)/g
      : COMMAND_FILE_RE.test(file)
        ? /--retries(?:=|\s+)([^\s"']+)/g
        : null;
    const text = re && readFile(file);
    if (!text) continue;
    for (const m of text.matchAll(re)) {
      if (m[1].trim() === '0') continue;
      out.push({
        rule: 'retry',
        file,
        line: text.slice(0, m.index).split('\n').length,
        test: '',
        text: m[0].trim(),
        detail: 'runner retries in a Playwright lane: a flake passes unseen',
      });
    }
  }
  return out;
}

export const keyOf = (f) => `${f.test}${SEP}${f.text}`;

/** Pin list of `findings`: rule → file → sorted keys (blocking rules only). */
export function pinsOf(findings) {
  const pins = {};
  for (const rule of BLOCKING) pins[rule] = {};
  for (const f of findings) {
    if (!BLOCKING.includes(f.rule)) continue;
    const keys = pins[f.rule][f.file] ?? [];
    keys.push(keyOf(f));
    pins[f.rule][f.file] = keys;
  }
  for (const rule of BLOCKING) {
    const sorted = {};
    for (const file of Object.keys(pins[rule]).sort()) sorted[file] = pins[rule][file].sort();
    pins[rule] = sorted;
  }
  return pins;
}

/** rule → key → count, whatever file holds it. */
function multiset(pins) {
  const out = new Map();
  for (const rule of BLOCKING) {
    const m = new Map();
    for (const keys of Object.values(pins?.[rule] ?? {}))
      for (const k of keys) m.set(k, (m.get(k) ?? 0) + 1);
    out.set(rule, m);
  }
  return out;
}

/** Problems of `findings` against the pin list (empty = pass). */
export function compare(findings, pins) {
  const problems = [];
  const want = multiset(pins);
  const have = multiset(pinsOf(findings));
  for (const rule of BLOCKING) {
    const w = want.get(rule);
    const h = have.get(rule);
    const extra = new Map([...h].filter(([k, n]) => n > (w.get(k) ?? 0)));
    for (const f of findings.filter((x) => x.rule === rule && extra.has(keyOf(x)))) {
      problems.push(`${f.file}:${f.line} new ${rule}: ${f.detail} — ${f.text}`);
    }
    for (const [k, n] of w)
      if (n > (h.get(k) ?? 0))
        problems.push(
          `pinned ${rule} no longer found (${n - (h.get(k) ?? 0)}×): ${k} — remove it from ${PINS} (pnpm check:test-oracles --write)`,
        );
  }
  if (problems.length === 0 && JSON.stringify(pinsOf(findings)) !== JSON.stringify(pins))
    problems.push(
      `${PINS} groups pins under other files (renamed or moved?) — re-record: pnpm check:test-oracles --write`,
    );
  return problems;
}

/** Keys pinned in `pins` more often than in `base`. */
export function growth(pins, base) {
  const out = [];
  const now = multiset(pins);
  const before = multiset(base);
  for (const rule of BLOCKING)
    for (const [k, n] of now.get(rule))
      if (n > (before.get(rule).get(k) ?? 0)) out.push(`${rule}: ${k}`);
  return out;
}

/** Counts per rule and per package (`packages/x`, `tests/e2e`, …). */
export function summary(findings) {
  const pkg = (file) => file.split('/').slice(0, 2).join('/');
  const rows = new Map();
  for (const f of findings) {
    const row = rows.get(pkg(f.file)) ?? Object.fromEntries(RULES.map((r) => [r, 0]));
    row[f.rule]++;
    rows.set(pkg(f.file), row);
  }
  const total = Object.fromEntries(
    RULES.map((r) => [r, findings.filter((f) => f.rule === r).length]),
  );
  return { total, rows: [...rows].sort(([a], [b]) => a.localeCompare(b)) };
}

function git(root, ...args) {
  return execFileSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

/** This check's modules at commit `sha`, loaded from git (beside the repo's node_modules). */
export async function baseApi(root, sha) {
  const files = git(root, 'ls-tree', '--name-only', sha, 'tools/checks/')
    .split('\n')
    .filter((f) => SELF_RE.test(f));
  const dir = join(root, 'node_modules/.cache/test-oracles-base', sha);
  for (const f of files) {
    mkdirSync(dirname(join(dir, f)), { recursive: true });
    const tmp = `${join(dir, f)}.${process.pid}`; // another run may be importing this file
    writeFileSync(tmp, git(root, 'show', `${sha}:${f}`));
    renameSync(tmp, join(dir, f));
  }
  return import(pathToFileURL(join(dir, 'tools/checks/test-oracles.mjs')).href);
}

/**
 * Violations `api`'s detectors find on this tree beyond `basePins`: new since the base, whatever
 * the detectors became since.
 */
export function sinceBase(api, root, paths, readFile, basePins) {
  return api
    .growth(api.pinsOf(api.measure(root, paths, readFile).findings), basePins)
    .filter((g) => BLOCKING.includes(g.slice(0, g.indexOf(':')))); // the base may gate more rules
}

/**
 * The origin/main merge-base: its pins (at the path the base itself names) and, when this check
 * changed since, the base's own modules (`api`); or why unknown.
 */
async function baseline(root) {
  let sha;
  try {
    sha = git(root, 'merge-base', 'origin/main', 'HEAD').trim();
  } catch {
    return {
      error: 'no origin/main merge-base: fetch origin/main, the ratchet compares against it',
    };
  }
  const own = git(root, 'ls-tree', '--name-only', sha, 'tools/checks/')
    .split('\n')
    .some((f) => SELF_RE.test(f));
  if (!own) return { sha, pins: null }; // the gate's own first PR: nothing to shrink from
  const changed = git(root, 'diff', '--name-only', sha, '--', 'tools/checks/')
    .split('\n')
    .some((f) => SELF_RE.test(f));
  const api = changed ? await baseApi(root, sha) : null;
  const path = api?.PINS ?? PINS;
  try {
    return { sha, pins: JSON.parse(git(root, 'show', `${sha}:${path}`)), api };
  } catch (e) {
    return { error: `cannot read the base pin list ${sha}:${path}: ${e.message}` };
  }
}

async function main() {
  const root = process.cwd();
  const argv = process.argv.slice(2);
  const paths = git(root, 'ls-files', '--cached', '--others', '--exclude-standard')
    .split('\n')
    .filter(Boolean);
  const known = new Set(paths);
  const cache = new Map();
  const readFile = (rel) => {
    if (!known.has(rel)) return undefined;
    if (!cache.has(rel)) {
      try {
        cache.set(rel, readFileSync(join(root, rel), 'utf8'));
      } catch {
        cache.set(rel, undefined); // deleted in the working tree
      }
    }
    return cache.get(rel);
  };
  const started = Date.now();
  const { files, findings } = measure(root, paths, readFile);
  if (argv.includes('--write'))
    writeFileSync(join(root, PINS), `${JSON.stringify(pinsOf(findings), null, 2)}\n`);
  const pins = JSON.parse(readFileSync(join(root, PINS), 'utf8'));

  const { total, rows } = summary(findings);
  console.log(
    `test-oracles: ${files} files in ${Date.now() - started} ms — ${RULES.map((r) => `${r} ${total[r]}`).join(', ')}`,
  );
  for (const [pkg, row] of rows)
    console.log(`  ${RULES.map((r) => String(row[r]).padStart(4)).join('')}  ${pkg}`);
  for (const f of argv.includes('--list') ? findings : findings.filter((x) => x.rule === 'race'))
    console.log(`  ${f.rule.padEnd(7)} ${f.file}:${f.line}  ${f.detail} — ${f.text}`);

  const problems = compare(findings, pins);
  const base = await baseline(root);
  if (base.error) problems.push(base.error);
  else if (base.pins) {
    const { api } = base;
    const added = api
      ? sinceBase(api, root, paths, readFile, base.pins)
      : growth(pinsOf(findings), base.pins);
    for (const g of added)
      problems.push(`new since origin/main — fix the test, it cannot be pinned: ${g}`);
    if (api) {
      const grown = growth(pins, base.pins);
      console.log(`test-oracles: this check changed; ${grown.length} pin(s) it re-records:`);
      for (const g of grown) console.log(`  + ${g}`);
    }
  }
  if (problems.length > 0) {
    console.error(`test-oracles: ${problems.length} problem(s):`);
    for (const p of problems) console.error(`  ✗ ${p}`);
    process.exit(1);
  }
  console.log(
    `test-oracles: OK (pins exact; ${base.pins ? 'none added since origin/main' : 'no pins at origin/main yet'})`,
  );
}

if (process.argv[1] && process.argv[1] === fileURLToPath(import.meta.url)) await main();
