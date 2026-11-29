// Declared rows of `file-signal-too-late-program.ts` on the in-process host: rifty's line; Node's
// property where one held in every measured run.
import { describe, expect, it } from 'vitest';
import { runInNode } from '../../src/run-in-node.ts';
import { runInRifty } from '../../src/run-in-rifty.ts';
import { tooLate } from './file-signal-too-late-program.ts';

describe('declared: an fs abort after the operation turn is too late in rifty', () => {
  for (const row of tooLate) {
    it(row.name, async () => {
      expect(await runInRifty(row.case)).toBe(row.rifty);
      if (row.node) expect(row.node.test(await runInNode(row.case)), row.node.holds).toBe(true);
    }, 30_000);
  }
});
