// `io-turn-replaced-bind-program.ts` on the in-process host (it emits no 'exit' event: the exit-time
// fault itself is the isolate row, `packages/isolate-host/tests/fs-io-turn.test.ts`).
import { expect, it } from 'vitest';
import { runInNode } from '../../src/run-in-node.ts';
import { runInRifty } from '../../src/run-in-rifty.ts';
import {
  replacedBind,
  replacedBindNode,
  replacedMapSet,
  replacedMapSetNode,
} from './io-turn-replaced-bind-program.ts';

it('a throwing guest bind while an fs call schedules its turn: the callback reads the file', async () => {
  expect(await runInNode(replacedBind)).toBe(replacedBindNode);
  // The in-process runner emits no 'exit'.
  expect(await runInRifty(replacedBind)).toBe('cb abc\n');
}, 30_000);

// The fault row of PR #472's `ioTurn` fix: a throw while the turn is scheduled (no end step left).
it('declared: a throwing guest Map.prototype.set while an fs call schedules its turn', async () => {
  expect(await runInNode(replacedMapSet)).toBe(replacedMapSetNode);
  expect(await runInRifty(replacedMapSet)).toBe('cb set replaced\n');
}, 30_000);
