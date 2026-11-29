/**
 * The differential's comparator (compare.ts) on hand-built observations: every kind of difference
 * is seen, every tolerated one only as declared (review of PR #471 round 2, S1).
 */
import { describe, expect, it } from 'vitest';
import { type Observation, type Pin, type Race, compareColumns, sha256 } from './compare.ts';

const file = (path: string, text: string) => {
  const h = sha256(Buffer.from(text));
  return { path, entry: `sha256:${h}`, sha256: h };
};
const obs = (
  stdout: readonly string[],
  files: Observation['files'] = [file('a.txt', 'data')],
  exit = '0',
  stderr = '',
): Observation => ({
  exit,
  stderr,
  stdout,
  files,
});
const base = obs(['r1 => x', 'finish => ok', 'close => ok', '']);
const run = (rifty: Observation, races: Race[] = [], pins: Pin[] = [], node = base) =>
  compareColumns({ node, nodeCore: node, rifty }, { exit: '0', races, pins });
const clean = { oracle: [], differs: [], unpinnedEqual: [] };

describe('differential comparator', () => {
  it('equal observations: no difference', () => {
    expect(run(base)).toEqual(clean);
  });

  it.each([
    ['swapped lines', obs(['r1 => x', 'close => ok', 'finish => ok', ''])],
    ['an extra line', obs(['r1 => x', 'finish => ok', 'uncaught 1 => boom', 'close => ok', ''])],
    ['a missing line', obs(['r1 => x', 'close => ok', ''])],
    ['a changed file', obs(base.stdout, [file('a.txt', 'dat')])],
    ['an extra file', obs(base.stdout, [file('a.txt', 'data'), file('b.txt', '')])],
    ['another exit', obs(base.stdout, undefined, '1')],
    ['another stderr', obs(base.stdout, undefined, '0', 'Error: x\n')],
  ])('%s is a difference', (_, rifty) => {
    expect(run(rifty).differs).not.toEqual([]);
  });

  it('live Node against the core on Node bindings is compared whole too', () => {
    const v = compareColumns(
      { node: base, nodeCore: obs(['r1 => x', 'close => ok', 'finish => ok', '']), rifty: base },
      { exit: '0', races: [], pins: [] },
    );
    expect(v.oracle).not.toEqual([]);
  });

  const race: Race = {
    id: 'w',
    why: 'test',
    outcomes: [
      { lines: ['r1 => x'], files: { 'a.txt': sha256(Buffer.from('data')) } },
      { lines: ['r1 => y'], files: { 'a.txt': sha256(Buffer.from('')) } },
    ],
  };
  it('a race: each declared outcome whole passes', () => {
    const other = obs(['r1 => y', 'finish => ok', 'close => ok', ''], [file('a.txt', '')]);
    expect(run(other, [race])).toEqual(clean);
    expect(run(base, [race], [], other)).toEqual(clean);
  });

  it('a race: a pair of values Node cannot produce is a difference', () => {
    const impossible = obs(['r1 => x', 'finish => ok', 'close => ok', ''], [file('a.txt', '')]);
    expect(run(impossible, [race]).differs).not.toEqual([]);
  });

  it('a race keeps the order of the lines around it', () => {
    const moved = obs(['finish => ok', 'r1 => x', 'close => ok', '']);
    expect(run(moved, [race]).differs).not.toEqual([]);
  });

  const pin: Pin = { owner: 'o', at: 'line', node: 'r1 => x', rifty: ['r1 => z'] };
  it("a pin: rifty's pinned value in Node's place passes", () => {
    expect(run(obs(['r1 => z', 'finish => ok', 'close => ok', '']), [], [pin])).toEqual(clean);
  });

  it('a pin: another rifty value is a difference', () => {
    expect(run(obs(['r1 => q', 'finish => ok', 'close => ok', '']), [], [pin]).differs).not.toEqual(
      [],
    );
  });

  it('a pin: the pinned line at another position is a difference', () => {
    expect(run(obs(['finish => ok', 'r1 => z', 'close => ok', '']), [], [pin]).differs).not.toEqual(
      [],
    );
  });

  it('a files pin: the declared listing passes, another is a difference', () => {
    const p: Pin = {
      owner: 'o',
      at: 'files',
      node: base.files.map((f) => `${f.path} ${f.entry}`).join('\n'),
      rifty: [''],
    };
    expect(run(obs(base.stdout, []), [], [p])).toEqual(clean);
    expect(run(obs(base.stdout, [file('b.txt', '')]), [], [p]).differs).not.toEqual([]);
  });

  it("a pin whose row equals Node's is reported, to be dropped", () => {
    expect(run(base, [], [pin]).unpinnedEqual).toHaveLength(1);
  });

  it("a pin whose Node value Node no longer gives is the oracle's", () => {
    expect(run(base, [], [{ ...pin, node: 'r1 => old' }]).oracle).not.toEqual([]);
  });
});
