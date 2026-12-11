/**
 * Browser / in-process stream-object inventory & 3-column operation table (PR-1 of the browser
 * `node:stream` core cut; precedes PR-2..PR-8 wiring):
 *
 * 1. Classification of every object that is a stream in live Node v24.16.0 (superset of
 *    `packages/isolate-host/tests/fixtures/stream-core/stream-objects.cjs`) plus browser/host
 *    runtime objects (`http`, `https`, `net`, upgrade sockets, `child_process`, `worker_threads`,
 *    `fs.FileHandle`, `stream/web`): `core | ceiling | absent | other <Class>`.
 * 2. For every `other` object × all 26 operations of `stream-object-ops.cjs`, three columns run
 *    against live Node v24.16.0 in the same test run:
 *      - `node`:  live Node v24.16.0
 *      - `today`: rifty's in-process runtime with its hand-written `@riftydev/io` stream core
 *      - `core`:  Node v24.16.0's generated stream core (`createNodeStreamCore`) over rifty's
 *                 objects as they are on `main` today
 *    Every `other` object and every FORBIDDEN (`hang`, `false success`) or `LOST` cell carries a
 *    declared owner (planned PR or backlog item).
 *
 * Pin regeneration (never hand-edited):
 *   UPDATE_PINS=1 pnpm exec vitest run --project integration tests/integration/browser-stream-objects.test.ts
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type ForbiddenKind,
  type OpCellPin,
  forbidden,
  outcome,
  summarizeObject,
} from './browser-stream-objects/analysis.ts';
import recordedClasses from './browser-stream-objects/inproc-objects.json' with { type: 'json' };
import recordedOps from './browser-stream-objects/inproc-ops.json' with { type: 'json' };

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '../..');
const FIXTURES = join(here, 'browser-stream-objects');
const ISOLATE_FIXTURES = join(repo, 'packages/isolate-host/tests/fixtures/stream-core');
const RUNNER_SRC = join(FIXTURES, 'rifty-runner.mts');
const CLASSIFY_TEXT = readFileSync(join(FIXTURES, 'classify.cjs'), 'utf8');
const OPS_TEXT = readFileSync(join(FIXTURES, 'ops.cjs'), 'utf8');
const UPDATE_PINS = process.env.UPDATE_PINS === '1';

let bundledRunnerDir: string | undefined;
let bundledRunnerPath: string | undefined;

function getBundledRunner(): string {
  if (bundledRunnerPath !== undefined) return bundledRunnerPath;
  bundledRunnerDir = mkdtempSync(join(tmpdir(), 'bso-runner-'));
  bundledRunnerPath = join(bundledRunnerDir, 'rifty-runner.mjs');
  esbuild.buildSync({
    entryPoints: [RUNNER_SRC],
    outfile: bundledRunnerPath,
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node24',
    external: ['@exodus/bytes/*', 'esbuild', 'isolated-vm', 'ws', 'undici'],
  });
  return bundledRunnerPath;
}

/**
 * Every `other` object on the in-process host, mapped from its classification entries to its op
 * table key and owning PR / backlog item.
 */
const INPROC_OTHERS: Readonly<
  Record<string, { readonly entries: readonly string[]; readonly owner: string }>
