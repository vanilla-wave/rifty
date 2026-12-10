/**
 * `util.aborted`'s weak `resource` (Node's `kWeakHandler`): once the resource is collected, an abort
 * no longer settles the promise — live Node v24.16.0 with `--expose-gc` prints no `resolved` for it
 * (the parity case `util/aborted` covers the rest; GC is not reachable from a case).
 */
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { aborted } from './util-aborted.ts';

setFlagsFromString('--expose-gc');
const gc = runInNewContext('gc') as () => void;

describe('util.aborted resource lifetime', () => {
  it('a live resource: the abort resolves the event', async () => {
    const ac = new AbortController();
    const resource = {};
    const p = aborted(ac.signal, resource);
    ac.abort();
    expect(((await p) as Event).type).toBe('abort');
    expect(resource).toBeDefined();
  });

  it('a collected resource: the abort leaves the promise pending', async () => {
    const ac = new AbortController();
    let settled = false;
    (() => {
      void aborted(ac.signal, {}).then(() => {
        settled = true;
      });
    })();
    // A WeakRef keeps its target to the end of the job that made it.
    await new Promise((r) => setTimeout(r, 0));
    // Same task as the collection: no FinalizationRegistry cleanup has run yet.
    gc();
    ac.abort();
    await new Promise((r) => setTimeout(r, 10));
    expect(settled).toBe(false);
  });
});
