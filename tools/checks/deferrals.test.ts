import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { SITES } from './deferral-sites.mjs';
import {
  ALLOWED,
  checkDeferrals,
  checkSites,
  rawDeferrals,
  scan,
  scanGates,
} from './deferrals.mjs';

describe('check:deferrals', () => {
  it('sees each raw deferral, not its mention in a comment', () => {
    const shapes: readonly (readonly [string, number])[] = [
      ['queueMicrotask(() => cb());', 1],
      ['globalThis.queueMicrotask(cb);', 1],
      ['enqueueMicrotask(() => listener());', 1],
      ['queueMicrotaskPrimordial(run);', 1],
      ['const later = queueMicrotask;', 1],
      ['queueMicrotask(() => queueMicrotask(done));', 2],
      ['Promise.resolve().then(cb);', 1],
      ['Promise.resolve(value).then(cb);', 1],
      ['await null;', 1],
      ['await Promise.resolve();', 1],
      ['Promise.resolve().finally(cb);', 1],
      ['Promise.try(cb);', 1],
      ['// queueMicrotask(cb)', 0],
      ['/** runs in a queueMicrotask(…) */', 0],
      ['deferPool(() => cb()); await done;', 0],
    ];
    for (const [code, count] of shapes)
      expect({ code, count: rawDeferrals(code).length }).toEqual({ code, count });
  });

  it('refuses a new one, a changed count and a stale entry', () => {
    const allowed = [['a.ts', 1, 'why']] as const;
    expect(checkDeferrals(new Map([['a.ts', 1]]), allowed)).toEqual([]);
    expect(checkDeferrals(new Map([['a.ts', 2]]), allowed)).toHaveLength(1);
    expect(checkDeferrals(new Map([['b.ts', 1]]), allowed)).toHaveLength(2);
    expect(checkDeferrals(new Map(), allowed)).toHaveLength(1);
  });

  it('holds on this tree, each exception with its reason', () => {
    const repo = fileURLToPath(new URL('../..', import.meta.url));
    expect(checkDeferrals(scan(repo))).toEqual([]);
    expect(checkSites(scanGates(repo))).toEqual([]);
    for (const [file, , why] of ALLOWED)
      expect({ file, why: why !== '' }).toEqual({ file, why: true });
  });

  it('a gate call without its site, and a site without cells or a reason, are red', () => {
    const site = { file: 'a.ts', site: 's', node: 'n', gates: 1, cells: { valid: 'x' } };
    expect(checkSites(new Map([['a.ts', 1]]), [site])).toEqual([]);
    expect(checkSites(new Map([['a.ts', 2]]), [site])).toHaveLength(1);
    expect(checkSites(new Map([['b.ts', 1]]), [])).toHaveLength(1);
    expect(checkSites(new Map([['a.ts', 1]]), [{ ...site, cells: {} }])).toHaveLength(1);
    expect(checkSites(new Map(), [site])).toHaveLength(1);
    expect(SITES.length).toBeGreaterThan(10);
  });
});
