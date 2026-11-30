// `host-signal-proxy-program.ts` on the in-process host: Node's line (rifty's runner uses Node's AbortSignal).
import { expect, it } from 'vitest';
import { runInNode } from '../../src/run-in-node.ts';
import { runInRifty } from '../../src/run-in-rifty.ts';
import { hostSignalProxy, hostSignalProxyNode } from './host-signal-proxy-program.ts';

it('a Proxy over a real AbortSignal as signal works, as in Node', async () => {
  expect(await runInNode(hostSignalProxy)).toBe(hostSignalProxyNode);
  expect(await runInRifty(hostSignalProxy)).toBe(hostSignalProxyNode);
}, 30_000);
