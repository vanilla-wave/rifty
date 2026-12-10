/**
 * Minimal semver. Real `node-semver` is ~30 KB and covers edge cases we don't
 * need yet (prereleases with multiple identifiers, build metadata in matches).
 * We do enough for the M9 acceptance: caret, tilde, x-ranges, comparator sets,
 * union via `||`.
 */

export interface SemverParts {
  major: number;
  minor: number;
  patch: number;
  pre: string;
}

export function parse(v: string): SemverParts | null {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(v.trim());
  if (!m) return null;
  return {
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
    pre: m[4] ?? '',
  };
}

/**
 * Coerce a possibly-partial version (`'4'`, `'4.1'`) into `SemverParts`,
 * zero-filling missing minor/patch — matches npm semver for comparator bases
 * (`^4`, `~4.1`, `>=14`). Use for a range comparator's RHS; use {@link parse}
 * when the input must be a fully-qualified released version (no zero-filling).
 */
function coerce(base: string): SemverParts | null {
  const m = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(
    base.trim(),
  );
  if (!m) return null;
  return {
    major: Number(m[1]),
    minor: m[2] !== undefined ? Number(m[2]) : 0,
    patch: m[3] !== undefined ? Number(m[3]) : 0,
    pre: m[4] ?? '',
  };
}

/**
 * Count of dotted numeric components in a comparator base, ignoring leading
 * `v`/`=` and trailing pre-release/build metadata (`'^0.0'`→2, `'^0.0.3'`→3).
 * Drives the `^`/`~` upper-bound choice and the partial-vs-exact decision for
 * bare comparators.
 */
function partsCount(s: string): number {
  const noPrefix = s.replace(/^[v=]/, '');
  const beforePre = noPrefix.split('-')[0] ?? noPrefix;
  return beforePre.split('.').length;
}

function fullVersion(p: SemverParts): string {
  return `${p.major}.${p.minor}.${p.patch}${p.pre ? `-${p.pre}` : ''}`;
}

function compareParts(pa: SemverParts, pb: SemverParts): number {
  if (pa.major !== pb.major) return pa.major - pb.major;
  if (pa.minor !== pb.minor) return pa.minor - pb.minor;
  if (pa.patch !== pb.patch) return pa.patch - pb.patch;
  if (pa.pre === pb.pre) return 0;
  if (pa.pre === '') return 1; // release > prerelease
  if (pb.pre === '') return -1;
  return comparePreRelease(pa.pre, pb.pre);
}

export function compare(a: string, b: string): number {
  const pa = parse(a);
  const pb = parse(b);
  if (!pa || !pb) return a < b ? -1 : a > b ? 1 : 0;
  return compareParts(pa, pb);
}

/**
 * Compare pre-release identifiers per semver §11.4:
 *   - identifiers are dot-separated;
 *   - numeric identifiers compare numerically;
 *   - non-numeric identifiers compare lexicographically (ASCII);
 *   - numeric identifiers always have lower precedence than non-numeric;
 *   - a larger set of identifiers has higher precedence than a smaller set
 *     when all preceding identifiers are equal.
 *
 * E.g. `1.0.0-alpha.2 < 1.0.0-alpha.10` (numeric, lexicographic would put 10 first),
 * `1.0.0-1 < 1.0.0-alpha` (numeric always < non-numeric).
 */
function comparePreRelease(a: string, b: string): number {
  const as = a.split('.');
  const bs = b.split('.');
  const len = Math.min(as.length, bs.length);
  for (let i = 0; i < len; i++) {
    const ai = as[i];
    const bi = bs[i];
    if (ai === undefined || bi === undefined) break;
    if (ai === bi) continue;
    const aIsNum = /^\d+$/.test(ai);
    const bIsNum = /^\d+$/.test(bi);
    if (aIsNum && bIsNum) {
      const an = Number.parseInt(ai, 10);
      const bn = Number.parseInt(bi, 10);
      if (an !== bn) return an < bn ? -1 : 1;
      continue;
    }
    if (aIsNum) return -1; // numeric < non-numeric
    if (bIsNum) return 1;
    return ai < bi ? -1 : 1;
  }
  if (as.length === bs.length) return 0;
  return as.length < bs.length ? -1 : 1;
}

