/**
 * Unit 8b's consumer rows on the in-process host (`packages/isolate-host/tests/stream-consumers.ts`
 * header): each `g-*` program in rifty through `runInRifty` (seeded process, cwd `/app`, so its
 * relative files and `process` are its own) and in live Node through the carrier's `inNode` (the
 * oracle every host shares); stdout compared row by row.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CONSUMER_PINS } from '../../../../packages/isolate-host/tests/stream-consumer-pins.ts';
import {
  CONSUMERS,
  differingRows,
  maskCounts,
  nodePin,
} from '../../../../packages/isolate-host/tests/stream-consumers.ts';
import { inNode } from '../../../../packages/isolate-host/tests/streams-scenario.ts';
import { pinOf } from '../../../../packages/isolate-host/tests/zlib-scenario.ts';
import { runInRifty } from '../../src/run-in-rifty.ts';
import { withRunStdout } from '../../src/run-stdout.ts';
import type { ParityCase } from '../../src/types.ts';

const PROGRAMS = new URL(
  '../../../../packages/isolate-host/tests/fixtures/streams-scenario/',
  import.meta.url,
);

/**
 * Not run in-process; their rows run on the other three hosts. Three need more than the runner's 1 s
 * drain cap, and an in-realm case has no declared bound above it (toolchain-build draft: «an in-realm
 * parity case that needs more than the 1 s drain cap has no declared bound»): what makes them slow is
 * rifty waiting out its own TIMEOUT rows for events Node delivers at once — product gaps with the
 * owners named here, not limits of the runner. `g-gzip-alone`'s outcome races.
 */
const SKIPPED: Readonly<Record<string, string>> = {
  'g-child-stdio':
    'C1 rows wait 10 s each for a same-realm child (runtime-js/child-stdin-destroy-no-eof, runtime-js/child-lifecycle-gaps)',
  'g-http': 'rows wait 3 s each for lifecycle events (net/http-objects-stream-lifecycle)',
  'g-gzip-alone':
    'the run races the compressed bytes: 44 of 50 runs lost them, 5 ended mid-row, 1 completed (runtime-js/zlib-gzip-stream-lost-output-at-exit)',
  'g-net-server':
    'rows wait 3 s each for a reply that never comes (net/net-framed-socket-sync-data-write-dropped)',
};

/**
 * What the run printed, then, when it failed (a throw its process does not route to the program's
 * `'uncaughtException'`), the failure's first line.
 */
async function inRifty(c: ParityCase): Promise<string> {
  const printed: Uint8Array[] = [];
  try {
    return await withRunStdout(
      (bytes) => printed.push(bytes),
      () => runInRifty(c),
    );
  } catch (e) {
    const first = e instanceof Error ? e.message.split('\n')[0] : String(e);
    return `${Buffer.concat(printed).toString('utf8')}runner rejected => ${first}\n`;
  }
}

describe('unit 8b consumer rows vs Node (in-process)', () => {
  it("every program carries the fixtures README's row() text verbatim", () => {
    const readme = readFileSync(new URL('README.md', PROGRAMS), 'utf8');
    const block = /```js\n(\/\/ --- rows:[\s\S]*?\/\/ --- end rows ---\n)```/.exec(readme)?.[1];
    expect(block, 'README row() block').toBeDefined();
    const programs = readdirSync(PROGRAMS).filter((f) => /^g-.*\.cjs$/.test(f));
    expect(programs.sort()).toEqual(
      CONSUMERS.filter((p) => p.source === undefined)
        .map((p) => `${p.id}.cjs`)
        .sort(),
    );
    for (const f of programs)
      expect(readFileSync(new URL(f, PROGRAMS), 'utf8'), f).toContain(block);
  });
  for (const p of CONSUMERS) {
    const kind = p.kind;
    if (kind === null) continue;
    const test = SKIPPED[p.id] === undefined ? it : it.skip;
    test(`${p.id} ${p.title}`, { timeout: 60_000 }, async () => {
      const c: ParityCase = {
        kind,
        cwd: '/app',
        stdin: [],
        ...(p.workers === undefined ? {} : { expectedPhysicalWorkers: p.workers }),
        code: readFileSync(new URL(`${p.id}.cjs`, PROGRAMS), 'utf8'),
      };
      const oracle = maskCounts(pinOf(await inNode(p)));
      expect(oracle, "Node's side").toEqual(nodePin(p.id, 'pipe'));
      const node = { stdout: oracle.stdout };
      const rifty = { stdout: await inRifty(c) };
      const pin = CONSUMER_PINS.inproc[p.id];
      expect(rifty).toEqual(pin?.outcome ?? node);
      expect(differingRows(node, rifty), 'differing keys = the pin’s owned keys').toEqual(
        Object.keys(pin?.rows ?? {}).sort(),
      );
    });
  }
});
