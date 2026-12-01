// `no-signal-altered-globals-program.ts` on the in-process host: Node's line.
import { expect, it } from 'vitest';
import { runInNode } from '../../src/run-in-node.ts';
import { runInRifty } from '../../src/run-in-rifty.ts';
import {
  noSignalAlteredGlobals,
  noSignalAlteredGlobalsNode,
} from './no-signal-altered-globals-program.ts';

it('calls without a signal are unchanged by altered globals, as in Node', async () => {
  expect(await runInNode(noSignalAlteredGlobals)).toBe(noSignalAlteredGlobalsNode);
  expect(await runInRifty(noSignalAlteredGlobals)).toBe(noSignalAlteredGlobalsNode);
}, 30_000);