/**
 * Returns true iff `version` matches the npm-style `range` string.
 * Supports:
 *   - `*` / empty / `'latest'`
 *   - exact `1.2.3`
 *   - `1.x` / `1.2.x`
 *   - `^1.2.3`, `~1.2.3`
 *   - comparator sets `>=1.0.0 <2.0.0`
 *   - union `||` (any branch matches)
 */
type CompiledComparator = (version: string, parsed: SemverParts | null) => boolean;

interface CompiledBranch {
  readonly comparators: readonly CompiledComparator[];
  readonly preTargets: readonly SemverParts[];
}

function compileComparator(cmp: string): CompiledComparator {
  if (cmp.startsWith('^')) {
    const bounds = caretBounds(cmp.slice(1));
    if (!bounds) return () => false;
    return (_v, p) =>
      p !== null && compareParts(p, bounds.min) >= 0 && compareParts(p, bounds.maxExclusive) < 0;
  }
  if (cmp.startsWith('~')) {
    const bounds = tildeBounds(cmp.slice(1));
    if (!bounds) return () => false;
    return (_v, p) =>
      p !== null && compareParts(p, bounds.min) >= 0 && compareParts(p, bounds.maxExclusive) < 0;
  }
  if (cmp.startsWith('>=')) return compileBaseCmp(cmp.slice(2), (c) => c >= 0);
  if (cmp.startsWith('<=')) return compileBaseCmp(cmp.slice(2), (c) => c <= 0);
  if (cmp.startsWith('>')) return compileBaseCmp(cmp.slice(1), (c) => c > 0);
  if (cmp.startsWith('<')) return compileBaseCmp(cmp.slice(1), (c) => c < 0);
  if (cmp.startsWith('=')) return compileBaseCmp(cmp.slice(1), (c) => c === 0);
  if (cmp.includes('x') || cmp.includes('X') || cmp.includes('*') || partsCount(cmp) < 3) {
    const parts = cmp.replace(/^[v=]/, '').split('.');
    const expected = parts.map((part) =>
      part === 'x' || part === 'X' || part === '*' ? null : Number(part),
    );
    return (_v, p) => {
      if (!p) return false;
      const lookup = [p.major, p.minor, p.patch];
      for (let i = 0; i < expected.length; i++) {
        const want = expected[i];
        if (want !== null && want !== lookup[i]) return false;
      }
      return true;
    };
  }
  const exact = parse(cmp);
  if (exact) return (_v, p) => (p ? compareParts(p, exact) === 0 : _v === cmp);
  return (v) => v === cmp;
}

function compileBaseCmp(base: string, pred: (c: number) => boolean): CompiledComparator {
  const target = coerce(base);
  if (!target) {
    return (v) => pred(v < base ? -1 : v > base ? 1 : 0);
  }
  const fallback = fullVersion(target);
  return (v, p) => pred(p ? compareParts(p, target) : v < fallback ? -1 : v > fallback ? 1 : 0);
}

function compileRange(range: string | undefined | null): readonly CompiledBranch[] | null {
  if (!range || range === '*' || range === 'latest' || range === '') return null;
  const rawBranches = range
    .split('||')
    .map((b) => b.trim())
    .filter(Boolean);
  return rawBranches.map((branch) => {
    const normalized = branch.replace(/([<>=^~])\s+/g, '$1');
    const tokens = normalized.split(/\s+/).filter(Boolean);
    const comparators = tokens.map(compileComparator);
    const preTargets: SemverParts[] = [];
    for (const tok of tokens) {
      const cp = coerce(comparatorBase(tok));
      if (cp !== null && cp.pre !== '') preTargets.push(cp);
    }
    return { comparators, preTargets };
  });
}

