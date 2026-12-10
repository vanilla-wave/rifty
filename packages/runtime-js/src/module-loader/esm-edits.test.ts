/**
 * The edit model (`esm-edits.ts`), enumerated: every pair of edits over a short source — every
 * range pair (equal start, equal end, equal range, a closer meeting an opener, nested, disjoint,
 * partial overlap) × wrap/replacement × every pair of producer ranks — and every triple over a
 * shorter one, against an independent oracle: a sweep over offsets emitting, at each, the closers
 * ending there (innermost first), then the openers starting there (outermost first), then a
 * replacement's text or the source character. Where the oracle finds a conflict, a throw. Sources
 * and odd-numbered edits' texts hold newlines: the line map is checked with the body.
 */
import { describe, expect, it } from 'vitest';
import { type EsmEdit, applyEdits } from './esm-edits.ts';

interface Placed {
  readonly edit: EsmEdit;
  readonly rank: number;
  readonly seq: number;
}

const isWrap = (e: EsmEdit): e is Extract<EsmEdit, { open: string }> => 'open' in e;

/** `a` holds `b` (both placed, distinct). */
function holds(a: Placed, b: Placed): boolean {
  const [x, y] = [a.edit, b.edit];
  if (!(x.start <= y.start && y.end <= x.end)) return false;
  if (x.start !== y.start || x.end !== y.end) return true;
  if (isWrap(x) !== isWrap(y)) return isWrap(x);
  return a.rank < b.rank || (a.rank === b.rank && a.seq < b.seq);
}

interface Rendered {
  readonly body: string;
  readonly lineMap: readonly number[];
}

/**
 * An output line's source line: after a source newline, the next source line; else its first
 * source character's (its own newline included); else `0`.
 */
function lineMapOf(chars: readonly { readonly ch: string; readonly line: number }[]): number[] {
  const map = [0];
  for (const { ch, line } of chars) {
    if (map[map.length - 1] === 0 && line > 0) map[map.length - 1] = line;
    if (ch === '\n') map.push(line > 0 ? line + 1 : 0);
  }
  return map;
}

/** The oracle's rendering, or `undefined` where the edits conflict. */
function oracle(source: string, placed: readonly Placed[]): Rendered | undefined {
  for (const a of placed)
    for (const b of placed) {
      if (a === b) continue;
      const [x, y] = [a.edit, b.edit];
      if (x.start < y.start && y.start < x.end && x.end < y.end) return undefined;
      if (holds(a, b) && !isWrap(x)) return undefined;
      if (!isWrap(x) && !isWrap(y) && x.start === y.start && x.end === y.end) return undefined;
    }
  const inner = (a: Placed, b: Placed) => (holds(a, b) ? 1 : holds(b, a) ? -1 : 0);
  const chars: { ch: string; line: number }[] = [];
  const generated = (text: string) => {
    for (const ch of text) chars.push({ ch, line: 0 });
  };
  for (let p = 0; p <= source.length; ) {
    const wraps = placed.filter((e) => isWrap(e.edit));
    for (const e of wraps.filter((e) => e.edit.end === p).sort(inner))
      generated((e.edit as { close: string }).close);
    for (const e of wraps.filter((e) => e.edit.start === p).sort((a, b) => inner(b, a)))
      generated((e.edit as { open: string }).open);
    const replacement = placed.find((e) => !isWrap(e.edit) && e.edit.start === p);
    if (replacement) {
      generated((replacement.edit as { text: string }).text);
      p = replacement.edit.end;
    } else {
      if (p < source.length)
        chars.push({ ch: source[p] as string, line: source.slice(0, p).split('\n').length });
      p++;
    }
  }
  return { body: chars.map((c) => c.ch).join(''), lineMap: lineMapOf(chars) };
}

const RELATIONS = [
  'equal-range',
  'equal-start',
  'equal-end',
  'closer-meets-opener',
  'nested',
  'disjoint',
  'overlap',
] as const;
type Relation = (typeof RELATIONS)[number];

function relation(x: EsmEdit, y: EsmEdit): Relation {
  if (x.start === y.start && x.end === y.end) return 'equal-range';
  if (x.start === y.start) return 'equal-start';
  if (x.end === y.end) return 'equal-end';
  if (x.end === y.start || y.end === x.start) return 'closer-meets-opener';
  if ((x.start < y.start && y.end < x.end) || (y.start < x.start && x.end < y.end)) return 'nested';
  if (x.end < y.start || y.end < x.start) return 'disjoint';
  return 'overlap';
}

function ranges(length: number): (readonly [number, number])[] {
  const out: (readonly [number, number])[] = [];
  for (let start = 0; start < length; start++)
    for (let end = start + 1; end <= length; end++) out.push([start, end]);
  return out;
}

