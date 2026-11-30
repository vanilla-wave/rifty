/**
 * PROBE: the dedicated-worker realm. The page posts `{ kind: 'run', spec }`; host requests (listener
 * counts, heap) go up to the page, which asks Playwright's CDP session for this worker (run.mjs).
 */
import type { HostBridge, RunSpec } from './realm.ts';

const replies = new Map<number, (value: number) => void>();
let next = 0;
const ask = (op: string, type?: string) =>
  new Promise<number>((resolve) => {
    const id = ++next;
    replies.set(id, resolve);
    postMessage({ kind: 'ask', id, op, type });
  });
const bridge: HostBridge = { count: (type) => ask('count', type), heap: () => ask('heap') };
addEventListener('message', async (event: MessageEvent) => {
  const data = event.data as { kind: string; id?: number; value?: number; spec?: RunSpec };
  if (data.kind === 'reply') {
    replies.get(data.id as number)?.(data.value as number);
    replies.delete(data.id as number);
    return;
  }
  try {
    const { runAl } = await import('./realm.ts');
    postMessage({ kind: 'done', result: await runAl(data.spec as RunSpec, bridge) });
  } catch (error) {
    postMessage({
      kind: 'done',
      result: { error: `${(error as Error)?.name}: ${(error as Error)?.message}` },
    });
  }
});
postMessage({ kind: 'ready' });
