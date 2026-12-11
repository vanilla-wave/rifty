/**
 * COI Workbench stream-object inventory & host-specific 3-column operation tables (PR-1 of the
 * browser `node:stream` core cut):
 *
 * 1. Classification of all live-Node stream entries + browser/runtime objects + Workbench's
 *    file-backed `process.stdout` (`process-file-stdout.ts`).
 * 2. 3-column (`live Node` | `Workbench today` | `Node core 8a over Workbench today` loaded via
 *    the test-only `guest-core-bundle.ts` with 0 product code) for Workbench's host-specific
 *    objects:
 *      - Chromium native `stream/web.{ReadableStream,WritableStream,TransformStream}` (which lack
 *        Node's `Symbol.for('nodejs.webstream.*')` internal slots!)
 *      - Workbench file-backed `process.stdout` (`node … > out`, `process-file-stdout.ts`)
 *      - Workbench kernel `worker-stdin-writer` (`child_process.spawn('node', …).stdin`)
 *
 * COI Wasm ceiling (`docs/backlog/kernel/coi-page-wasm-out-of-memory-after-many-children.md`):
 * each test group opens a fresh page and stays well under 30 spawns per page.
 *
 * Pin regeneration:
 *   UPDATE_PINS=1 RIFTY_PLAYGROUND_PORT=5741 npx playwright test --config playwright.browser-unit.config.ts tests/browser-unit/stream-objects.spec.ts
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type Page, expect, test } from '@playwright/test';
import {
  type OpCellPin,
  forbidden,
  outcome,
} from '../integration/browser-stream-objects/analysis.ts';
import { buildGuestCoreBundle } from '../integration/browser-stream-objects/guest-core-bundle.ts';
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
const SHARED = join(here, '../integration/browser-stream-objects');
const CLASSIFY_TEXT = readFileSync(join(SHARED, 'classify.cjs'), 'utf8');
const OPS_TEXT = readFileSync(join(SHARED, 'ops.cjs'), 'utf8');
const UPDATE_PINS = process.env.UPDATE_PINS === '1';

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
  'process.stdout (file)': 'PR-6 (8c-b / process-file-stdout.ts on Node Writable)',
  'child.stdin (worker-stdin-writer)':
    'PR-6 (8c-b / kernel worker-stdin-writer.ts on Node Writable)',
};

const [OPS_LIST] = JSON.parse(
  spawnSync(process.execPath, [join(SHARED, 'ops.cjs'), 'list'], { encoding: 'utf8' }).stdout,
) as [string[], string[]];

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

function nodeBatchOps(name: string): Record<string, string> {
  const dir = mkdtempSync(join(tmpdir(), 'wb-bso-node-batch-'));
  writeFileSync(join(dir, 'ops.cjs'), OPS_TEXT);
  try {
    const r = spawnSync(process.execPath, ['ops.cjs', 'batch', name, '--out=batch.txt'], {
      cwd: dir,
      encoding: 'utf8',
      timeout: 60_000,
    });
    const out = readFileSync(join(dir, 'batch.txt'), 'utf8');
    if (r.status !== 0 && !out.includes('@@BATCH ')) {
      throw new Error(`node batch ${name} failed: ${r.stderr}`);
    }
    return parseTagJson<Record<string, string>>(out, 'BATCH');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const quote = (value: string): string => `'${value.replaceAll("'", "'\\''")}'`;

function nodeFileStdoutOp(op: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'wb-bso-node-fso-'));
  writeFileSync(join(dir, 'ops.cjs'), OPS_TEXT);
  try {
    execFileSync(
      'sh',
      [
        '-c',
        `${quote(process.execPath)} ops.cjs ${quote(op)} process.stdout --out=res.txt > out.txt`,
      ],
      { cwd: dir, timeout: 15_000 },
    );
    return parseOpLine(readFileSync(join(dir, 'res.txt'), 'utf8'), `${op} process.stdout`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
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
  const merged = { ...existing, ...updates };
  const sorted = Object.fromEntries(
    Object.entries(merged).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );
  writeFileSync(filePath, `${JSON.stringify(sorted, null, 2)}\n`);
}

function assertObjectCells(
  label: string,
  nodeMap: Record<string, string>,
  todayMap: Record<string, string>,
  coreMap: Record<string, string>,
): void {
  const owner = WORKBENCH_OP_OWNERS[label] ?? 'UNOWNED';
  const built: Record<string, OpCellPin> = {};
  for (const op of OPS_LIST) {
    const cell = `${op} ${label}`;
    const n = nodeMap[op] ?? 'no line';
    const t = todayMap[op] ?? 'no line';
    const c = coreMap[op] ?? 'no line';
    expect(n, `${cell} node`).not.toBe('no line');
    expect(t, `${cell} today`).not.toBe('no line');
    expect(c, `${cell} core`).not.toBe('no line');
    const tf = forbidden(n, t);
    const cf = forbidden(n, c);
    const isLost = outcome(t) === outcome(n) && outcome(c) !== outcome(n);
    built[cell] = {
      node: n,
      today: t,
      core: c,
      owner,
      ...(tf !== undefined ? { todayForbidden: tf } : {}),
      ...(cf !== undefined ? { coreForbidden: cf } : {}),
      ...(isLost ? { lost: true } : {}),
    };
  }
  if (UPDATE_PINS) {
    mergePinFile(join(here, 'stream-object-ops.json'), built);
    return;
  }
  const pins = recordedOps as Readonly<Record<string, OpCellPin>>;
  const diffs: Record<string, unknown> = {};
  for (const [cell, actual] of Object.entries(built)) {
    const pin = pins[cell];
    if (
      pin === undefined ||
      actual.node !== pin.node ||
      actual.today !== pin.today ||
      actual.core !== pin.core ||
      actual.todayForbidden !== pin.todayForbidden ||
      actual.coreForbidden !== pin.coreForbidden ||
      actual.lost !== pin.lost ||
      !pin.owner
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
  } finally {
    await closeOwner(page);
  }
});

test('COI Workbench: Chromium WHATWG web streams × 26 ops (Node | today | 8a core)', async ({
  page,
}) => {
  test.setTimeout(180_000);
  const webObjects = [
    'stream/web.ReadableStream',
    'stream/web.WritableStream',
    'stream/web.TransformStream',
  ] as const;
  const nodeResults = Object.fromEntries(webObjects.map((o) => [o, nodeBatchOps(o)]));

  await bootWithFiles(page, 'bu-stream-objects-web', {
    '/ops.cjs': OPS_TEXT,
    '/guest-node-core.cjs': buildGuestCoreBundle(),
  });
  try {
    for (const obj of webObjects) {
      const rToday = await execLine(page, `node ops.cjs batch ${obj} --out=today.txt`);
      expect(rToday.exit, rToday.out).toBe(0);
      const todayFile = await readOwnerFile(page, '/scratch/today.txt');
      expect(todayFile.ok, todayFile.error).toBe(true);
      const todayMap = parseTagJson<Record<string, string>>(todayFile.text, 'BATCH');

      const rCore = await execLine(
        page,
        `node ops.cjs batch ${obj} --core=./guest-node-core.cjs --out=core.txt`,
      );
      expect(rCore.exit, rCore.out).toBe(0);
      const coreFile = await readOwnerFile(page, '/scratch/core.txt');
      expect(coreFile.ok, coreFile.error).toBe(true);
      const coreMap = parseTagJson<Record<string, string>>(coreFile.text, 'BATCH');

      assertObjectCells(obj, nodeResults[obj]!, todayMap, coreMap);
    }
  } finally {
    await closeOwner(page);
  }
});

test.describe
  .serial('COI Workbench: file-backed process.stdout × 26 ops (Node | today | 8a core)', () => {
    const nodeMap: Record<string, string> = {};
    const todayMap: Record<string, string> = {};

    test('today (26 ops, fresh page)', async ({ page }) => {
      test.setTimeout(300_000);
      for (const op of OPS_LIST) nodeMap[op] = nodeFileStdoutOp(op);

      await bootWithFiles(page, 'bu-stream-objects-fso-today', {
        '/ops.cjs': OPS_TEXT,
      });
      try {
        for (const op of OPS_LIST) {
          const r = await execLine(
            page,
            `node ops.cjs ${op} process.stdout --out=res.txt > out.txt`,
          );
          expect(r.exit, `${op} today: ${r.out}`).toBe(0);
          const f = await readOwnerFile(page, '/scratch/res.txt');
          expect(f.ok, `${op} today: ${f.error}`).toBe(true);
          todayMap[op] = parseOpLine(f.text, `${op} process.stdout`);
        }
      } finally {
        await closeOwner(page);
      }
    });

    test('8a core (26 ops, fresh page) and assert pins', async ({ page }) => {
      test.setTimeout(300_000);
      const coreMap: Record<string, string> = {};
      await bootWithFiles(page, 'bu-stream-objects-fso-core', {
        '/ops.cjs': OPS_TEXT,
      });
      await writeGuestFile(page, '/scratch/guest-node-core.cjs', buildGuestCoreBundle());
      try {
        for (const op of OPS_LIST) {
          const r = await execLine(
            page,
            `node ops.cjs ${op} process.stdout --core=./guest-node-core.cjs --out=res.txt > out.txt`,
          );
          expect(r.exit, `${op} core: ${r.out}`).toBe(0);
          const f = await readOwnerFile(page, '/scratch/res.txt');
          expect(f.ok, `${op} core: ${f.error}`).toBe(true);
          coreMap[op] = parseOpLine(f.text, `${op} process.stdout`);
        }
      } finally {
        await closeOwner(page);
      }

      assertObjectCells('process.stdout (file)', nodeMap, todayMap, coreMap);
    });
  });

test.describe
  .serial('COI Workbench: worker-stdin-writer (child.stdin) × 26 ops (Node | today | 8a core)', () => {
    let nodeMap: Record<string, string> = {};
    let todayMap: Record<string, string> = {};

    test('today (fresh page)', async ({ page }) => {
      test.setTimeout(180_000);
      nodeMap = nodeBatchOps('child.stdin');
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
    });

    test('8a core (fresh page) and assert pins', async ({ page }) => {
      test.setTimeout(180_000);
      let coreMap: Record<string, string>;
      await bootWithFiles(page, 'bu-stream-objects-cstdin-core', {
        '/ops.cjs': OPS_TEXT,
      });
      await writeGuestFile(page, '/scratch/guest-node-core.cjs', buildGuestCoreBundle());
      try {
        const r = await execLine(
          page,
          'node ops.cjs batch child.stdin --core=./guest-node-core.cjs --out=core.txt',
        );
        expect(r.exit, r.out).toBe(0);
        const f = await readOwnerFile(page, '/scratch/core.txt');
        expect(f.ok, f.error).toBe(true);
        coreMap = parseTagJson<Record<string, string>>(f.text, 'BATCH');
      } finally {
        await closeOwner(page);
      }

      assertObjectCells('child.stdin (worker-stdin-writer)', nodeMap, todayMap, coreMap);
    });
  });