/** An edit of `kind` with texts naming it: `<n` … `n>`, or `[n]`; odd `n`: across a newline. */
function edit(
  kind: 'wrap' | 'replace',
  [start, end]: readonly [number, number],
  n: number,
): EsmEdit {
  const nl = n % 2 === 1 ? '\n' : '';
  return kind === 'wrap'
    ? { start, end, open: `<${nl}${n}`, close: `${n}${nl}>` }
    : { start, end, text: `[${nl}${n}]` };
}

/** applyEdits over `placed`: its rendering, or `undefined` when it throws its internal error. */
function apply(source: string, placed: readonly Placed[]): Rendered | undefined {
  const producers: EsmEdit[][] = [[], [], []];
  for (const p of placed) producers[p.rank]?.push(p.edit);
  try {
    const { body, lineMap } = applyEdits(source, producers);
    return { body, lineMap };
  } catch (error) {
    expect(String(error)).toMatch(/^Error: internal: ESM edit .* (overlaps|has an empty)/);
    return undefined;
  }
}

const KINDS = ['wrap', 'replace'] as const;
const RANKS = [0, 1, 2] as const;

describe('applyEdits: every pair of edits', () => {
  const source = 'a\nb\ncd';
  const seen = new Map<string, number>();
  const failures: string[] = [];
  for (const r1 of ranges(source.length))
    for (const r2 of ranges(source.length))
      for (const k1 of KINDS)
        for (const k2 of KINDS)
          for (const rank1 of RANKS)
            for (const rank2 of RANKS) {
              const placed: Placed[] = [
                { edit: edit(k1, r1, 1), rank: rank1, seq: 0 },
                { edit: edit(k2, r2, 2), rank: rank2, seq: 0 },
              ];
              // Within a producer the list order is the emit order.
              if (rank1 === rank2) placed[1] = { ...(placed[1] as Placed), seq: 1 };
              const rel = relation(placed[0]?.edit as EsmEdit, placed[1]?.edit as EsmEdit);
              const axis = `${rel} × ${k1}-${k2} × ranks ${rank1}-${rank2}`;
              seen.set(axis, (seen.get(axis) ?? 0) + 1);
              const expected = JSON.stringify(oracle(source, placed));
              const actual = JSON.stringify(apply(source, placed));
              if (actual !== expected)
                failures.push(
                  `${axis} ${JSON.stringify(placed.map((p) => p.edit))}: ${actual} ≠ ${expected}`,
                );
            }

  it('renders as the oracle, or throws where it finds a conflict', () => {
    expect(failures.slice(0, 20)).toEqual([]);
  });

  it('covers every relation × kind pair × producer pair', () => {
    for (const rel of RELATIONS)
      for (const k1 of KINDS)
        for (const k2 of KINDS)
          for (const rank1 of RANKS)
            for (const rank2 of RANKS)
              expect(
                seen.get(`${rel} × ${k1}-${k2} × ranks ${rank1}-${rank2}`),
                rel,
              ).toBeGreaterThan(0);
  });
});

describe('applyEdits: every triple of edits', () => {
  it('renders as the oracle, or throws where it finds a conflict', () => {
    const source = 'a\nb\n';
    const all = ranges(source.length);
    const rankings = [
      [0, 0, 0],
      [0, 1, 2],
      [0, 2, 1],
      [1, 0, 2],
      [1, 2, 0],
      [2, 0, 1],
      [2, 1, 0],
    ];
    const failures: string[] = [];
    let count = 0;
    for (const r1 of all)
      for (const r2 of all)
        for (const r3 of all)
          for (const k1 of KINDS)
            for (const k2 of KINDS)
              for (const k3 of KINDS)
                for (const ranks of rankings) {
                  const placed = [
                    [k1, r1],
                    [k2, r2],
                    [k3, r3],
                  ].map(([k, r], i) => ({
                    edit: edit(k as 'wrap' | 'replace', r as readonly [number, number], i + 1),
                    rank: ranks[i] as number,
                    seq: i,
                  }));
                  count++;
                  const expected = JSON.stringify(oracle(source, placed));
                  const actual = JSON.stringify(apply(source, placed));
                  if (actual !== expected)
                    failures.push(`${JSON.stringify(placed)}: ${actual} ≠ ${expected}`);
                }
    expect(count).toBe(56_000);
    expect(failures.slice(0, 20)).toEqual([]);
  });
});

describe('applyEdits: ranges', () => {
  for (const [start, end] of [
    [2, 2],
    [3, 2],
    [-1, 1],
    [0, 7],
  ] as const)
    it(`throws on [${start}, ${end}) over a 6-character source`, () => {
      expect(() => applyEdits('abcdef', [[{ start, end, text: '' }]])).toThrow(
        /^internal: ESM edit .* has an empty or out-of-source range$/,
      );
    });
});