function matchesCompiledRange(
  version: string,
  parsed: SemverParts | null,
  branches: readonly CompiledBranch[] | null,
): boolean {
  if (branches === null) return true;
  for (let bi = 0; bi < branches.length; bi++) {
    const branch = branches[bi]!;
    let ok = true;
    for (let ci = 0; ci < branch.comparators.length; ci++) {
      if (!branch.comparators[ci]!(version, parsed)) {
        ok = false;
        break;
      }
    }
    if (!ok) continue;
    if (parsed && parsed.pre !== '') {
      let allowed = false;
      for (let ti = 0; ti < branch.preTargets.length; ti++) {
        const cp = branch.preTargets[ti]!;
        if (cp.major === parsed.major && cp.minor === parsed.minor && cp.patch === parsed.patch) {
          allowed = true;
          break;
        }
      }
      if (!allowed) continue;
    }
    return true;
  }
  return false;
}

export function matchesRange(version: string, range: string | undefined | null): boolean {
  const compiled = compileRange(range);
  if (compiled === null) return true;
  return matchesCompiledRange(version, parse(version), compiled);
}

/** Strip a leading comparator operator (`^ ~ >= <= > < =`) to get the base. */
function comparatorBase(cmp: string): string {
  return cmp.replace(/^(>=|<=|>|<|=|\^|~)/, '');
}

/**
 * Translate `^base` into `[min, maxExclusive)` per npm semver:
 *   - `^4`     → `>=4.0.0 <5.0.0`
 *   - `^4.21`  → `>=4.21.0 <5.0.0`
 *   - `^4.21.0`→ `>=4.21.0 <5.0.0`
 *   - `^0`     → `>=0.0.0 <1.0.0`
 *   - `^0.2`   → `>=0.2.0 <0.3.0`
 *   - `^0.0.3` → `>=0.0.3 <0.0.4`
 *   - `^0.0`   → `>=0.0.0 <0.1.0`
 */
function caretBounds(base: string): { min: SemverParts; maxExclusive: SemverParts } | null {
  const p = coerce(base);
  if (!p) return null;
  const parts = partsCount(base);
  if (p.major > 0) {
    return { min: p, maxExclusive: { major: p.major + 1, minor: 0, patch: 0, pre: '' } };
  }
  if (parts < 2) {
    return { min: p, maxExclusive: { major: 1, minor: 0, patch: 0, pre: '' } };
  }
  if (p.minor > 0) {
    return { min: p, maxExclusive: { major: 0, minor: p.minor + 1, patch: 0, pre: '' } };
  }
  if (parts < 3) {
    return { min: p, maxExclusive: { major: 0, minor: 1, patch: 0, pre: '' } };
  }
  return { min: p, maxExclusive: { major: 0, minor: 0, patch: p.patch + 1, pre: '' } };
}

/**
 * Translate `~base` into `[min, maxExclusive)` per npm semver:
 *   - `~4`     → `>=4.0.0 <5.0.0` (equivalent to `^4`)
 *   - `~4.1`   → `>=4.1.0 <4.2.0`
 *   - `~4.1.2` → `>=4.1.2 <4.2.0`
 */
function tildeBounds(base: string): { min: SemverParts; maxExclusive: SemverParts } | null {
  const p = coerce(base);
  if (!p) return null;
  if (partsCount(base) <= 1) {
    return { min: p, maxExclusive: { major: p.major + 1, minor: 0, patch: 0, pre: '' } };
  }
  return { min: p, maxExclusive: { major: p.major, minor: p.minor + 1, patch: 0, pre: '' } };
}

export function pickBestVersion(
  versions: readonly string[],
  range: string | undefined | null,
): string | null {
  const compiled = compileRange(range);
  let best: string | null = null;
  let bestParsed: SemverParts | null = null;
  for (let i = 0; i < versions.length; i++) {
    const v = versions[i]!;
    const vp = parse(v);
    if (!matchesCompiledRange(v, vp, compiled)) continue;
    if (best === null) {
      best = v;
      bestParsed = vp;
    } else {
      const cmp =
        vp && bestParsed ? compareParts(vp, bestParsed) : v < best ? -1 : v > best ? 1 : 0;
      if (cmp > 0) {
        best = v;
        bestParsed = vp;
      }
    }
  }
  return best;
}