> = {
  'process.stdout': {
    entries: ['process stdout'],
    owner: 'PR-6 (8c-b stream-members / runtime-js/process-stdio-writable-end-surface)',
  },
  'process.stderr': {
    entries: ['process stderr'],
    owner: 'PR-6 (8c-b stream-members / runtime-js/process-stdio-writable-end-surface)',
  },
  'process.stdin': {
    entries: ['process stdin', 'readline.createInterface({ input }).input'],
    owner: 'PR-6 (8c-b stream-members / runtime-js/process-stdio-writable-end-surface)',
  },
  'crypto.Hash': {
    entries: ['crypto Hash', "crypto.createHash('sha256')"],
    owner: 'runtime-js/crypto-hash-not-transform',
  },
  'crypto.Hmac': {
    entries: ['crypto Hmac', "crypto.createHmac('sha256', 'k')"],
    owner: 'runtime-js/crypto-hash-not-transform',
  },
  'fs.ReadStream': {
    entries: ['fs ReadStream', 'fs FileReadStream', 'fs.createReadStream()'],
    owner: 'PR-7 (9r fs-read-stream-node-source)',
  },
  'fs.WriteStream': {
    entries: ['fs WriteStream', 'fs FileWriteStream', 'fs.createWriteStream()'],
    owner: 'PR-7 (9w fs-write-stream-node-source)',
  },
  'http.ServerResponse': {
    entries: ['http ServerResponse', 'http.createServer() res'],
    owner: 'PR-2 (http/socket shapes / net/http-objects-stream-lifecycle)',
  },
  'http.ClientRequest': {
    entries: ['http.request(…)', 'https.request(…)'],
    owner: 'PR-2 (http/socket shapes / net/http-objects-stream-lifecycle)',
  },
  'req.socket': {
    entries: ['http.createServer() req.socket'],
    owner: 'PR-2 (http/socket shapes / net/http-objects-stream-lifecycle)',
  },
  'clientRes.socket': {
    entries: ['http.request() req.socket', 'http.request() res.socket'],
    owner: 'PR-2 (http/socket shapes / net/http-objects-stream-lifecycle)',
  },
  WebSocketUpgradeSocket: {
    entries: ['http upgrade server socket'],
    owner: 'PR-2 (http/socket shapes / net/http-objects-stream-lifecycle)',
  },
  WebSocketClientSocket: {
    entries: ['http upgrade client socket'],
    owner: 'PR-2 (http/socket shapes / net/http-objects-stream-lifecycle)',
  },
  'net.Server socket': {
    entries: ['net.createServer() socket'],
    owner: 'PR-2 (http/socket shapes / net/net-socket-not-a-duplex)',
  },
  'net.Socket': {
    entries: ['net Socket', 'new net.Socket()'],
    owner: 'PR-2 (http/socket shapes / net/net-socket-not-a-duplex)',
  },
  'stream/web.ReadableStream': {
    entries: ['stream/web ReadableStream'],
    owner: 'runtime-js/stream-web-streams-in-finished-pipeline',
  },
  'stream/web.WritableStream': {
    entries: ['stream/web WritableStream'],
    owner: 'runtime-js/stream-web-streams-in-finished-pipeline',
  },
  'stream/web.TransformStream': {
    entries: ['stream/web TransformStream'],
    owner: 'runtime-js/stream-web-streams-in-finished-pipeline',
  },
};

/**
 * Entries classified as `other` that are not direct top-level factories in `ops.cjs` (documented
 * explicitly rather than silently omitted).
 */
const EXTRA_OTHER_ENTRIES: Readonly<Record<string, string>> = {
  "child_process.spawn('node', …) child process.stdin":
    'PR-2 / runtime-js/same-realm-child-process-object-shape (SameRealmStdinPipe bare EventEmitter)',
};

function runInNode(
  scriptText: string,
  args: readonly string[],
  outFileName?: string,
): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'bso-node-'));
  writeFileSync(join(dir, 'main.cjs'), scriptText);
  const fullArgs = outFileName ? [...args, `--out=${outFileName}`] : [...args];
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['main.cjs', ...fullArgs], {
      cwd: dir,
      env: { PATH: process.env.PATH ?? '/usr/bin:/bin' },
      stdio: 'pipe',
    });
    let out = '';
    child.stdout.on('data', (d) => {
      out += d;
    });
    child.stderr.resume();
    child.stdin.end();
    const killTimer = setTimeout(() => {
      child.kill('SIGKILL');
    }, 15_000);
    child.on('close', () => {
      clearTimeout(killTimer);
      if (outFileName) {
        try {
          out = readFileSync(join(dir, outFileName), 'utf8');
        } catch {}
      }
      rmSync(dir, { recursive: true, force: true });
      resolve(out);
    });
  });
}

function runInRifty(
  mode: 'today' | 'core',
  scriptText: string,
  args: readonly string[],
  outFileName?: string,
): Promise<{ stdout: string; stderr: string; exitCode: number | null }> {
  const dir = mkdtempSync(join(tmpdir(), `bso-rifty-${mode}-`));
  const specPath = join(dir, 'spec.json');
  const outHostPath = outFileName ? join(dir, outFileName) : undefined;
  const outVfsPath = outFileName ? `/workspace/${outFileName}` : undefined;
  const fullArgs = outFileName ? [...args, `--out=${outFileName}`] : [...args];
  writeFileSync(
    specPath,
    JSON.stringify({
      mode,
      files: { '/workspace/main.cjs': Buffer.from(scriptText).toString('base64') },
      entry: '/workspace/main.cjs',
      cwd: '/workspace',
      args: fullArgs,
      ...(outVfsPath && outHostPath ? { outVfsPath, outHostPath } : {}),
    }),
  );
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [getBundledRunner(), specPath], {
      cwd: dir,
      env: { PATH: process.env.PATH ?? '/usr/bin:/bin' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => {
      stdout += d;
    });
    child.stderr.on('data', (d) => {
      stderr += d;
    });
    const killTimer = setTimeout(() => {
      child.kill('SIGKILL');
    }, 15_000);
    child.on('close', (exitCode) => {
      clearTimeout(killTimer);
      if (outHostPath) {
        try {
          stdout = readFileSync(outHostPath, 'utf8');
        } catch {}
      }
      rmSync(dir, { recursive: true, force: true });
      resolve({ stdout, stderr, exitCode });
    });
  });
}

