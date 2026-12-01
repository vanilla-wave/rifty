// `no-signal-stacks-program.ts` on the in-process host: origin/main's frames, name for name.
import { expect, it } from 'vitest';
import { runInRifty } from '../../src/run-in-rifty.ts';
import { NO_SIGNAL_STACKS_INPROC, NO_SIGNAL_STACKS_PROGRAM } from './no-signal-stacks-program.ts';

it('fs calls without a signal fail with main stacks', async () => {
  expect(await runInRifty({ code: NO_SIGNAL_STACKS_PROGRAM })).toBe(NO_SIGNAL_STACKS_INPROC);
}, 30_000);
