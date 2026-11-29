// `io-turn-replaced-bind-program.ts` on the in-process host (it emits no 'exit' event: the exit-time
// fault itself is the isolate row, `packages/isolate-host/tests/fs-io-turn.test.ts`).
import { expect, it } from 'vitest';
import { runInNode } from '../../src/run-in-node.ts';
import { runInRifty } from '../../src/run-in-rifty.ts';
import { replacedBind, replacedBindNode } from './io-turn-replaced-bind-program.ts';

it('declared: a throwing guest bind while an fs call schedules its turn', async () => {
  expect(await runInNode(replacedBind)).toBe(replacedBindNode);
  expect(await runInRifty(replacedBind)).toBe('cb bind replaced\n');
}, 30_000);
