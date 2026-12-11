/**
 * No-COI SDK stream-object inventory & 2-column blocking host-specific operation tables (PR-1 of
 * the browser `node:stream` core cut):
 *
 * 1. Classification of all live-Node stream entries + browser/runtime objects on the no-COI SDK
 *    host (with Service Worker enabled so `child_process.spawn('node', …)` uses
 *    `no-coi-child-process.ts`).
 * 2. Blocking CI gate asserts two columns (`live Node v24.16.0` | `SDK today`) for SDK's
 *    host-specific objects:
 *      - SDK `process.stdout` & `process.stderr` (`no-coi-project-command.ts:117-125` monkey-patched
 *        `write` that drops its callback and encoding)
 *      - Chromium native `stream/web.{ReadableStream,WritableStream,TransformStream,CompressionStream,DecompressionStream}`
 *      - SDK no-COI child process `child.stdin` (`no-coi-child-process.ts`)
 *    Other `core` instances have no rows here, owner `runtime-js/stream-core-node-sources`.
 * 3. On-demand 3rd-column planning table (`Node core 8a over SDK today`) is NOT asserted in CI and
 *    excludes `core`-class objects (`child.stdin`, which switches onto Node's `Writable` during
 *    wiring, by the same rule as `IncomingMessage`/`zlib.Gzip`):
 *      GENERATE_CORE_PLAN=1 pnpm exec playwright test --config playwright.no-coi.config.ts --project=chromium tests/no-coi/stream-objects.spec.ts
 *
 * Pin regeneration (never hand-edited):
 *   UPDATE_PINS=1 pnpm exec playwright test --config playwright.no-coi.config.ts --project=chromium tests/no-coi/stream-objects.spec.ts
 */
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  type CorePlanCell,
  type OpCellPin,
  buildCorePlanFile,
  forbidden,
  mergeMonotonicPins,
  outcome,
} from '../integration/browser-stream-objects/analysis.ts';
import { type Page, expect, test } from './fixtures/test.ts';
import recordedOps from './stream-object-ops.json' with { type: 'json' };
import recordedClasses from './stream-objects.json' with { type: 'json' };

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '../..');
const SHARED = join(here, '../integration/browser-stream-objects');
const CLASSIFY_TEXT = readFileSync(join(SHARED, 'classify.cjs'), 'utf8');
const OPS_TEXT = readFileSync(join(SHARED, 'ops.cjs'), 'utf8');
const UPDATE_PINS = process.env.UPDATE_PINS === '1';
const GENERATE_CORE_PLAN = process.env.GENERATE_CORE_PLAN === '1';
const ROOT = process.cwd().replaceAll('\\', '/');

const SDK_CORE_PLAN_COMMAND =
  'GENERATE_CORE_PLAN=1 pnpm exec playwright test --config playwright.no-coi.config.ts --project=chromium tests/no-coi/stream-objects.spec.ts';

const SDK_EXCLUDED_CORE_OBJECTS = [
  'child.stdin (no-coi-child-process) (`no-coi-child-process.ts` — classified `core`, `new Writable`)',
  'http.IncomingMessage / IncomingMessageFromFetch / zlib.Gzip (classified `core`)',
] as const;

const SDK_OP_OWNERS: Readonly<Record<string, string>> = {
  'process.stdout (SDK)':
    'PR-6 (8c-b stream-members / runtime-js/process-stdio-writable-end-surface + no-coi-project-command.ts write callback drop)',
  'process.stderr (SDK)':
    'PR-6 (8c-b stream-members / runtime-js/process-stdio-writable-end-surface + no-coi-project-command.ts write callback drop)',
  'stream/web.ReadableStream': 'runtime-js/stream-web-streams-in-finished-pipeline',
  'stream/web.WritableStream': 'runtime-js/stream-web-streams-in-finished-pipeline',
  'stream/web.TransformStream': 'runtime-js/stream-web-streams-in-finished-pipeline',
  'stream/web.CompressionStream': 'runtime-js/stream-web-streams-in-finished-pipeline',
  'stream/web.DecompressionStream': 'runtime-js/stream-web-streams-in-finished-pipeline',
  'child.stdin (no-coi-child-process)':
    'PR-6 (8c-b / no-coi-child-process.ts Writable on Node core)',
};

