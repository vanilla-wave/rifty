/**
 * COI Workbench stream-object inventory & 2-column blocking host-specific operation tables (PR-1
 * of the browser `node:stream` core cut):
 *
 * 1. Classification of all live-Node stream entries + browser/runtime objects + Workbench's
 *    file-backed `process.stdout` (`process-file-stdout.ts`).
 * 2. Blocking CI gate asserts two columns (`live Node v24.16.0` | `Workbench today`) for
 *    Workbench's host-specific objects:
 *      - Chromium native `stream/web.{ReadableStream,WritableStream,TransformStream,CompressionStream,DecompressionStream}`
 *      - Workbench file-backed `process.stdout` (`node … > out`, `process-file-stdout.ts`)
 *      - Workbench kernel `worker-stdin-writer` (`child_process.spawn('node', …).stdin`)
 *    Other `core` instances have no rows here, owner `runtime-js/stream-core-node-sources`.
 * 3. On-demand 3rd-column planning table (`Node core 8a over Workbench today`) is NOT asserted in
 *    CI and excludes `core`-class objects (`process.stdout (file)` and `child.stdin`, which switch
 *    onto Node's `Writable` during wiring, by the same rule as `IncomingMessage`/`zlib.Gzip`):
 *      GENERATE_CORE_PLAN=1 RIFTY_PLAYGROUND_PORT=5741 pnpm exec playwright test --config playwright.browser-unit.config.ts tests/browser-unit/stream-objects.spec.ts
 *
 * COI Wasm ceiling (`docs/backlog/kernel/coi-page-wasm-out-of-memory-after-many-children.md`):
 * each test group opens a fresh page and stays well under 30 spawns per page.
 *
 * Pin regeneration (never hand-edited):
 *   UPDATE_PINS=1 RIFTY_PLAYGROUND_PORT=5741 pnpm exec playwright test --config playwright.browser-unit.config.ts tests/browser-unit/stream-objects.spec.ts
 */
import { execFile, execFileSync, spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type Page, expect, test } from '@playwright/test';
import {
  type CorePlanCell,
  type OpCellPin,
  buildCorePlanFile,
  forbidden,
  mergeMonotonicPins,
  outcome,
} from '../integration/browser-stream-objects/analysis.ts';
import {
  bootOwner,
  closeOwner,
  execLine,
  gotoHarness,
  readOwnerFile,
  sealedWorkbenchFixtureUrl,
} from './fixtures.ts';
import recordedOps from './stream-object-ops.json' with { type: 'json' };
import recordedClasses from './stream-objects.json' with { type: 'json' };

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '../..');
const SHARED = join(here, '../integration/browser-stream-objects');
const CLASSIFY_TEXT = readFileSync(join(SHARED, 'classify.cjs'), 'utf8');
const OPS_TEXT = readFileSync(join(SHARED, 'ops.cjs'), 'utf8');
const UPDATE_PINS = process.env.UPDATE_PINS === '1';
const GENERATE_CORE_PLAN = process.env.GENERATE_CORE_PLAN === '1';

const WB_CORE_PLAN_COMMAND =
  'GENERATE_CORE_PLAN=1 pnpm exec playwright test --config playwright.browser-unit.config.ts tests/browser-unit/stream-objects.spec.ts';

const WB_EXCLUDED_CORE_OBJECTS = [
  'process.stdout (file) (`process-file-stdout.ts` — classified `core`, `new Writable`)',
  'child.stdin (worker-stdin-writer) (`worker-stdin-writer.ts` — classified `core`, `new Writable`)',
  'http.IncomingMessage / IncomingMessageFromFetch / zlib.Gzip (classified `core`)',
] as const;

const FILE_STDOUT_CLASSIFY = `
const fs = require('node:fs');
const s = require('node:stream');
const v = process.stdout;
const isCore = typeof v === 'object' && v !== null && (v instanceof s || v instanceof s.Readable || v instanceof s.Writable);
fs.writeFileSync('file-stdout-class.txt', isCore ? 'core' : 'other ' + (v?.constructor?.name ?? typeof v));
`;

