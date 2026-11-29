// Declared rows of `file-signal-too-late-program.ts` on the in-process host: Node's line and rifty's.
import { describe, expect, it } from 'vitest';
import { runInNode } from '../../src/run-in-node.ts';
import { runInRifty } from '../../src/run-in-rifty.ts';
import { tooLate } from './file-signal-too-late-program.ts';

describe('declared: an fs abort after the operation turn is too late in rifty', () => {
  for (const row of tooLate) {
    it(row.name, async () => {
      expect(row.node).toContain(await runInNode(row.case));
      expect(await runInRifty(row.case)).toBe(row.rifty);
    }, 30_000);
  }
});