/**
 * Every `other`-classified entry in `stream-objects.json` is either measured directly in this SDK
 * spec (`stream/web.*`, SDK `process.stdout`/`stderr`) or uses the exact same JS factory already
 * measured across all 26 operations in `tests/integration/browser-stream-objects.test.ts` (asserted
 * in the classify test so no SDK `other` object can slip through undocumented).
 */
const SDK_OTHER_COVERAGE: Readonly<Record<string, string>> = {
  'stream/web ReadableStream': 'measured here (Chromium WHATWG ReadableStream)',
  "new Blob(['hi']).stream()":
    'returns Chromium WHATWG ReadableStream (measured here via `stream/web.ReadableStream`)',
  'new Request(…).body':
    'returns Chromium WHATWG ReadableStream (measured here via `stream/web.ReadableStream`)',
  'new Response(…).body':
    'returns Chromium WHATWG ReadableStream (measured here via `stream/web.ReadableStream`)',
  'stream/web WritableStream': 'measured here (Chromium WHATWG WritableStream)',
  'stream/web TransformStream': 'measured here (Chromium WHATWG TransformStream)',
  'stream/web TextEncoderStream':
    'identical 26-op behavior to TransformStream (measured here via `stream/web.TransformStream`)',
  'stream/web TextDecoderStream':
    'identical 26-op behavior to TransformStream (measured here via `stream/web.TransformStream`)',
  'stream/web CompressionStream': 'measured here (Chromium WHATWG CompressionStream)',
  'stream/web DecompressionStream': 'measured here (Chromium WHATWG DecompressionStream)',
  'process stdout': 'measured here (`process.stdout (SDK)`)',
  'process stderr': 'measured here (`process.stderr (SDK)`)',
  'process stdin': 'shared factory `NodeStdinEmitter` — measured in-process (`process.stdin`)',
  'readline.createInterface({ input }).input':
    'shared factory `NodeStdinEmitter` — measured in-process (`process.stdin`)',
  "child_process.spawn('node', …) child process.stdin":
    'no-COI Worker route `NodeStdinEmitter` — same factory as `process.stdin` (measured in-process)',
  "child_process.spawn('node', …) child process.stdout":
    'no-COI Worker route `makeStdioWriter` — same factory as in-process `process.stdout`',
  "child_process.spawn('node', …) child process.stderr":
    'no-COI Worker route `makeStdioWriter` — same factory as in-process `process.stderr`',
  'crypto Hash': 'shared factory — measured in-process (`crypto.Hash`)',
  "crypto.createHash('sha256')": 'shared factory — measured in-process (`crypto.Hash`)',
  'crypto Hmac': 'shared factory — measured in-process (`crypto.Hmac`)',
  "crypto.createHmac('sha256', 'k')": 'shared factory — measured in-process (`crypto.Hmac`)',
  'fs ReadStream': 'shared factory — measured in-process (`fs.ReadStream`)',
  'fs FileReadStream': 'shared factory — measured in-process (`fs.ReadStream`)',
  'fs.createReadStream()': 'shared factory — measured in-process (`fs.ReadStream`)',
  'fs WriteStream': 'shared factory — measured in-process (`fs.WriteStream`)',
  'fs FileWriteStream': 'shared factory — measured in-process (`fs.WriteStream`)',
  'fs.createWriteStream()': 'shared factory — measured in-process (`fs.WriteStream`)',
  'http ServerResponse': 'shared factory — measured in-process (`http.ServerResponse`)',
  'http.createServer() res': 'shared factory — measured in-process (`http.ServerResponse`)',
  'http.request(…)': 'shared factory — measured in-process (`http.ClientRequest`)',
  'https.request(…)': 'shared factory — measured in-process (`http.ClientRequest`)',
  'http.createServer() req.socket': 'shared factory — measured in-process (`req.socket`)',
  'http.request() req.socket': 'shared factory — measured in-process (`clientRes.socket`)',
  'http.request() res.socket': 'shared factory — measured in-process (`clientRes.socket`)',
  'http upgrade server socket': 'shared factory — measured in-process (`WebSocketUpgradeSocket`)',
  'http upgrade client socket': 'shared factory — measured in-process (`WebSocketClientSocket`)',
  'net.createServer() socket': 'shared factory — measured in-process (`net.Server socket`)',
  'net Socket': 'shared factory — measured in-process (`net.Socket`)',
  'new net.Socket()': 'shared factory — measured in-process (`net.Socket`)',
};

