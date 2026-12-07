/**
 * The differential's one comparison (review of PR #471 round 2, S1): two columns' observations are
 * compared whole and in order — exit, stderr, every stdout line at its position, every file.
 * Every tolerated difference is a named, narrow normalisation applied to both sides first:
 * - paths: each column's own directories read as `<entry>`/`<cwd>`/`<root>`/`<tmp>`/`<repo>`
 *   (`maskPaths`, applied by the harness to each column's stdout/stderr);
 * - stderr: real stack frames, Node's loader excerpt and a warning's pid (`stderrWithoutFrames`);
 * - a race (Node's own variance): a declared set of correlated outcomes (stdout lines + file
 *   digests); each side must hold exactly one outcome whole, each part then `<race id #k>` in place;
 *   a race may pin rifty's outcome with its owner (rifty's order never varies);
 * - a pin (a rifty difference with its owner): Node's value on one side, rifty's on the other,
 *   each then `<pin n>` in place.
 * No other path compares anything.
 */
import { createHash } from 'node:crypto';

export interface Observation {
  readonly exit: string;
  readonly stderr: string;
  readonly stdout: readonly string[];
  /** Sorted by path; `entry` is what is compared, `sha256` (of the bytes) what a race names. */
  readonly files: readonly {
    readonly path: string;
    readonly entry: string;
    readonly sha256: string;
  }[];
}

export interface RaceOutcome {
  /** Whole stdout lines, each exactly once. */
  readonly lines?: readonly string[];
  /** Path → sha256 of the bytes. */
  readonly files?: Readonly<Record<string, string>>;
}
export interface Race {
  readonly id: string;
  /** Node's measured variance (frequencies), for the reader. */
  readonly why: string;
  readonly outcomes: readonly RaceOutcome[];
  /**
   * Rifty's outcome (index into `outcomes`) where its code fixes it, and that unit: the code, or the
   * backlog item owning a difference from Node's usual outcome. Another outcome is red.
   */
  readonly rifty?: { readonly outcome: number; readonly owner: string };
}

export interface Pin {
  readonly owner: string;
  /** `line`: a whole stdout line, exactly once; `stdout`: the whole stdout text; `files`: every file, `<path> <entry>` lines. */
  readonly at: 'exit' | 'stderr' | 'stdout' | 'files' | 'line';
  /** Node's value (the core on Node's bindings). */
  readonly node: string;
  /** Today's rifty value; more than one only where speed sets it (declared at the pin). */
  readonly rifty: readonly string[];
}

/**
 * A V8 stack frame line: `    at f (loc)`, `    at loc`, loc `file:line:col` or V8's own; the last
 * frame of an error printed with its own properties ends ` {`.
 */
const FRAME =
  /^ {4}at (?:(?:async |new )?\S.* \((?:\S+:\d+:\d+|<anonymous>|native|index \d+)\)|\S+:\d+:\d+)(?: \{)?$/;
/** Node's loader excerpt above an uncaught error: `<path>:<line>` (a path or its mask), the source line, a caret line. */
const EXCERPT =
  /^(?:\/|file:\/\/|node:|<(?:entry|cwd|root|tmp|repo)>)\S*:\d+\n[^\n]*\n[ \t]*\^+[ \t]*\n/gm;
/** stderr without what the module loader, not the program, decides (named normalisation). */
export const stderrWithoutFrames = (stderr: string): string =>
  stderr
    .replace(/^\(node:\d+\) /gm, '(node:<pid>) ')
    .replace(EXCERPT, '')
    .split('\n')
    .filter((l) => !FRAME.test(l))
    .join('\n');

/** `text` with each of a column's own directories by its name, longest first (named normalisation). */
export function maskPaths(text: string, dirs: readonly (readonly [string, string])[]): string {
  const pairs = [...dirs].sort((a, b) => b[0].length - a[0].length);
  const escape = (d: string) => d.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // Bounded at a separator: `/tmp/a` is not the start of `/tmp/ab`.
  return pairs.reduce(
    (t, [dir, name]) => t.replace(new RegExp(`${escape(dir)}(?=$|[/\\s'"\`:),\\]>])`, 'gm'), name),
    text,
  );
}

export const sha256 = (bytes: Uint8Array): string =>
  createHash('sha256').update(bytes).digest('hex');

const entries = (o: Observation): string[] => [
  `exit ${o.exit}`,
  `stderr ${JSON.stringify(o.stderr)}`,
  ...o.stdout.map((l) => `stdout ${l}`),
  ...o.files.map((f) => `file ${f.path} ${f.entry}`),
];

/** Entries of `a` and `b` that differ, in order (longest common subsequence); [] when equal. */
export function differences(a: Observation, b: Observation, names: readonly [string, string]) {
  const [x, y] = [entries(a), entries(b)];
  const n = x.length;
  const m = y.length;
  const lcs: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      lcs[i]![j] =
        x[i] === y[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
  const out: string[] = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && x[i] === y[j]) {
      i++;
      j++;
    } else if (j >= m || (i < n && lcs[i + 1]![j]! >= lcs[i]![j + 1]!))
      out.push(`- ${names[0]} #${i}: ${x[i++]}`);
    else out.push(`+ ${names[1]} #${j}: ${y[j++]}`);
  }
  return out;
}

const filesText = (o: Observation): string => o.files.map((f) => `${f.path} ${f.entry}`).join('\n');
const once = (lines: readonly string[], line: string): number => {
  const at = lines.indexOf(line);
  return at !== -1 && lines.indexOf(line, at + 1) === -1 ? at : -1;
};
const rowName = (line: string): string => line.slice(0, Math.max(0, line.indexOf(' => ')));

