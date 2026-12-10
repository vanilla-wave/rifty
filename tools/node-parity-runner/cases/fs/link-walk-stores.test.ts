// The link-walk cases on rifty's other store: OPFS-backed (`RunInRiftyOptions.opfsStore`), each
// answer against Node's, as the parity lane holds the memory store to it.
import { describe, expect, it } from 'vitest';
import { normalise } from '../../src/diff.ts';
import { runInNode } from '../../src/run-in-node.ts';
import { runInRifty } from '../../src/run-in-rifty.ts';
import type { ParityCase } from '../../src/types.ts';
import { linkWalkAsync } from './link-walk-async.ts';
import cwd from './link-walk-cwd.case.ts';
import matrix from './link-walk-matrix.case.ts';

const cases: ReadonlyArray<[string, ParityCase]> = [
  ['link-walk-matrix', matrix],
  ['link-walk-cwd', cwd],
  ...['file', 'dir', 'chain', 'dangling', 'loop', 'missing'].map((kind): [string, ParityCase] => [
    `link-walk-async-${kind}`,
    linkWalkAsync(kind),
  ]),
];

describe('link walks on the OPFS-backed store answer as Node', () => {
  for (const [name, c] of cases) {
    it(name, async () => {
      const node = normalise(await runInNode(c));
      expect(normalise(await runInRifty(c, { opfsStore: true }))).toBe(node);
    }, 90_000);
  }
});