const [OPS_LIST] = JSON.parse(
  spawnSync(process.execPath, [join(SHARED, 'ops.cjs'), 'list'], { encoding: 'utf8' }).stdout,
) as [string[], string[]];

function gitHeadSha(): string {
  return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim();
}

function parseTagJson<T>(stdout: string, tag: string): T {
  const prefix = `@@${tag} `;
  const line = stdout.split(/\r?\n/).find((l) => l.startsWith(prefix));
  if (line === undefined) {
    throw new Error(`missing ${prefix} in:\n${stdout.slice(0, 800)}`);
  }
  return JSON.parse(line.slice(prefix.length)) as T;
}

function parseOpLine(text: string, cell: string): string {
  const prefix = `@@${cell} => `;
  const line = text.split(/\r?\n/).find((l) => l.startsWith(prefix));
  return line === undefined ? 'no line' : line.slice(prefix.length);
}

function nodeEntries(): string[] {
  const dir = mkdtempSync(join(tmpdir(), 'sdk-bso-list-'));
  writeFileSync(join(dir, 'classify.cjs'), CLASSIFY_TEXT);
  try {
    const r = spawnSync(process.execPath, ['classify.cjs', 'list'], {
      cwd: dir,
      encoding: 'utf8',
    });
    return parseTagJson<string[]>(r.stdout, 'LIST');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function nodeBatchOps(name: string): Promise<Record<string, string>> {
  const dir = mkdtempSync(join(tmpdir(), 'sdk-bso-node-batch-'));
  writeFileSync(join(dir, 'ops.cjs'), OPS_TEXT);
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['ops.cjs', 'batch', name, '--out=batch.txt'], {
      cwd: dir,
      env: { PATH: process.env.PATH ?? '/usr/bin:/bin' },
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    let stderr = '';
    child.stderr.on('data', (d) => {
      stderr += d;
    });
    const timer = setTimeout(() => child.kill('SIGKILL'), 60_000);
    child.on('close', (code) => {
      clearTimeout(timer);
      try {
        const out = readFileSync(join(dir, 'batch.txt'), 'utf8');
        if (code !== 0 && !out.includes('@@BATCH ')) {
          reject(new Error(`node batch ${name} failed: ${stderr}`));
          return;
        }
        resolve(parseTagJson<Record<string, string>>(out, 'BATCH'));
      } catch (e) {
        reject(e);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
  });
}

function nodeSingleOp(op: string, name: string): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'sdk-bso-node-op-'));
  writeFileSync(join(dir, 'ops.cjs'), OPS_TEXT);
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['ops.cjs', op, name, '--out=res.txt'], {
      cwd: dir,
      env: { PATH: process.env.PATH ?? '/usr/bin:/bin' },
      stdio: 'pipe',
    });
    child.stdout.resume();
    child.stderr.resume();
    child.stdin.end();
    const timer = setTimeout(() => child.kill('SIGKILL'), 15_000);
    child.on('close', () => {
      clearTimeout(timer);
      let out = 'no line';
      try {
        out = parseOpLine(readFileSync(join(dir, 'res.txt'), 'utf8'), `${op} ${name}`);
      } catch {}
      rmSync(dir, { recursive: true, force: true });
      resolve(out);
    });
  });
}

