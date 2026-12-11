/**
 * `events.addAbortListener` resists an earlier `stopImmediatePropagation()` on the host
 * `AbortSignal` once the Cs patch (`installAbortSignalPatch`) is installed, matching live Node.
 * Browser hosts: node-file row `events-add-abort-listener-stop-propagation`.
 */
import { addAbortListener as nodeAddAbortListener } from 'node:events';
import { installAbortSignalPatch } from '@riftydev/io';
import { describe, expect, it } from 'vitest';
import { addAbortListener } from './events.ts';

function afterStoppingListener(add: typeof addAbortListener): string[] {
  const seen: string[] = [];
  const ac = new AbortController();
  ac.signal.addEventListener('abort', (event) => {
    seen.push('first: stopImmediatePropagation');
    event.stopImmediatePropagation();
  });
  add(ac.signal, () => seen.push('addAbortListener: ran'));
  ac.signal.addEventListener('abort', () => seen.push('later addEventListener: ran'));
  ac.abort();
  return seen;
}

describe('events.addAbortListener after a listener that stops propagation', () => {
  it('rifty matches Node after installAbortSignalPatch()', () => {
    installAbortSignalPatch();
    const expected = afterStoppingListener(nodeAddAbortListener);
    expect(expected).toEqual(['first: stopImmediatePropagation', 'addAbortListener: ran']);
    expect(afterStoppingListener(addAbortListener)).toEqual(expected);
  });
});
