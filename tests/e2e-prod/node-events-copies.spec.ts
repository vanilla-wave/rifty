import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Page, expect, test } from '@playwright/test';
import {
  bootProjectFiles,
  expectTerminalContains,
  expectViteDevServerReady,
  openShellTerminal,
  runTerminalLine,
  terminalBuffer,
} from '../e2e/helpers/playground.ts';

/**
 * Shared runtime identity & state across the PRODUCTION Workbench's kernel-worker realm:
 * kernel-worker-entry and the program's entry bundle (`node-entry-bootstrap`) share one copy of
 * every runtime module by construction of the multi-entry worker build, so every row matches live
 * Node v24.16.0 (including `process instanceof EventEmitter`, `defaultMaxListeners`, `process`
 * emitting warnings/inspecting buffers, `Buffer`, `timers`, `chdir`/fs/path, and `umask`/fs).
 */
const NODE = {
  processIsEE: true,
  watcherIsEE: true,
  readableIsEE: true,
  processChainCtorIsEE: true,
  viaProcessCtor: 27,
  processMax: 27,
  watcherMax: 27,
  asyncResource: true,
  message: 'throws must be of type function. Received [Foo]',
  processMessage: 'throws must be of type function. Received [Foo]',
  inspectMax: 'throws ed error. (<Buffer 61 ... 2 more bytes>)',
  processInspectMax: 'throws ed error. (<Buffer 61 ... 2 more bytes>)',
  bufferSame: true,
  emitWarning: 'true MaxListenersExceededWarning',
  processEmitWarning: 'true MaxListenersExceededWarning',
  timersSame: true,
  chdirSync: true,
  umaskFs: 0o600,
  nextTick: true,
  captured: 'r',
  clearImmediateCross: true,
};
const program = readFileSync(
  new URL('../integration/fixtures/node-events-copies.cjs', import.meta.url),
  'utf8',
);

function echoRe(line: string): RegExp {
  return new RegExp(`> ${line.slice(0, 40).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`);
}
async function runLineConfirmed(page: Page, line: string): Promise<void> {
  const re = echoRe(line);
  const echoed = async (): Promise<boolean> => re.test(await terminalBuffer(page));
  for (let attempt = 0; attempt < 3; attempt++) {
    if (await echoed()) return;
    await runTerminalLine(page, line);
    try {
      await expect.poll(echoed, { timeout: 6_000, intervals: [300, 600, 1_000] }).toBe(true);
      return;
    } catch {
      /* echo dropped in a re-render — retry */
    }
  }
  throw new Error(`command line never echoed after retries: ${line.slice(0, 80)}`);
}

test('production build: shared runtime identity and state in the kernel-worker realm', async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'workspace owner is COI/SAB-gated — chromium only');
  test.setTimeout(180_000);
  const oracleDir = mkdtempSync(join(tmpdir(), 'rifty-node-events-copies-'));
  let oracle: string;
  try {
    oracle = execFileSync(process.execPath, ['-e', program], {
      cwd: oracleDir,
      env: {},
      encoding: 'utf8',
    }).trim();
  } finally {
    rmSync(oracleDir, { recursive: true, force: true });
  }
  expect(oracle).toBe(`COPIES ${JSON.stringify(NODE)}`);
  await bootProjectFiles(page);
  expect(await page.evaluate(() => globalThis.crossOriginIsolated)).toBe(true);
  await expectViteDevServerReady(page, 5173, 120_000);
  await openShellTerminal(page);

  // The pre-entry hook and the guest builtins must share the same abort-listener symbols.
  const abortProgram = `const { EventEmitter, addAbortListener, once } = require('node:events');
const { Readable, addAbortSignal } = require('node:stream');
const ac = new AbortController();
const { signal } = ac;
const log = [];
signal.addEventListener('abort', e => { log.push('stop'); e.stopImmediatePropagation(); });
addAbortListener(signal, () => log.push('resisted'));
const stream = addAbortSignal(signal, new Readable({ read() {} }));
stream.on('error', () => {});
const emitter = new EventEmitter();
const result = once(emitter, 'x', { signal }).then(() => 'resolved', e => e.code);
ac.abort();
emitter.emit('x');
result.then(outcome => console.log('ABORT', log.join(','), stream.destroyed, outcome));`;
  const abortOracle = execFileSync(process.execPath, ['-e', abortProgram], {
    env: {},
    encoding: 'utf8',
  }).trim();
  expect(abortOracle).toBe('ABORT stop,resisted true ABORT_ERR');
  await runLineConfirmed(
    page,
    `node -e "eval(Buffer.from('${Buffer.from(abortProgram).toString('base64')}','base64').toString())"`,
  );
  await expectTerminalContains(page, abortOracle, 30_000);

  const b64 = Buffer.from(program).toString('base64');
  await runLineConfirmed(page, `node -e "eval(Buffer.from('${b64}','base64').toString())"`);
  await expectTerminalContains(page, `COPIES ${JSON.stringify(NODE)}`, 30_000);

  // Production workers come from the shared esbuild graph (no Vite `process.env: {}` clobber),
  // matching dev and published `packages/workbench/dist/assets`:
  // 1. Default `node:vm` engine is QuickJS (real realm), matching live Node.
  const vmDefaultOracle = execFileSync(
    process.execPath,
    [
      '-e',
      "const vm = require('vm'); console.log('VM_DEFAULT', vm.runInNewContext('[]') instanceof Array);",
    ],
    { env: {}, encoding: 'utf8' },
  ).trim();
  expect(vmDefaultOracle).toBe('VM_DEFAULT false');
  await runLineConfirmed(
    page,
    `node -e "const vm = require('vm'); console.log('VM_DEFAULT', vm.runInNewContext('[]') instanceof Array)"`,
  );
  await expectTerminalContains(page, 'VM_DEFAULT false', 30_000);

  // 2. `__RIFTY_VM_ENGINE=rewrite` is ADR-0142's declared opt-in with its one-time stderr warning.
  await runLineConfirmed(
    page,
    `__RIFTY_VM_ENGINE=rewrite node -e "const vm = require('vm'); console.log('VM_REWRITE', vm.runInNewContext('[]') instanceof Array)"`,
  );
  await expectTerminalContains(page, 'VM_REWRITE true', 30_000);
  await expectTerminalContains(
    page,
    '[rifty] node:vm is using the hardened-rewrite engine (opt-in)',
    10_000,
  );

  // 3. `NODE_DEBUG=x` reaches `util.debuglog('x').enabled` via the shared active process, matching Node.
  const nodeDebugOracle = execFileSync(
    process.execPath,
    [
      '-e',
      "const util = require('util'); console.log('NODE_DEBUG_X', util.debuglog('x').enabled);",
    ],
    { env: { NODE_DEBUG: 'x' }, encoding: 'utf8' },
  ).trim();
  expect(nodeDebugOracle).toBe('NODE_DEBUG_X true');
  await runLineConfirmed(
    page,
    `NODE_DEBUG=x node -e "const util = require('util'); console.log('NODE_DEBUG_X', util.debuglog('x').enabled)"`,
  );
  await expectTerminalContains(page, 'NODE_DEBUG_X true', 30_000);
});