async function nodeSingleAll(target: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const queue = [...OPS_LIST];
  const worker = async (): Promise<void> => {
    for (let op = queue.shift(); op !== undefined; op = queue.shift()) {
      out[op] = await nodeSingleOp(op, target);
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
  return out;
}

interface SdkCommandSpec {
  readonly line: string;
  readonly readFile?: string;
}

interface SdkCommandOutcome {
  readonly exitCode: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly fileText?: string;
}

async function runInSdk(
  page: Page,
  files: Readonly<Record<string, string>>,
  commands: readonly SdkCommandSpec[],
  serviceWorker = false,
): Promise<SdkCommandOutcome[]> {
  await page.goto('/no-coi-harness.html');
  return await page.evaluate(
    async ({ root, files, commands, sw }): Promise<SdkCommandOutcome[]> => {
      interface Outcome {
        stdout: string;
        stderr: string;
        exitCode: number | null;
      }
      interface Sandbox {
        fs: {
          writeFile(p: string, d: Uint8Array | string): Promise<void>;
          readFile(p: string): Promise<Uint8Array>;
        };
        project(o: { root: string }): {
          run(line: string): { completion: Promise<Outcome>; stop(): Promise<unknown> };
        };
        dispose(): void;
      }
      const { createSandbox } = await import(`/@fs${root}/packages/rifty/src/index.ts`);
      const sandbox = (await createSandbox({
        requireCrossOriginIsolation: false,
        ...(sw ? { serviceWorkerUrl: '/sw.js' } : { skipServiceWorker: true }),
        toolchain: {
          workerUrl: `/@fs${root}/packages/workbench/src/workers/no-coi-toolchain-worker.ts`,
        },
      })) as Sandbox;
      try {
        const dir = '/bso';
        for (const [name, content] of Object.entries(files)) {
          await sandbox.fs.writeFile(`${dir}/${name}`, content);
        }
        const results: SdkCommandOutcome[] = [];
        const decoder = new TextDecoder();
        for (const cmd of commands) {
          const done = await sandbox.project({ root: dir }).run(cmd.line).completion;
          let fileText: string | undefined;
          if (cmd.readFile) {
            try {
              const bytes = await sandbox.fs.readFile(`${dir}/${cmd.readFile}`);
              fileText = decoder.decode(bytes);
            } catch {}
          }
          results.push({
            exitCode: done.exitCode,
            stdout: done.stdout,
            stderr: done.stderr,
            ...(fileText !== undefined ? { fileText } : {}),
          });
        }
        return results;
      } finally {
        sandbox.dispose();
      }
    },
    { root: ROOT, files, commands, sw: serviceWorker },
  );
}

function mergePinFile(filePath: string, updates: Record<string, OpCellPin>): void {
  let existing: Record<string, OpCellPin> = {};
  try {
    existing = JSON.parse(readFileSync(filePath, 'utf8')) as Record<string, OpCellPin>;
  } catch {}
  const merged = mergeMonotonicPins(existing, updates);
  writeFileSync(filePath, `${JSON.stringify(merged, null, 2)}\n`);
}

function assertObjectCells(
  label: string,
  nodeMap: Record<string, string>,
  todayMap: Record<string, string>,
): void {
  const owner = SDK_OP_OWNERS[label] ?? 'UNOWNED';
  const built: Record<string, OpCellPin> = {};
  for (const op of OPS_LIST) {
    const cell = `${op} ${label}`;
    const n = nodeMap[op] ?? 'no line';
    const t = todayMap[op] ?? 'no line';
    expect(n, `${cell} node`).not.toBe('no line');
    expect(t, `${cell} today`).not.toBe('no line');
    const tf = forbidden(n, t);
    built[cell] = {
      node: n,
      today: t,
      owner,
      ...(tf !== undefined ? { todayForbidden: tf } : {}),
    };
  }
  if (UPDATE_PINS) {
    mergePinFile(join(here, 'stream-object-ops.json'), built);
    return;
  }
  if (GENERATE_CORE_PLAN) return;
  const pins = recordedOps as Readonly<Record<string, OpCellPin>>;
  const diffs: Record<string, unknown> = {};
  for (const [cell, actual] of Object.entries(built)) {
    const pin = pins[cell];
    if (
      pin === undefined ||
      actual.node !== pin.node ||
      actual.today !== pin.today ||
      actual.todayForbidden !== pin.todayForbidden ||
      pin.owner !== owner
    ) {
      diffs[cell] = { actual, pin };
    }
  }
  expect(diffs).toEqual({});
}

function collectPlanCells(
  out: Record<string, CorePlanCell>,
  label: string,
  nodeMap: Record<string, string>,
  todayMap: Record<string, string>,
  coreMap: Record<string, string>,
): void {
  const owner = SDK_OP_OWNERS[label] ?? 'UNOWNED';
  for (const op of OPS_LIST) {
    const cell = `${op} ${label}`;
    const n = nodeMap[op] ?? 'no line';
    const t = todayMap[op] ?? 'no line';
    const c = coreMap[op] ?? 'no line';
    const tf = forbidden(n, t);
    const cf = forbidden(n, c);
    const nOut = outcome(n);
    const tOut = outcome(t);
    const cOut = outcome(c);
    out[cell] = {
      node: n,
      today: t,
      core: c,
      owner,
      ...(tf !== undefined ? { todayForbidden: tf } : {}),
      ...(cf !== undefined ? { coreForbidden: cf } : {}),
      ...(tOut === nOut && cOut !== nOut ? { lost: true } : {}),
      ...(tOut !== nOut && cOut === nOut ? { gained: true } : {}),
    };
  }
}

test('No-COI SDK: classifies all live-Node stream entries + runtime objects', async ({ page }) => {
  test.setTimeout(180_000);
  if (GENERATE_CORE_PLAN) return;
  const entries = nodeEntries();
  const [r] = await runInSdk(
    page,
    {
      'classify.cjs': CLASSIFY_TEXT,
      'entries.json': JSON.stringify(entries),
      'run-classify.cjs': `
        const fs = require('node:fs');
        const entries = JSON.parse(fs.readFileSync('entries.json', 'utf8'));
        process.argv = [process.argv[0], 'classify.cjs', 'classify', ...entries];
        require('./classify.cjs');
      `,
    },
    [{ line: 'node run-classify.cjs' }],
    true,
  );
  expect(r?.exitCode, r?.stderr).toBe(0);
  const meta = parseTagJson<{ legacyStreamChain: boolean }>(r!.stdout, 'META');
  expect(meta.legacyStreamChain).toBe(false);
  const classified = parseTagJson<Record<string, string>>(r!.stdout, 'CLASSIFY');

  const sorted = Object.fromEntries(
    Object.entries(classified).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );
  if (UPDATE_PINS) {
    writeFileSync(join(here, 'stream-objects.json'), `${JSON.stringify(sorted, null, 2)}\n`);
  } else {
    expect(sorted).toEqual(recordedClasses);
  }

  const others = Object.keys(sorted)
    .filter((k) => sorted[k]?.startsWith('other '))
    .sort();
  expect(others).toEqual(Object.keys(SDK_OTHER_COVERAGE).sort());
});

test('No-COI SDK: Chromium WHATWG web streams + process.stdout/stderr × 26 ops (Node | today)', async ({
  page,
}) => {
  test.setTimeout(240_000);
  const webObjects = [
    'stream/web.ReadableStream',
    'stream/web.WritableStream',
    'stream/web.TransformStream',
    'stream/web.CompressionStream',
    'stream/web.DecompressionStream',
  ] as const;
  const stdioTargets = ['process.stdout', 'process.stderr'] as const;

  const nodeWebPromise = Promise.all(
    webObjects.map(async (o) => [o, await nodeBatchOps(o)] as const),
  );
  const nodeStdioPromise = Promise.all([
    nodeSingleAll('process.stdout'),
    nodeSingleAll('process.stderr'),
  ]);

  const files: Record<string, string> = { 'ops.cjs': OPS_TEXT };
  if (GENERATE_CORE_PLAN) {
    const { buildGuestCoreBundle } = await import(
      '../integration/browser-stream-objects/guest-core-bundle.ts'
    );
    files['guest-node-core.cjs'] = buildGuestCoreBundle();
  }

  const commands: SdkCommandSpec[] = [];
  for (const obj of webObjects) {
    commands.push({ line: `node ops.cjs batch ${obj} --out=today.txt`, readFile: 'today.txt' });
    if (GENERATE_CORE_PLAN) {
      commands.push({
        line: `node ops.cjs batch ${obj} --core=./guest-node-core.cjs --out=core.txt`,
        readFile: 'core.txt',
      });
    }
  }
  for (const target of stdioTargets) {
    for (const op of OPS_LIST) {
      commands.push({ line: `node ops.cjs ${op} ${target} --out=res.txt`, readFile: 'res.txt' });
    }
    if (GENERATE_CORE_PLAN) {
      for (const op of OPS_LIST) {
        commands.push({
          line: `node ops.cjs ${op} ${target} --core=./guest-node-core.cjs --out=res.txt`,
          readFile: 'res.txt',
        });
      }
    }
  }

  const outs = await runInSdk(page, files, commands, false);
  const nodeWeb = Object.fromEntries(await nodeWebPromise);
  const [nodeStdout, nodeStderr] = await nodeStdioPromise;
  const nodeStdio: Record<string, Record<string, string>> = {
    'process.stdout': nodeStdout,
    'process.stderr': nodeStderr,
  };
  const planCells: Record<string, CorePlanCell> = {};
  let idx = 0;

  for (const obj of webObjects) {
    const todayOut = outs[idx++]!;
    expect(todayOut.exitCode, todayOut.stderr).toBe(0);
    const todayMap = parseTagJson<Record<string, string>>(todayOut.fileText ?? '', 'BATCH');
    assertObjectCells(obj, nodeWeb[obj]!, todayMap);
    if (GENERATE_CORE_PLAN) {
      const coreOut = outs[idx++]!;
      expect(coreOut.exitCode, coreOut.stderr).toBe(0);
      const coreMap = parseTagJson<Record<string, string>>(coreOut.fileText ?? '', 'BATCH');
      collectPlanCells(planCells, obj, nodeWeb[obj]!, todayMap, coreMap);
    }
  }

  for (const target of stdioTargets) {
    const todayMap: Record<string, string> = {};
    for (const op of OPS_LIST) {
      todayMap[op] = parseOpLine(outs[idx++]?.fileText ?? '', `${op} ${target}`);
    }
    assertObjectCells(`${target} (SDK)`, nodeStdio[target]!, todayMap);
    if (GENERATE_CORE_PLAN) {
      const coreMap: Record<string, string> = {};
      for (const op of OPS_LIST) {
        coreMap[op] = parseOpLine(outs[idx++]?.fileText ?? '', `${op} ${target}`);
      }
      collectPlanCells(planCells, `${target} (SDK)`, nodeStdio[target]!, todayMap, coreMap);
    }
  }

  if (GENERATE_CORE_PLAN) {
    const plan = buildCorePlanFile({
      generatedAtHead: gitHeadSha(),
      host: 'no-coi-sdk',
      command: SDK_CORE_PLAN_COMMAND,
      excludedEntries: SDK_EXCLUDED_CORE_OBJECTS,
      cells: planCells,
    });
    writeFileSync(join(here, 'stream-object-core-plan.json'), `${JSON.stringify(plan, null, 2)}\n`);
  }
});

test('No-COI SDK: no-coi-child-process (child.stdin) × 26 ops (Node | today)', async ({ page }) => {
  test.setTimeout(180_000);
  if (GENERATE_CORE_PLAN) return;
  const nodePromise = nodeBatchOps('child.stdin');
  const [todayOut] = await runInSdk(
    page,
    { 'ops.cjs': OPS_TEXT },
    [{ line: 'node ops.cjs batch child.stdin --out=today.txt', readFile: 'today.txt' }],
    true,
  );
  expect(todayOut?.exitCode, todayOut?.stderr).toBe(0);
  const todayMap = parseTagJson<Record<string, string>>(todayOut!.fileText ?? '', 'BATCH');
  assertObjectCells('child.stdin (no-coi-child-process)', await nodePromise, todayMap);
});
