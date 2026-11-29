// Guard (`fs-signal-ignored-program.ts`) on the in-process host: Node's line and rifty's.
import { expect, it } from 'vitest';
import { runInNode } from '../../src/run-in-node.ts';
import { runInRifty } from '../../src/run-in-rifty.ts';
import {
  fsSignalIgnored,
  fsSignalIgnoredNode,
  fsSignalIgnoredRifty,
} from './fs-signal-ignored-program.ts';

it('declared: fs ignores an aborted signal (Acceptance 5a, PR #492)', async () => {
  expect(await runInNode(fsSignalIgnored)).toBe(fsSignalIgnoredNode);
  expect(await runInRifty(fsSignalIgnored)).toBe(fsSignalIgnoredRifty);
}, 30_000);