function parseOpLine(stdout: string, cell: string): string {
  const prefix = `@@${cell} => `;
  const matches = stdout
    .split(/\r?\n/)
    .filter((l) => l.startsWith(prefix))
    .map((l) => l.slice(prefix.length));
  return matches.length > 0 ? matches.join(' ; ') : 'no line';
}

function parseTagJson<T>(stdout: string, tag: string): T {
  const prefix = `@@${tag} `;
  const line = stdout.split(/\r?\n/).find((l) => l.startsWith(prefix));
  if (line === undefined) {
    throw new Error(`missing ${prefix} line in output:\n${stdout.slice(0, 500)}`);
  }
  return JSON.parse(line.slice(prefix.length)) as T;
}

describe('browser/in-process stream-object inventory & 3-column operation matrix', () => {
  afterAll(() => {
    if (bundledRunnerDir !== undefined) rmSync(bundledRunnerDir, { recursive: true, force: true });
  });
  const [ops, objectNames] = JSON.parse(
    spawnSync(process.execPath, [join(FIXTURES, 'ops.cjs'), 'list'], {
      encoding: 'utf8',
    }).stdout,
  ) as [string[], string[]];

  it('uses the exact 26 operations of isolate-host stream-object-ops.cjs', () => {
    const dir = mkdtempSync(join(tmpdir(), 'bso-iso-ops-'));
    const [isoOps] = JSON.parse(
      spawnSync(process.execPath, [join(ISOLATE_FIXTURES, 'stream-object-ops.cjs'), 'list'], {
        cwd: dir,
        encoding: 'utf8',
      }).stdout,
    ) as [string[], string[]];
    rmSync(dir, { recursive: true, force: true });
    expect(ops).toEqual(isoOps);
    expect(ops).toHaveLength(26);
  });

  it(
    'classifies every live-Node stream entry plus browser/runtime objects (in-process)',
    {
      timeout: 60_000,
    },
    async () => {
      const isoEntries = (
        await runInNode(readFileSync(join(ISOLATE_FIXTURES, 'stream-objects.cjs'), 'utf8'), [
          'list',
        ])
      )
        .trim()
        .split('\n');
      const entries = parseTagJson<string[]>(await runInNode(CLASSIFY_TEXT, ['list']), 'LIST');
      for (const e of isoEntries) expect(entries).toContain(e);

      const r = await runInRifty('today', CLASSIFY_TEXT, ['classify', ...entries]);
      expect(r.exitCode, r.stderr).toBe(0);
      const meta = parseTagJson<{ legacyStreamChain: boolean }>(r.stdout, 'META');
      expect(meta.legacyStreamChain).toBe(false);
      const classified = parseTagJson<Record<string, string>>(r.stdout, 'CLASSIFY');

      const sorted = Object.fromEntries(
        Object.entries(classified).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
      );
      if (UPDATE_PINS) {
        writeFileSync(
          join(FIXTURES, 'inproc-objects.json'),
          `${JSON.stringify(sorted, null, 2)}\n`,
        );
      } else {
        expect(sorted).toEqual(recordedClasses);
      }

      const others = Object.keys(sorted).filter((k) => sorted[k]?.startsWith('other '));
      const ownedOthers = [
        ...Object.values(INPROC_OTHERS).flatMap((o) => o.entries),
        ...Object.keys(EXTRA_OTHER_ENTRIES),
      ].sort();
      expect(others.sort()).toEqual(ownedOthers);
      expect([...objectNames].sort()).toEqual(Object.keys(INPROC_OTHERS).sort());
    },
  );

  describe('26 operations × 18 other objects across Node | rifty today | Node core (8a) over today', () => {
    const observed = new Map<string, { node: string; today: string; core: string }>();

    beforeAll(async () => {
      const cells = objectNames.flatMap((name) => ops.map((op) => [op, name] as const));
      const nodeMap = new Map<string, string>();
      const todayMap = new Map<string, string>();
      const coreMap = new Map<string, string>();
      type Job = readonly [op: string, name: string, side: 'node' | 'today' | 'core'];
      const queue: Job[] = cells.flatMap(([op, name]) => [
        [op, name, 'node'] as const,
        [op, name, 'today'] as const,
        [op, name, 'core'] as const,
      ]);
      // Cap total concurrent child processes (not cells × 3): on a 4-core CI runner, spawning
      // many processes at once starves sibling Vitest workers past their 5 s timeouts
      // (compare `stream-lifecycle.test.ts:154` and `node-streams-differential.test.ts:672`).
      const concurrency = availableParallelism() >= 16 ? 12 : 2;
      const worker = async (): Promise<void> => {
        for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
          const [op, name, side] = next;
          const cell = `${op} ${name}`;
          if (side === 'node') {
            nodeMap.set(
              cell,
              parseOpLine(await runInNode(OPS_TEXT, [op, name], 'op-result.txt'), cell),
            );
          } else {
            const res = await runInRifty(side, OPS_TEXT, [op, name], 'op-result.txt');
            const line = `${parseOpLine(res.stdout, cell)}${res.exitCode === 0 ? '' : ` exit ${res.exitCode}`}`;
            (side === 'today' ? todayMap : coreMap).set(cell, line);
          }
        }
      };
      await Promise.all(Array.from({ length: concurrency }, worker));
      for (const [op, name] of cells) {
        const cell = `${op} ${name}`;
        observed.set(cell, {
          node: nodeMap.get(cell) ?? 'no line',
          today: todayMap.get(cell) ?? 'no line',
          core: coreMap.get(cell) ?? 'no line',
        });
      }

      if (UPDATE_PINS) {
        const out: Record<string, OpCellPin> = {};
        for (const name of objectNames) {
          const owner = INPROC_OTHERS[name]?.owner ?? 'UNOWNED';
          for (const op of ops) {
            const cell = `${op} ${name}`;
            const row = observed.get(cell);
            if (!row) continue;
            const tf: ForbiddenKind | undefined = forbidden(row.node, row.today);
            const cf: ForbiddenKind | undefined = forbidden(row.node, row.core);
            const isLost =
              outcome(row.today) === outcome(row.node) && outcome(row.core) !== outcome(row.node);
            out[cell] = {
              node: row.node,
              today: row.today,
              core: row.core,
              owner,
              ...(tf !== undefined ? { todayForbidden: tf } : {}),
              ...(cf !== undefined ? { coreForbidden: cf } : {}),
              ...(isLost ? { lost: true } : {}),
            };
          }
        }
        writeFileSync(join(FIXTURES, 'inproc-ops.json'), `${JSON.stringify(out, null, 2)}\n`);
      }
    }, 420_000);

    const pins = recordedOps as Readonly<Record<string, OpCellPin>>;

    for (const name of objectNames) {
      it(`${name}: all 26 cells match pins and carry owners`, () => {
        const rows = ops.map((op) => {
          const cell = `${op} ${name}`;
          const obs = observed.get(cell);
          expect(obs, `missing observation for ${cell}`).toBeDefined();
          const row = obs as { node: string; today: string; core: string };
          expect(row.node, `${cell} node`).not.toBe('no line');
          expect(row.today, `${cell} today`).not.toBe('no line');
          expect(row.core, `${cell} core`).not.toBe('no line');
          return { cell, obs: row };
        });
        if (UPDATE_PINS) {
          const summary = summarizeObject(rows.map((r) => r.obs));
          expect(summary.total).toBe(26);
          return;
        }
        const diffs: Record<string, unknown> = {};
        for (const { cell, obs } of rows) {
          const pin = pins[cell];
          if (pin === undefined) {
            diffs[cell] = { missingPin: true, obs };
            continue;
          }
          const tf = forbidden(obs.node, obs.today);
          const cf = forbidden(obs.node, obs.core);
          const isLost =
            outcome(obs.today) === outcome(obs.node) && outcome(obs.core) !== outcome(obs.node);
          const actual: OpCellPin = {
            node: obs.node,
            today: obs.today,
            core: obs.core,
            owner: pin.owner,
            ...(tf !== undefined ? { todayForbidden: tf } : {}),
            ...(cf !== undefined ? { coreForbidden: cf } : {}),
            ...(isLost ? { lost: true } : {}),
          };
          if (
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
      });
    }
  });
});
