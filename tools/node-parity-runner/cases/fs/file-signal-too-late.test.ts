// Declared rows of `file-signal-too-late-program.ts` on the in-process host: rifty's line; Node's
// line where it held in every measured run, else the invariant every run kept (of rifty's too).
import { describe, expect, it } from 'vitest';
import { runInNode } from '../../src/run-in-node.ts';
import { runInRifty } from '../../src/run-in-rifty.ts';
import { tooLate } from './file-signal-too-late-program.ts';

describe('declared: an fs abort after the operation turn is too late in rifty', () => {
  for (const row of tooLate) {
    it(row.name, async () => {
      const rifty = await runInRifty(row.case);
      expect.soft(rifty).toBe(row.rifty);
      if ('invariant' in row.node) {
        const { text, broken } = row.node.invariant;
        expect(broken(rifty), `rifty: ${text}`).toBeNull();
        expect(broken(await runInNode(row.case)), `Node: ${text}`).toBeNull();
      } else {
        const node = row.node;
        if (node.exit !== undefined)
          await expect(runInNode(row.case), node.holds).rejects.toThrow(`Node exited ${node.exit}`);
        else expect(await runInNode(row.case), node.holds).toBe(node.line);
      }
    }, 30_000);
  }
});
