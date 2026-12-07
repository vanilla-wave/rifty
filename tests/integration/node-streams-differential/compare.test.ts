/**
 * The differential's comparator (compare.ts) on hand-built observations: every kind of difference
 * is seen, every tolerated one only as declared (review of PR #471 round 2, S1).
 */
import { describe, expect, it } from 'vitest';
import {
  type Observation,
  type Pin,
  type Race,
  compareColumns,
  maskPaths,
  sha256,
  stderrWithoutFrames,
} from './compare.ts';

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

  const two: Race = {
    id: 'two',
    why: 'test',
    outcomes: [{ lines: ['r1 => x', 'finish => ok'] }, { lines: ['r1 => y', 'finish => ok'] }],
  };
  it('a multi-line race outcome keeps the order of its own lines', () => {
    expect(run(base, [two])).toEqual(clean);
    expect(run(obs(['finish => ok', 'r1 => x', 'close => ok', '']), [two]).differs).not.toEqual([]);
  });

  it("a race's pinned rifty outcome passes; Node's other outcome there is reported, to be dropped", () => {
    const pinned: Race = { ...two, rifty: { outcome: 1, owner: 'o' } };
    expect(run(obs(['r1 => y', 'finish => ok', 'close => ok', '']), [pinned])).toEqual(clean);
    expect(run(base, [pinned]).unpinnedEqual).toHaveLength(1);
  });

  it("a pinned race: a rifty outcome outside Node's set is a difference, not a moved pin", () => {
    const pinned: Race = { ...two, rifty: { outcome: 1, owner: 'o' } };
    const v = run(obs(['r1 => z', 'finish => ok', 'close => ok', '']), [pinned]);
    expect(v.differs).toContainEqual(expect.stringContaining('race two: no declared outcome'));
    expect(v.unpinnedEqual).toEqual([]);
  });

  it('stderr: only real stack frames and the loader excerpt go', () => {
    expect(stderrWithoutFrames('warn\n  at least 3 items\n')).not.toBe(
      stderrWithoutFrames('warn\n  at most 1 item\n'),
    );
    expect(stderrWithoutFrames('    at user-data\n')).toBe('    at user-data\n');
    expect(
      stderrWithoutFrames(
        'Error: x\n    at f (/a/b.js:1:2)\n    at /a/c.js:3:4\n    at new Promise (<anonymous>)\n    at async Promise.all (index 0)\n',
      ),
    ).toBe('Error: x\n');
    expect(stderrWithoutFrames('/a/b.js:3\n  throw e;\n  ^\n\nError: x\n')).toBe('\nError: x\n');
    expect(stderrWithoutFrames('warn x:3\nline\n ^\n')).toBe('warn x:3\nline\n ^\n');
    expect(stderrWithoutFrames('<entry>/p.cjs:18\n  throw e;\n  ^\n\nError: x\n')).toBe(
      '\nError: x\n',
    );
    expect(
      stderrWithoutFrames('Error: x\n    at process.f (node:internal/q:90:21) {\n  code: 1\n}\n'),
    ).toBe('Error: x\n  code: 1\n}\n');
  });

  it("paths: each column's own directories by name, longest first, nothing else", () => {
    const dirs = [
      ['/tmp/a', '<root>'],
      ['/tmp/a/w', '<cwd>'],
    ] as const;
    expect(maskPaths('/tmp/a/w/x /tmp/a/y /tmp/ab', dirs)).toBe('<cwd>/x <root>/y /tmp/ab');
    expect(maskPaths("at (/tmp/a:1:2) '/tmp/a' /tmp/a", dirs)).toBe(
      "at (<root>:1:2) '<root>' <root>",
    );
  });
});