const WORKBENCH_OP_OWNERS: Readonly<Record<string, string>> = {
  'stream/web.ReadableStream': 'runtime-js/stream-web-streams-in-finished-pipeline',
  'stream/web.WritableStream': 'runtime-js/stream-web-streams-in-finished-pipeline',
  'stream/web.TransformStream': 'runtime-js/stream-web-streams-in-finished-pipeline',
  'stream/web.CompressionStream': 'runtime-js/stream-web-streams-in-finished-pipeline',
  'stream/web.DecompressionStream': 'runtime-js/stream-web-streams-in-finished-pipeline',
  'process.stdout (file)': 'PR-6 (8c-b / process-file-stdout.ts on Node Writable)',
  'child.stdin (worker-stdin-writer)':
    'PR-6 (8c-b / kernel worker-stdin-writer.ts on Node Writable)',
};

/**
 * Every `other`-classified entry in `stream-objects.json` is either measured directly in this
 * Workbench spec (`stream/web.*`) or uses the exact same JS factory already measured across all 26
 * operations in `tests/integration/browser-stream-objects.test.ts` (asserted in the classify test
 * so no Workbench `other` object can slip through undocumented).
 */
const WORKBENCH_OTHER_COVERAGE: Readonly<Record<string, string>> = {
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
  'process stdout': 'shared factory `makeStdioWriter` — measured in-process (`process.stdout`)',
  'process stderr': 'shared factory `makeStdioWriter` — measured in-process (`process.stderr`)',
  'process stdin': 'shared factory `NodeStdinEmitter` — measured in-process (`process.stdin`)',
  'readline.createInterface({ input }).input':
    'shared factory `NodeStdinEmitter` — measured in-process (`process.stdin`)',
  "child_process.spawn('node', …) child process.stdin":
    'Worker route `NodeStdinEmitter` — same factory as `process.stdin` (measured in-process)',
  "child_process.spawn('node', …) child process.stdout":
    'Worker route `makeStdioWriter` — same factory as `process.stdout` (measured in-process)',
  "child_process.spawn('node', …) child process.stderr":
    'Worker route `makeStdioWriter` — same factory as `process.stderr` (measured in-process)',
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
  const dir = mkdtempSync(join(tmpdir(), 'wb-bso-list-'));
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
  const dir = mkdtempSync(join(tmpdir(), 'wb-bso-node-batch-'));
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

const quote = (value: string): string => `'${value.replaceAll("'", "'\\''")}'`;

function nodeFileStdoutOp(op: string): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'wb-bso-node-fso-'));
  writeFileSync(join(dir, 'ops.cjs'), OPS_TEXT);
  return new Promise((resolve) => {
    execFile(
      'sh',
      [
        '-c',
        `${quote(process.execPath)} ops.cjs ${quote(op)} process.stdout --out=res.txt > out.txt`,
      ],
      { cwd: dir, timeout: 15_000 },
      () => {
        let out = 'no line';
        try {
          out = parseOpLine(readFileSync(join(dir, 'res.txt'), 'utf8'), `${op} process.stdout`);
        } catch {}
        rmSync(dir, { recursive: true, force: true });
        resolve(out);
      },
    );
  });
}

