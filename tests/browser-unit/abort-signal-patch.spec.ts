import { execFileSync } from 'node:child_process';
import { chromium, expect, test } from '@playwright/test';
import { bootOwner, closeOwner, execLine, gotoHarness, writeOwnerFile } from './fixtures.ts';
import {
  ABORT_SIGNAL_DECLARED_CS,
  ABORT_SIGNAL_DECLARED_NODE,
  ABORT_SIGNAL_DECLARED_PROGRAM,
  ABORT_SIGNAL_ENGINE_FACTS_PROGRAM,
  ABORT_SIGNAL_PARITY_PROGRAM,
} from './fixtures/abort-signal-patch-programs.ts';

function runNodeJson(code: string): Record<string, unknown> {
  const stdout = execFileSync(process.execPath, ['-e', code], {
    encoding: 'utf8',
    env: {},
    timeout: 30_000,
  });
  return JSON.parse(stdout.trim()) as Record<string, unknown>;
}

const RUNNER = `const { spawn } = require('node:child_process');
const file = process.argv[2];
const child = spawn('node', [file], { cwd: process.cwd(), stdio: ['ignore', 'pipe', 'pipe'] });
let stdout = '';
let stderr = '';
child.stdout.setEncoding('utf8').on('data', (c) => { stdout += c; });
child.stderr.setEncoding('utf8').on('data', (c) => { stderr += c; });
child.on('close', (exitCode) => {
  process.stdout.write('@@AS' + JSON.stringify({ stdout, stderr, exitCode }) + 'AS@@\\n');
});
`;

test('Cs AbortSignal.prototype patch: engine facts, parity rows, and declared divergences (COI Workbench)', async ({
  page,
}) => {
  test.setTimeout(180_000);
  const parityOracle = runNodeJson(ABORT_SIGNAL_PARITY_PROGRAM);
  const declaredOracle = runNodeJson(ABORT_SIGNAL_DECLARED_PROGRAM);
  expect(declaredOracle).toEqual(ABORT_SIGNAL_DECLARED_NODE);

  await gotoHarness(page);
  await bootOwner(page, {
    workspaceId: 'bu-abort-signal-patch',
    template: 'hidden-empty',
    persistence: 'ephemeral',
  });
  try {
    const install = await execLine(page, 'npm install');
    expect(install.exit, install.out).toBe(0);
    await writeOwnerFile(page, '/scratch/as/package.json', '{}\n');
    await writeOwnerFile(page, '/scratch/as/runner.cjs', RUNNER);
    await writeOwnerFile(page, '/scratch/as/engine-facts.cjs', ABORT_SIGNAL_ENGINE_FACTS_PROGRAM);
    await writeOwnerFile(page, '/scratch/as/parity.cjs', ABORT_SIGNAL_PARITY_PROGRAM);
    await writeOwnerFile(page, '/scratch/as/declared.cjs', ABORT_SIGNAL_DECLARED_PROGRAM);

    const run = async (file: string): Promise<Record<string, unknown>> => {
      const r = await execLine(page, `node as/runner.cjs as/${file}`);
      const m = /@@AS(.*)AS@@/su.exec(r.out);
      if (!m) throw new Error(`${file}: missing marker\n${r.out}`);
      const parsed = JSON.parse(m[1] as string) as {
        stdout: string;
        stderr: string;
        exitCode: number;
      };
      expect(parsed.exitCode, `${file} stderr: ${parsed.stderr}`).toBe(0);
      return JSON.parse(parsed.stdout.trim()) as Record<string, unknown>;
    };

    // 1. Four Chromium engine facts Cs stands on.
    const facts = await run('engine-facts.cjs');
    expect(facts).toEqual({
      atTargetRegistrationOrder: true,
      stopFlagPersistsOnNonDom: true,
      stopPropagationDoesNotStopSameTarget: true,
      reportErrorRoutesRescuedThrow: true,
    });

    // 2. Resisting & semantics parity rows match live Node v24.16.0.
    const parity = await run('parity.cjs');
    expect(parity).toEqual(parityOracle);

    // 3. Declared Cs divergences from Node (each pinned with Node oracle checked above).
    const declared = await run('declared.cjs');
    expect(declared).toEqual(ABORT_SIGNAL_DECLARED_CS);
  } finally {
    await closeOwner(page);
  }
});