/** `o` with race `r`'s outcome substituted and its index, or the reason none (or more than one) fits. */
export function applyRace(
  o: Observation,
  r: Race,
): { readonly o: Observation; readonly outcome: number } | string {
  const fits = r.outcomes.filter(
    (out) =>
      (out.lines ?? []).every((l) => once(o.stdout, l) !== -1) &&
      Object.entries(out.files ?? {}).every(([p, h]) =>
        o.files.some((f) => f.path === p && f.sha256 === h),
      ),
  );
  if (fits.length !== 1) {
    const names = new Set(r.outcomes.flatMap((out) => (out.lines ?? []).map(rowName)));
    const paths = new Set(r.outcomes.flatMap((out) => Object.keys(out.files ?? {})));
    const seen = [
      ...o.stdout.filter((l) => names.has(rowName(l))),
      ...o.files.filter((f) => paths.has(f.path)).map((f) => `${f.path} sha256 ${f.sha256}`),
    ];
    return `race ${r.id}: ${fits.length === 0 ? 'no declared outcome' : `${fits.length} outcomes fit`}: ${JSON.stringify(seen)}`;
  }
  const out = fits[0] as RaceOutcome;
  const stdout = [...o.stdout];
  (out.lines ?? []).forEach((l, k) => {
    stdout[once(stdout, l)] = `<race ${r.id} #${k}>`;
  });
  const files = o.files.map((f) =>
    f.path in (out.files ?? {}) ? { ...f, entry: `<race ${r.id} ${f.path}>`, sha256: '' } : f,
  );
  return { o: { ...o, stdout, files }, outcome: r.outcomes.indexOf(out) };
}

/** `o` with `value` at the pin's place replaced by `token`, or null when `o` does not hold it. */
function substitute(
  o: Observation,
  at: Pin['at'],
  value: string,
  token: string,
): Observation | null {
  if (at === 'exit') return o.exit === value ? { ...o, exit: token } : null;
  if (at === 'stderr') return o.stderr === value ? { ...o, stderr: token } : null;
  if (at === 'stdout') return o.stdout.join('\n') === value ? { ...o, stdout: [token] } : null;
  if (at === 'files')
    return filesText(o) === value
      ? { ...o, files: [{ path: token, entry: '', sha256: '' }] }
      : null;
  const i = once(o.stdout, value);
  if (i === -1) return null;
  const stdout = [...o.stdout];
  stdout[i] = token;
  return { ...o, stdout };
}
/** What `o` holds where the pin looks (for a message). */
function holds(o: Observation, p: Pin): string {
  if (p.at === 'exit') return o.exit;
  if (p.at === 'stderr') return o.stderr;
  if (p.at === 'stdout') return o.stdout.join('\n');
  if (p.at === 'files') return filesText(o);
  return JSON.stringify(o.stdout.filter((l) => rowName(l) === rowName(p.node)));
}

export interface Verdict {
  /** Live Node vs the core on Node's bindings, and declared exit/races/pins on Node's side. */
  readonly oracle: string[];
  /** The core on rifty's bindings vs the core on Node's, after races and pins. */
  readonly differs: string[];
  /** Pins whose rifty value is gone: the row equals Node now. */
  readonly unpinnedEqual: string[];
}

export function compareColumns(
  cols: { readonly node: Observation; readonly nodeCore: Observation; readonly rifty: Observation },
  declared: {
    readonly exit: string;
    readonly races: readonly Race[];
    readonly pins: readonly Pin[];
  },
): Verdict {
  const oracle: string[] = [];
  const differs: string[] = [];
  const unpinnedEqual: string[] = [];
  if (cols.node.exit !== declared.exit)
    oracle.push(`live Node exit ${cols.node.exit}, expected ${declared.exit} (EXIT)`);
  const raced = (o: Observation, into: string[], col: string): Observation => {
    let cur = o;
    for (const r of declared.races) {
      const next = applyRace(cur, r);
      if (typeof next === 'string') {
        into.push(`${col}: ${next}`);
        continue;
      }
      cur = next.o;
      if (col !== 'rifty' || r.rifty === undefined || next.outcome === r.rifty.outcome) continue;
      unpinnedEqual.push(
        `race ${r.id} (${r.rifty.owner}): rifty gives outcome ${next.outcome}, pinned ${r.rifty.outcome}: read the owner, then move or drop the pin`,
      );
    }
    return cur;
  };
  const node = raced(cols.node, oracle, 'node');
  let nodeCore = raced(cols.nodeCore, oracle, 'node-core');
  oracle.push(...differences(node, nodeCore, ['node', 'node-core']));
  let rifty = raced(cols.rifty, differs, 'rifty');
  declared.pins.forEach((p, k) => {
    const token = `<pin ${k}>`;
    const n = substitute(nodeCore, p.at, p.node, token);
    if (n === null) {
      oracle.push(
        `pin ${k} (${p.owner}): node-core holds ${JSON.stringify(holds(nodeCore, p))}, not the pinned Node value ${JSON.stringify(p.node)}`,
      );
      return;
    }
    nodeCore = n;
    const r = p.rifty.map((v) => substitute(rifty, p.at, v, token)).find((x) => x !== null);
    const equal = substitute(rifty, p.at, p.node, token);
    if (r !== undefined) rifty = r;
    else if (equal !== null) {
      rifty = equal;
      unpinnedEqual.push(
        `pin ${k} (${p.owner}) ${p.at} ${JSON.stringify(p.node)}: equal now, drop its pin`,
      );
    } else
      differs.push(
        `pin ${k} (${p.owner}): rifty holds ${JSON.stringify(holds(rifty, p))}, pinned ${JSON.stringify(p.rifty)}`,
      );
  });
  differs.push(...differences(nodeCore, rifty, ['node-core', 'rifty']));
  return { oracle, differs, unpinnedEqual };
}
