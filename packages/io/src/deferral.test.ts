import { afterEach, describe, expect, it } from 'vitest';
import { registerBuiltin } from './builtin-registry.ts';
import {
  deferDestroyTick,
  deferPool,
  deferTask,
  deferTick,
  deferTickThenPool,
  setProcessEndingProbe,
} from './deferral.ts';

const KINDS = { deferTick, deferDestroyTick, deferPool, deferTask, deferTickThenPool };
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** The deferrals that ran, each tried once with `_exiting` and the process end as given. */
async function ran(exiting: boolean, ending: boolean): Promise<string[]> {
  registerBuiltin('process', () => ({ _exiting: exiting }));
  setProcessEndingProbe(() => ending);
  const out: string[] = [];
  for (const [name, defer] of Object.entries(KINDS)) defer(() => out.push(name));
  await settle();
  return out;
}

afterEach(() => {
  registerBuiltin('process', () => ({}));
  setProcessEndingProbe(() => false);
});

describe('deferral', () => {
  it('before the exit begins each kind is the microtask it was, in order', async () => {
    registerBuiltin('process', () => ({ _exiting: false }));
    const out: string[] = [];
    queueMicrotask(() => out.push('before'));
    for (const [name, defer] of Object.entries(KINDS)) defer(() => out.push(name));
    queueMicrotask(() => out.push('after'));
    await settle();
    expect(out).toEqual(['before', ...Object.keys(KINDS), 'after']);
  });

  it('refuses per kind: a tick by the guest’s `_exiting`, a completion by the process end', async () => {
    expect(await ran(true, true)).toEqual([]);
    expect(await ran(true, false)).toEqual(['deferPool', 'deferTask']);
    expect(await ran(false, true)).toEqual(['deferTick', 'deferDestroyTick']);
  });

  it('asks about the process a task is delivered to', async () => {
    const owner = {};
    setProcessEndingProbe((asked) => asked === owner);
    const out: string[] = [];
    deferTask(() => out.push('active'));
    deferTask(() => out.push('owner'), owner);
    await settle();
    expect(out).toEqual(['active']);
  });

  it('completes a refused request’s own effect, not its callback', async () => {
    setProcessEndingProbe(() => true);
    const out: string[] = [];
    deferPool(
      () => out.push('callback'),
      () => out.push('effect'),
    );
    await settle();
    expect(out).toEqual(['effect']);
  });

  it('a throwing `_exiting` throws from a tick, as Node’s nextTick, and not from destroy()', () => {
    registerBuiltin('process', () =>
      Object.defineProperty({}, '_exiting', {
        get() {
          throw new Error('ge');
        },
      }),
    );
    expect(() => deferTick(() => {})).toThrow('ge');
    expect(() => deferDestroyTick(() => {})).not.toThrow();
  });
});