test('Cs AbortSignal.prototype patch: worker-realm GC retention rows in Chromium 148', async ({
  baseURL,
}) => {
  test.setTimeout(120_000);
  const root = process.cwd().replaceAll('\\', '/');
  const workerUrl = `/@fs${root}/tests/browser-unit/fixtures/abort-signal-patch-gc-worker.ts`;
  const browser = await chromium.launch({ args: ['--js-flags=--expose-gc'] });
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    let workerSession: string | undefined;
    let nextId = 1000;
    const pending = new Map<
      number,
      (m: { result?: { usedSize: number }; error?: { message: string } }) => void
    >();
    cdp.on('Target.attachedToTarget', (e) => {
      if (e.targetInfo.type === 'worker') workerSession = e.sessionId;
    });
    cdp.on('Target.receivedMessageFromTarget', (e) => {
      const m = JSON.parse(e.message) as {
        id: number;
        result?: { usedSize: number };
        error?: { message: string };
      };
      pending.get(m.id)?.(m);
      pending.delete(m.id);
    });
    await cdp.send('Target.setAutoAttach', {
      autoAttach: true,
      waitForDebuggerOnStart: false,
      flatten: false,
    });
    await page.exposeFunction('__asHeap', async () => {
      const res = await new Promise<{ usedSize: number }>((resolve, reject) => {
        const id = ++nextId;
        pending.set(id, (m) =>
          m.error ? reject(new Error(m.error.message)) : resolve(m.result as { usedSize: number }),
        );
        void cdp.send('Target.sendMessageToTarget', {
          sessionId: workerSession as string,
          message: JSON.stringify({ id, method: 'Runtime.getHeapUsage', params: {} }),
        });
      });
      return res.usedSize;
    });
    await page.goto(`${baseURL}/unit-harness.html`);
    const result = (await page.evaluate(async (url) => {
      const w = new Worker(url, { type: 'module' });
      return await new Promise<Record<string, unknown>>((resolve) => {
        w.addEventListener('error', (e) => resolve({ error: e.message }));
        w.addEventListener('message', async (e) => {
          const d = e.data as { kind: string; id?: number; result?: Record<string, unknown> };
          if (d.kind === 'ready') w.postMessage({ kind: 'run' });
          else if (d.kind === 'heap') {
            const value = await (
              window as unknown as { __asHeap: () => Promise<number> }
            ).__asHeap();
            w.postMessage({ kind: 'heap-reply', id: d.id, value });
          } else if (d.kind === 'done') resolve(d.result ?? {});
        });
      });
    }, workerUrl)) as Record<string, unknown>;

    expect(result.error).toBeUndefined();
    expect(result.hasGc).toBe(true);
    expect(result.engineFacts).toEqual({
      atTargetRegistrationOrder: true,
      stopFlagPersistsOnNonDom: true,
      stopPropagationDoesNotStopSameTarget: true,
      reportErrorRoutesRescuedThrow: true,
    });
    expect(result.statesRan).toBeLessThanOrEqual(1);
    expect(result.finalizerTargets).toBeLessThanOrEqual(1);
    expect(result.weakOwnersDropped).toEqual({
      owners: expect.any(Number),
      listeners: expect.any(Number),
    });
    expect(
      (result.weakOwnersDropped as { owners: number; listeners: number }).owners,
    ).toBeLessThanOrEqual(1);
    expect(
      (result.weakOwnersDropped as { owners: number; listeners: number }).listeners,
    ).toBeLessThanOrEqual(1);
    expect(result.heldOwnerCalls).toBe(1);
    expect(result.ownersOnePerOwner).toBeLessThanOrEqual(1);
    expect(result.registryTargets).toBeLessThanOrEqual(1);
    expect((result.pathARemove as { callbacksAfter: number }).callbacksAfter).toBeLessThanOrEqual(
      1,
    );
    expect((result.pathAOnceAbort as { fired: number; callbacksAfter: number }).fired).toBe(100);
    expect(
      (result.pathAOnceAbort as { callbacksAfter: number }).callbacksAfter,
    ).toBeLessThanOrEqual(1);
    expect(result.droppedTargetsWithSignal).toBeLessThanOrEqual(1);
    // Path (b): 20k unique event types on kept AbortSignal; measured ~+67 KiB (unfixed: ~+1220 KiB), >=2x headroom.
    expect(result.pathBUnique20kKiB as number).toBeLessThan(400);
    // manyOwners (kept signals): 10k resisting {signal} once fired on kept AbortSignal; >=2x headroom vs unpruned >1500 KiB.
    expect(result.manyOwnersKeptSignalKiB as number).toBeLessThan(600);
    // Path (a) 5k batches: {signal} collected before remove; >=2x headroom vs unfixed >1000 KiB.
    expect(result.pathARemove5kKiB as number).toBeLessThan(600);
    await context.close();
  } finally {
    await browser.close();
  }
});
