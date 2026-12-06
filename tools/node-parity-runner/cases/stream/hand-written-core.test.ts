/**
 * io's hand-written `Readable` on the in-process host, until `runtime-js/stream-core-node-sources`
 * removes it: PR #486's two guards, which ran on the isolate alone and cover Node's core there since
 * unit 8c-i. A sample, the programs unchanged (`packages/isolate-host/tests/`):
 * - before the exit, as `main` before #486 (its column, `hand-written-before-exit.json`, recorded by
 *   the isolate over this core): every 8th program and every single shape but `shape/order`, which
 *   the in-process tick order decides;
 * - at the exit (`node-flowing.ts`, `once-exiting.ts`), as live Node: one `node -e` a cell.
 */
import { describe, expect, it } from 'vitest';
import { cells, runNode } from '../../../../packages/isolate-host/tests/exit-differential-cells.ts';
import {
  batchCode,
  beforeExitPrograms,
} from '../../../../packages/isolate-host/tests/streams-before-exit.ts';
import { runInRifty } from '../../src/run-in-rifty.ts';
import recorded from './hand-written-before-exit.json' with { type: 'json' };

/** Under the runner's 1 s drain cap: a program takes 14 one-millisecond timers. */
const PER_RUN = 24;
const AT_EXIT = [
  'stream:exit:flowing/read',
  'stream:exit:readable/pushEnd',
  'stream:exit:readable/resumePushEnd',
  'stream:exit:bufferedRead/read',
  'stream:exit:bufferedPaused/resumeEnd',
  'stream:exit:iterator/pushRead',
  'stream:exit:objects/dataPush',
  'stream:exit:objects/readableEnd',
  'stream:exit:pulls/pushRead',
  'stream:exit:pulls/pushNext',
  'stream:exit:passThrough/pipe',
  'stream:exit:passThrough/push',
  'stream:exit:dataReadable/readableEnd',
  'stream:explicit:passReadable/read',
  'stream:explicit:resumed/resumeEnd',
];

describe('the hand-written stream core, in-process (PR #486)', () => {
  it('behaves before the exit as on main', { timeout: 120_000 }, async () => {
    const sample = beforeExitPrograms().filter(
      ({ id }, i) => (i % 8 === 0 || id.startsWith('shape/')) && id !== 'shape/order',
    );
    const here: Record<string, string> = {};
    for (let i = 0; i < sample.length; i += PER_RUN) {
      const code = batchCode(sample.slice(i, i + PER_RUN));
      for (const line of (await runInRifty({ kind: 'cjs', code, cwd: '/app' })).split('\n'))
        if (line.startsWith('@@')) {
          const [id, log] = JSON.parse(line.slice(2)) as [string, string];
          here[id] = log;
        }
    }
    expect(here).toEqual(recorded);
  });

  it('behaves at the exit as live Node', { timeout: 180_000 }, async () => {
    const all = new Map(cells().map((c) => [c.id, c]));
    for (let i = 0; i < AT_EXIT.length; i += 5) {
      const batch = AT_EXIT.slice(i, i + 5).map((id) => {
        const cell = all.get(id);
        if (cell === undefined) throw new Error(`no cell ${id}`);
        return cell;
      });
      const out = JSON.parse(
        await runInRifty({
          kind: 'node-cli-eval',
          code: '',
          cwd: '/',
          expectedPhysicalWorkers: batch.length,
          nodeCliEval: {
            sequential: batch.map(({ id, code }) => ({ label: id, nodeArgv: ['-e', code] })),
          },
        }),
      ) as { label: string; stdout: string; code: number }[];
      expect(out.map(({ label, stdout, code }) => ({ label, stdout, exitCode: code }))).toEqual(
        batch.map(({ id, code }) => {
          const node = runNode(code, 'e');
          if (!('stdout' in node)) throw new Error(`${id}: ${JSON.stringify(node)}`);
          expect(node.stdout, `${id} prints`).not.toBe('');
          return { label: id, stdout: node.stdout, exitCode: node.exitCode };
        }),
      );
    }
  });
});
