import { setImmediate as hostSetImmediate } from 'node:timers';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { riftyProcess } from '../../packages/runtime-js/src/builtins/process.ts';
import {
  installTimerGlobals,
  setImmediate as riftySetImmediate,
} from '../../packages/runtime-js/src/builtins/timers.ts';

// vitest-loop-gap.ts (setupFiles) gives a macrotask turn between rows: a host setImmediate queued by
// a sync row has run when the next row starts, though no row awaited anything. Rows in a describe
// run in order and read what the previous one left.

describe('a turn between sync rows', () => {
  let ran = 0;
  it('row 1 queues a host setImmediate and returns sync', () => {
    hostSetImmediate(() => {
      ran++;
    });
    expect(ran).toBe(0);
  });
  it('row 2 starts after it ran', () => expect(ran).toBe(1));
});

describe('fake timers left on across rows', () => {
  let ran = 0;
  afterAll(() => {
    vi.useRealTimers();
  });
  it('row 1 turns fake timers on and leaves them on', () => {
    vi.useFakeTimers();
    hostSetImmediate(() => {
      ran++;
    });
  });
  it('row 2 starts (the turn did not hang on a fake clock) after the host callback ran', () => {
    expect(vi.isFakeTimers()).toBe(true);
    expect(ran).toBe(1);
  });
});

describe("a guest process and timers on globalThis (rifty's in-process runners)", () => {
  const g = globalThis as unknown as Record<string, unknown>;
  const names = ['process', 'setImmediate', 'clearImmediate', 'setTimeout', 'clearTimeout'];
  const host = Object.fromEntries(names.map((n) => [n, g[n]]));
  let ran = 0;
  afterAll(() => {
    for (const n of names) g[n] = host[n];
  });
  it('row 1 installs riftyProcess and the rifty timer globals', () => {
    g.process = riftyProcess;
    installTimerGlobals();
    hostSetImmediate(() => {
      ran++;
    });
  });
  it('row 2: the turn happened and left the guest globals as row 1 set them', () => {
    expect(ran).toBe(1);
    expect(g.process).toBe(riftyProcess);
    expect(g.setImmediate).toBe(riftySetImmediate);
  });
});
