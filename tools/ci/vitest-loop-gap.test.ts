import { setImmediate as hostSetImmediate } from 'node:timers';
import { MessageChannel } from 'node:worker_threads';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { riftyProcess } from '../../packages/runtime-js/src/builtins/process.ts';
import {
  installTimerGlobals,
  setImmediate as riftySetImmediate,
} from '../../packages/runtime-js/src/builtins/timers.ts';

// vitest-loop-gap.ts (setupFiles) gives a macrotask turn between rows: a host setImmediate queued by
// a sync row has run when the next row starts, though no row awaited anything. Rows in a describe
// run in order and read what the previous one left.

// What the class needs: the worker reads an I/O completion (its RPC reply) between sync items. A
// MessagePort message, posted by a sync item, is ready at once and is read in the loop's poll phase as
// the reply would be. Without the beforeEach turn the first two describes red, without the afterEach
// turn the third (its afterAll).
const ioThen = (done: () => void) => {
  const { port1, port2 } = new MessageChannel();
  port1.once('message', () => {
    port1.close();
    done();
  });
  port2.postMessage(null);
};

describe('an I/O completion read between sync rows', () => {
  let read = false;
  it('row 1 posts a message and returns sync', () => {
    ioThen(() => {
      read = true;
    });
    expect(read).toBe(false);
  });
  it('row 2 starts after its callback ran', () => expect(read).toBe(true));
});

describe('an I/O completion read between a sync beforeAll and the first row', () => {
  let read = false;
  beforeAll(() => {
    ioThen(() => {
      read = true;
    });
  });
  it('the first row starts after its callback ran', () => expect(read).toBe(true));
});

describe("an I/O completion read between the last row and the suite's afterAll", () => {
  let read = false;
  afterAll(() => {
    expect(read).toBe(true);
  });
  it('the last row posts a message and returns sync', () => {
    ioThen(() => {
      read = true;
    });
  });
});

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
  const names = [
    'process',
    'setImmediate',
    'clearImmediate',
    'setTimeout',
    'clearTimeout',
    'setInterval',
    'clearInterval',
  ];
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