async function nodeFileStdoutAll(): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const queue = [...OPS_LIST];
  const worker = async (): Promise<void> => {
    for (let op = queue.shift(); op !== undefined; op = queue.shift()) {
      out[op] = await nodeFileStdoutOp(op);
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
  return out;
}

async function bootWithFiles(
  page: Page,
  workspaceId: string,
  files: Record<string, string>,
  entryPath = '/ops.cjs',
): Promise<void> {
  await gotoHarness(page);
  await bootOwner(page, {
    workspaceId,
    persistence: 'ephemeral',
    plan: {
      kind: 'node-cli',
      id: 'scratch',
      starterId: 'stream-objects',
      templateId: 'browser-unit:stream-objects',
      files: {
        '/package.json': '{"name":"stream-objects","private":true}',
        ...files,
      },
      firstMaterialization: { kind: 'install' },
      entryPath,
    },
  });
}

async function writeGuestFile(page: Page, path: string, text: string): Promise<void> {
  await page.evaluate(
    async ({ fixtureUrl, path, text }) => {
      const fixture = await import(/* @vite-ignore */ fixtureUrl);
      await fixture.writeProjectText(path, text);
    },
    { fixtureUrl: sealedWorkbenchFixtureUrl, path, text },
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
  const owner = WORKBENCH_OP_OWNERS[label] ?? 'UNOWNED';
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

test('COI Workbench: classifies all live-Node stream entries + runtime objects + file stdout', async ({
  page,
}) => {
  test.setTimeout(180_000);
  if (GENERATE_CORE_PLAN) return;
  const entries = nodeEntries();
  await bootWithFiles(
    page,
    'bu-stream-objects-classify',
    {
      '/classify.cjs': CLASSIFY_TEXT,
      '/entries.json': JSON.stringify(entries),
      '/run-classify.cjs': `
      const fs = require('node:fs');
      const entries = JSON.parse(fs.readFileSync('entries.json', 'utf8'));
      process.argv = [process.argv[0], 'classify.cjs', 'classify', ...entries];
      require('./classify.cjs');
    `,
      '/file-stdout-classify.cjs': FILE_STDOUT_CLASSIFY,
    },
    '/run-classify.cjs',
  );
  try {
    const r = await execLine(page, 'node run-classify.cjs');
    expect(r.exit, r.out).toBe(0);
    const meta = parseTagJson<{ legacyStreamChain: boolean }>(r.out, 'META');
    expect(meta.legacyStreamChain).toBe(false);
    const classified = parseTagJson<Record<string, string>>(r.out, 'CLASSIFY');

    const rFile = await execLine(page, 'node file-stdout-classify.cjs > out.txt');
    expect(rFile.exit, rFile.out).toBe(0);
    const fileClass = await readOwnerFile(page, '/scratch/file-stdout-class.txt');
    expect(fileClass.ok, fileClass.error).toBe(true);
    classified['process.stdout (file)'] = fileClass.text.trim();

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
    expect(others).toEqual(Object.keys(WORKBENCH_OTHER_COVERAGE).sort());
  } finally {
    await closeOwner(page);
  }
});

test('COI Workbench: Chromium WHATWG web streams × 26 ops (Node | today)', async ({ page }) => {
  test.setTimeout(180_000);
  const webObjects = [
    'stream/web.ReadableStream',
    'stream/web.WritableStream',
    'stream/web.TransformStream',
    'stream/web.CompressionStream',
    'stream/web.DecompressionStream',
  ] as const;
  const nodePromise = Promise.all(webObjects.map(async (o) => [o, await nodeBatchOps(o)] as const));

  await bootWithFiles(page, 'bu-stream-objects-web', {
    '/ops.cjs': OPS_TEXT,
  });
  if (GENERATE_CORE_PLAN) {
    const { buildGuestCoreBundle } = await import(
      '../integration/browser-stream-objects/guest-core-bundle.ts'
    );
    await writeGuestFile(page, '/scratch/guest-node-core.cjs', buildGuestCoreBundle());
  }
  const todayMaps: Record<string, Record<string, string>> = {};
  const coreMaps: Record<string, Record<string, string>> = {};
  try {
    for (const obj of webObjects) {
      const rToday = await execLine(page, `node ops.cjs batch ${obj} --out=today.txt`);
      expect(rToday.exit, rToday.out).toBe(0);
      const todayFile = await readOwnerFile(page, '/scratch/today.txt');
      expect(todayFile.ok, todayFile.error).toBe(true);
      todayMaps[obj] = parseTagJson<Record<string, string>>(todayFile.text, 'BATCH');

      if (GENERATE_CORE_PLAN) {
        const rCore = await execLine(
          page,
          `node ops.cjs batch ${obj} --core=./guest-node-core.cjs --out=core.txt`,
        );
        expect(rCore.exit, rCore.out).toBe(0);
        const coreFile = await readOwnerFile(page, '/scratch/core.txt');
        expect(coreFile.ok, coreFile.error).toBe(true);
        coreMaps[obj] = parseTagJson<Record<string, string>>(coreFile.text, 'BATCH');
      }
    }
  } finally {
    await closeOwner(page);
  }
  const nodeResults = Object.fromEntries(await nodePromise);
  const planCells: Record<string, CorePlanCell> = {};
  for (const obj of webObjects) {
    assertObjectCells(obj, nodeResults[obj]!, todayMaps[obj]!);
    if (GENERATE_CORE_PLAN) {
      const owner = WORKBENCH_OP_OWNERS[obj] ?? 'UNOWNED';
      for (const op of OPS_LIST) {
        const cell = `${op} ${obj}`;
        const n = nodeResults[obj]![op] ?? 'no line';
        const t = todayMaps[obj]![op] ?? 'no line';
        const c = coreMaps[obj]![op] ?? 'no line';
        const tf = forbidden(n, t);
        const cf = forbidden(n, c);
        const nOut = outcome(n);
        const tOut = outcome(t);
        const cOut = outcome(c);
        planCells[cell] = {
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
  }
  if (GENERATE_CORE_PLAN) {
    const plan = buildCorePlanFile({
      generatedAtHead: gitHeadSha(),
      host: 'coi-workbench',
      command: WB_CORE_PLAN_COMMAND,
      excludedEntries: WB_EXCLUDED_CORE_OBJECTS,
      cells: planCells,
    });
    writeFileSync(join(here, 'stream-object-core-plan.json'), `${JSON.stringify(plan, null, 2)}\n`);
  }
});

test('COI Workbench: file-backed process.stdout × 26 ops (Node | today)', async ({ page }) => {
  test.setTimeout(180_000);
  if (GENERATE_CORE_PLAN) return;
  const nodePromise = nodeFileStdoutAll();
  const todayMap: Record<string, string> = {};

  await bootWithFiles(page, 'bu-stream-objects-fso-today', {
    '/ops.cjs': OPS_TEXT,
  });
  try {
    for (const op of OPS_LIST) {
      const r = await execLine(page, `node ops.cjs ${op} process.stdout --out=res.txt > out.txt`);
      expect(r.exit, `${op} today: ${r.out}`).toBe(0);
      const f = await readOwnerFile(page, '/scratch/res.txt');
      expect(f.ok, `${op} today: ${f.error}`).toBe(true);
      todayMap[op] = parseOpLine(f.text, `${op} process.stdout`);
    }
  } finally {
    await closeOwner(page);
  }

  assertObjectCells('process.stdout (file)', await nodePromise, todayMap);
});

test('COI Workbench: worker-stdin-writer (child.stdin) × 26 ops (Node | today)', async ({
  page,
}) => {
  test.setTimeout(180_000);
  if (GENERATE_CORE_PLAN) return;
  const nodePromise = nodeBatchOps('child.stdin');
  let todayMap: Record<string, string> = {};

  await bootWithFiles(page, 'bu-stream-objects-cstdin-today', {
    '/ops.cjs': OPS_TEXT,
  });
  try {
    const r = await execLine(page, 'node ops.cjs batch child.stdin --out=today.txt');
    expect(r.exit, r.out).toBe(0);
    const f = await readOwnerFile(page, '/scratch/today.txt');
    expect(f.ok, f.error).toBe(true);
    todayMap = parseTagJson<Record<string, string>>(f.text, 'BATCH');
  } finally {
    await closeOwner(page);
  }

  assertObjectCells('child.stdin (worker-stdin-writer)', await nodePromise, todayMap);
});
