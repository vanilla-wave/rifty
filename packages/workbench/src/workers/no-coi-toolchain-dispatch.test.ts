import { NO_COI_CHILD_NAME } from '@riftydev/runtime-js/internal';
import { describe, expect, it } from 'vitest';
import {
  NO_COI_CHILD_WORKER_NAME,
  dispatchNoCoiToolchainWorker,
} from './no-coi-toolchain-dispatch.ts';

describe('dispatchNoCoiToolchainWorker', () => {
  it('matches NO_COI_CHILD_NAME from runtime-js', () => {
    expect(NO_COI_CHILD_WORKER_NAME).toBe(NO_COI_CHILD_NAME);
  });

  it('routes child worker name only to child entry', async () => {
    let childStarted = 0;
    let ownerLoaded = 0;
    dispatchNoCoiToolchainWorker(
      NO_COI_CHILD_NAME,
      async () => ({
        startNoCoiChildWorker() {
          childStarted += 1;
        },
      }),
      async () => {
        ownerLoaded += 1;
        return { startNoCoiToolchainOwner() {} };
      },
    );
    await Promise.resolve();
    expect(childStarted).toBe(1);
    expect(ownerLoaded).toBe(0);
  });

  it('routes non-child worker name only to owner entry', async () => {
    let childLoaded = 0;
    let ownerStarted = 0;
    dispatchNoCoiToolchainWorker(
      'rifty-toolchain',
      async () => {
        childLoaded += 1;
        return { startNoCoiChildWorker() {} };
      },
      async () => ({
        startNoCoiToolchainOwner() {
          ownerStarted += 1;
        },
      }),
    );
    await Promise.resolve();
    expect(childLoaded).toBe(0);
    expect(ownerStarted).toBe(1);
  });

  it('surfaces child chunk load rejection as an uncaught macrotask throw instead of unhandledrejection', async () => {
    const boom = new TypeError('Failed to fetch dynamically imported module');
    let fatalCallback: (() => void) | null = null;
    dispatchNoCoiToolchainWorker(
      NO_COI_CHILD_NAME,
      async () => {
        throw boom;
      },
      async () => ({ startNoCoiToolchainOwner() {} }),
      (fn) => {
        fatalCallback = fn;
      },
    );
    await Promise.resolve();
    await Promise.resolve();
    expect(fatalCallback).not.toBeNull();
    expect(() => fatalCallback?.()).toThrow(boom);
  });

  it('surfaces owner chunk load rejection as an uncaught macrotask throw', async () => {
    const boom = new Error('owner chunk 404');
    let fatalCallback: (() => void) | null = null;
    dispatchNoCoiToolchainWorker(
      '',
      async () => ({ startNoCoiChildWorker() {} }),
      async () => {
        throw boom;
      },
      (fn) => {
        fatalCallback = fn;
      },
    );
    await Promise.resolve();
    await Promise.resolve();
    expect(fatalCallback).not.toBeNull();
    expect(() => fatalCallback?.()).toThrow(boom);
  });
});
