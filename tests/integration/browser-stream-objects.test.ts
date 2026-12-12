/**
 * Browser / in-process stream-object inventory & 2-column blocking operation table (PR-1 of the
 * browser `node:stream` core cut; precedes PR-2..PR-8 wiring):
 *
 * 1. Closed-world classification of every object reachable on live Node v24.16.0 across four
 *    families: `legacyStream` (generated), `webStream` (generated, deduplicated with all paths),
 *    `streamLikeNonStream` (generated), and `handedAndExtra` (audited against
 *    `stream-member-audit.json` by a member-name walk over all visited containers +
 *    `FileHandle.prototype`).
 * 2. Blocking CI gate asserts two columns (`live Node v24.16.0` | `rifty today`) for all 23 `other`
 *    objects × all 26 operations of `stream-object-ops.cjs`. Every non-Node cell is pinned in
 *    `inproc-ops.json` with an exact declared owner (`pin.owner === expectedOwner`). `UPDATE_PINS=1`
 *    is monotonic: it may add new cells or move a pinned cell to Node's value, never rewrite a
 *    pinned non-Node cell to another non-Node value.
 *    `core` instances have no rows here, owner `runtime-js/stream-core-node-sources`.
 * 3. On-demand 3rd-column planning table (`Node core 8a over rifty today`) is NOT asserted in CI;
 *    regenerate `inproc-core-plan.json` on demand:
 *      GENERATE_CORE_PLAN=1 pnpm exec vitest run --project integration tests/integration/browser-stream-objects.test.ts
 *
 * Pin regeneration (monotonic, never hand-edited):
 *   UPDATE_PINS=1 pnpm exec vitest run --project integration tests/integration/browser-stream-objects.test.ts
 */
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { availableParallelism, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Stream } from 'node:stream';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type CorePlanCell,
  type ForbiddenKind,
  type OpCellPin,
  buildCorePlanFile,
  forbidden,
  mergeMonotonicPins,
  outcome,
  summarizeObject,
} from './browser-stream-objects/analysis.ts';
import recordedClasses from './browser-stream-objects/inproc-objects.json' with { type: 'json' };
import recordedOps from './browser-stream-objects/inproc-ops.json' with { type: 'json' };
import memberAudit from './browser-stream-objects/stream-member-audit.json' with { type: 'json' };

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '../..');
const FIXTURES = join(here, 'browser-stream-objects');
const ISOLATE_FIXTURES = join(repo, 'packages/isolate-host/tests/fixtures/stream-core');
const RUNNER_SRC = join(FIXTURES, 'rifty-runner.mts');
const CLASSIFY_TEXT = readFileSync(join(FIXTURES, 'classify.cjs'), 'utf8');
const OPS_TEXT = readFileSync(join(FIXTURES, 'ops.cjs'), 'utf8');
const UPDATE_PINS = process.env.UPDATE_PINS === '1';
const GENERATE_CORE_PLAN = process.env.GENERATE_CORE_PLAN === '1';

const requireCjs = createRequire(import.meta.url);
interface ClassifyFamilies {
  readonly legacyStream: readonly string[];
  readonly webStream: ReadonlyArray<{ readonly entry: string; readonly paths: readonly string[] }>;
  readonly streamLikeNonStream: ReadonlyArray<{
    readonly entry: string;
    readonly paths: readonly string[];
  }>;
  readonly handedAndExtra: readonly string[];
}
const classifyMod = requireCjs('./browser-stream-objects/classify.cjs') as {
  discoverFamilies(sources?: {
    builtins?: Record<string, unknown>;
    processObj?: Record<string, unknown>;
    globalObj?: Record<string, unknown>;
  }): {
    legacyStream: string[];
    webStream: Array<{ entry: string; paths: string[] }>;
    streamLikeNonStream: Array<{ entry: string; paths: string[] }>;
    visited: Map<unknown, string>;
  };
  validateEnumeration(args: {
    families: ClassifyFamilies;
    members: readonly string[];
    committedEntries: readonly string[];
    audit: typeof memberAudit;
  }): string[];
};

/** Singleton process stdio objects mutate `process.std*` and must run 1 process per op. */
const SINGLETON_OBJECTS = new Set(['process.stdout', 'process.stderr', 'process.stdin']);

const INPROC_CORE_PLAN_COMMAND =
  'GENERATE_CORE_PLAN=1 pnpm exec vitest run --project integration tests/integration/browser-stream-objects.test.ts';

const INPROC_EXCLUDED_CORE_OBJECTS = [
  'http.IncomingMessage (`http.createServer() req`, `http.request() res`)',
  'IncomingMessageFromFetch',
  'zlib.Gzip (`zlib.createGzip()`)',
  'child_process.{spawn,exec,execFile,fork,spawn({shell:true})} parent stdio (`stdin`/`stdout`/`stderr`)',
  'worker_threads.Worker stdio (`stdin`/`stdout`/`stderr`)',
] as const;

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

function gitHeadSha(): string {
  return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim();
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
    entries: [
      'stream/web ReadableStream',
      "new Blob(['hi']).stream()",
      'new Request(…).body',
      'new Response(…).body',
    ],
    owner: 'runtime-js/stream-web-streams-in-finished-pipeline',
  },
  'stream/web.WritableStream': {
    entries: ['stream/web WritableStream'],
    owner: 'runtime-js/stream-web-streams-in-finished-pipeline',
  },
  'stream/web.TransformStream': {
    entries: [
      'stream/web TransformStream',
      'stream/web TextEncoderStream',
      'stream/web TextDecoderStream',
    ],
    owner: 'runtime-js/stream-web-streams-in-finished-pipeline',
  },
  'stream/web.CompressionStream': {
    entries: ['stream/web CompressionStream'],
    owner: 'runtime-js/stream-web-streams-in-finished-pipeline',
  },
  'stream/web.DecompressionStream': {
    entries: ['stream/web DecompressionStream'],
    owner: 'runtime-js/stream-web-streams-in-finished-pipeline',
  },
  'child.process.stdin (same-realm)': {
    entries: ["child_process.spawn('node', …) child process.stdin"],
    owner: 'PR-2 / runtime-js/same-realm-child-process-object-shape',
  },
  'child.process.stdout (same-realm)': {
    entries: ["child_process.spawn('node', …) child process.stdout"],
    owner: 'PR-6 (8c-b stream-members / runtime-js/same-realm-child-process-object-shape)',
  },
  'child.process.stderr (same-realm)': {
    entries: ["child_process.spawn('node', …) child process.stderr"],
    owner: 'PR-6 (8c-b stream-members / runtime-js/same-realm-child-process-object-shape)',
  },
};

function runInNode(
  scriptText: string,
  args: readonly string[],
  outFileName?: string,
  timeoutMs = 60_000,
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
    }, timeoutMs);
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
  timeoutMs = 60_000,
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
    }, timeoutMs);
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

describe('browser/in-process stream-object inventory & 2-column operation matrix', () => {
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

  it('closed-world enumeration guard: generated families & member audit match committed inventory and reject mutants', async () => {
    const listOut = await runInNode(CLASSIFY_TEXT, ['list']);
    const families = parseTagJson<ClassifyFamilies>(listOut, 'FAMILIES');
    const members = parseTagJson<string[]>(listOut, 'MEMBERS');

    // Verify all four families generate the expected stream classes without hand-listing.
    expect(families.webStream.map((w) => w.entry).sort()).toEqual([
      'stream/web CompressionStream',
      'stream/web DecompressionStream',
      'stream/web ReadableStream',
      'stream/web TextDecoderStream',
      'stream/web TextEncoderStream',
      'stream/web TransformStream',
      'stream/web WritableStream',
    ]);
    for (const w of families.webStream) {
      expect(w.paths.length).toBeGreaterThanOrEqual(2);
    }
    expect(families.streamLikeNonStream.map((s) => s.entry)).toContain('fs Utf8Stream');
    expect(members).toContain('fs.promises.FileHandle.prototype.readableWebStream');

    const committedEntries = Object.keys(recordedClasses);
    if (!UPDATE_PINS) {
      expect(
        classifyMod.validateEnumeration({
          families,
          members,
          committedEntries,
          audit: memberAudit,
        }),
      ).toEqual([]);
    }

    // Mutant 1: delete one entry from each family in committedEntries -> guard must red.
    const validEntries = [
      ...new Set([
        ...families.legacyStream,
        ...families.webStream.map((w) => w.entry),
        ...families.streamLikeNonStream.map((s) => s.entry),
        ...families.handedAndExtra,
      ]),
    ];
    for (const [familyName, sample] of [
      ['legacyStream', families.legacyStream[0]!],
      ['webStream', families.webStream[0]!.entry],
      ['streamLikeNonStream', families.streamLikeNonStream[0]!.entry],
      ['handedAndExtra', families.handedAndExtra[0]!],
    ] as const) {
      const mutated = validEntries.filter((e) => e !== sample);
      const errs = classifyMod.validateEnumeration({
        families,
        members,
        committedEntries: mutated,
        audit: memberAudit,
      });
      expect(errs.some((e) => e.includes(`missing ${familyName}`) && e.includes(sample))).toBe(
        true,
      );
    }

    // Mutant 2: inject a fake builtin-shaped export of each generated family -> guard must red.
    class FakeLegacyStream extends Stream {}
    class FakeWebStream {
      getReader() {
        return null;
      }
    }
    class FakeStreamLikeEmitter extends EventEmitter {
      write() {
        return true;
      }
      end() {
        return this;
      }
    }
    for (const [familyKey, fakeBuiltin] of [
      ['legacyStream', { FakeLegacyStream }],
      ['webStream', { FakeWebStream }],
      ['streamLikeNonStream', { FakeStreamLikeEmitter }],
    ] as const) {
      const discovered = classifyMod.discoverFamilies({
        builtins: { fake_mod: fakeBuiltin },
        processObj: {},
        globalObj: {},
      });
      const fakeFamilies: ClassifyFamilies = {
        legacyStream: [...families.legacyStream, ...discovered.legacyStream],
        webStream: [...families.webStream, ...discovered.webStream],
        streamLikeNonStream: [...families.streamLikeNonStream, ...discovered.streamLikeNonStream],
        handedAndExtra: families.handedAndExtra,
      };
      const errs = classifyMod.validateEnumeration({
        families: fakeFamilies,
        members,
        committedEntries: validEntries,
        audit: memberAudit,
      });
      expect(errs.some((e) => e.includes(`missing ${familyKey}`) && e.includes('fake_mod'))).toBe(
        true,
      );
    }

    // Mutant 3: remove one name from `notStreamSource` -> guard must red.
    const removedKey = Object.keys(memberAudit.notStreamSource)[0]!;
    const mutatedNotSource = { ...memberAudit.notStreamSource };
    delete (mutatedNotSource as Record<string, string>)[removedKey];
    const memberErrs = classifyMod.validateEnumeration({
      families,
      members,
      committedEntries: validEntries,
      audit: { ...memberAudit, notStreamSource: mutatedNotSource },
    });
    expect(
      memberErrs.some(
        (e) => e.includes('unaudited stream-matching member') && e.includes(removedKey),
      ),
    ).toBe(true);
  });

  it('mergeMonotonicPins refuses rewriting a pinned non-Node cell to another non-Node value', () => {
    const existing: Record<string, OpCellPin> = {
      'op obj': { node: 'cb null', today: 'threw ERR_A', owner: 'owner-x' },
    };
    // Moving to another non-Node value must throw:
    expect(() =>
      mergeMonotonicPins(existing, {
        'op obj': { node: 'cb null', today: 'threw ERR_B', owner: 'owner-x' },
      }),
    ).toThrow(/refuses to rewrite existing pinned non-Node cell/);
    // Moving to Node's value is allowed:
    expect(
      mergeMonotonicPins(existing, {
        'op obj': { node: 'cb null', today: 'cb undefined', owner: 'owner-x' },
      })['op obj']?.today,
    ).toBe('cb undefined');
    // Adding a brand-new cell is allowed:
    expect(
      mergeMonotonicPins(existing, {
        'newOp obj': { node: 'x', today: 'y', owner: 'owner-x' },
      })['newOp obj']?.today,
    ).toBe('y');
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
      const listOut = await runInNode(CLASSIFY_TEXT, ['list']);
      const entries = parseTagJson<string[]>(listOut, 'LIST');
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
      const ownedOthers = Object.values(INPROC_OTHERS)
        .flatMap((o) => o.entries)
        .sort();
      expect(others.sort()).toEqual(ownedOthers);
      expect([...objectNames].sort()).toEqual(Object.keys(INPROC_OTHERS).sort());
    },
  );

  describe('26 operations × 23 other objects across Node | rifty today', () => {
    const observed = new Map<string, { node: string; today: string; core?: string }>();

    beforeAll(async () => {
      const nodeMap = new Map<string, string>();
      const todayMap = new Map<string, string>();
      const coreMap = new Map<string, string>();
      const sides: readonly ('node' | 'today' | 'core')[] = GENERATE_CORE_PLAN
        ? ['node', 'today', 'core']
        : ['node', 'today'];

      type Job =
        | {
            readonly kind: 'batch';
            readonly name: string;
            readonly side: 'node' | 'today' | 'core';
          }
        | {
            readonly kind: 'single';
            readonly op: string;
            readonly name: string;
            readonly side: 'node' | 'today' | 'core';
          };

      const queue: Job[] = [];
      for (const name of objectNames) {
        if (SINGLETON_OBJECTS.has(name)) {
          for (const op of ops) {
            for (const side of sides) queue.push({ kind: 'single', op, name, side });
          }
        } else {
          for (const side of sides) queue.push({ kind: 'batch', name, side });
        }
      }

      // Cap concurrent child processes to avoid starving sibling Vitest workers on 4-core CI
      // runners: 23 objects total — 20 stateless/child-spawned objects run batched (40 processes
      // across 2 sides) and 3 singleton `process.std*` objects run per-op (156 processes across
      // 2 sides; 196 total vs 1,404 unbatched). Measured on green 4-core CI (`48723742088` on
      // `b098a96`): 47.8 s with concurrency 4 and all sibling test files passing (most wall time
      // is idle `OP_HANG_MS` timer wait, not CPU).
      const concurrency = availableParallelism() >= 16 ? 8 : 4;
      const worker = async (): Promise<void> => {
        for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
          const targetMap =
            next.side === 'node' ? nodeMap : next.side === 'today' ? todayMap : coreMap;
          if (next.kind === 'batch') {
            let out: string;
            if (next.side === 'node') {
              out = await runInNode(OPS_TEXT, ['batch', next.name], 'batch.txt', 90_000);
            } else {
              const res = await runInRifty(
                next.side,
                OPS_TEXT,
                ['batch', next.name],
                'batch.txt',
                90_000,
              );
              out = res.stdout;
            }
            const batch = parseTagJson<Record<string, string>>(out, 'BATCH');
            for (const op of ops) {
              targetMap.set(`${op} ${next.name}`, batch[op] ?? 'no line');
            }
          } else {
            const cell = `${next.op} ${next.name}`;
            if (next.side === 'node') {
              targetMap.set(
                cell,
                parseOpLine(
                  await runInNode(OPS_TEXT, [next.op, next.name], 'op-result.txt', 20_000),
                  cell,
                ),
              );
            } else {
              const res = await runInRifty(
                next.side,
                OPS_TEXT,
                [next.op, next.name],
                'op-result.txt',
                20_000,
              );
              targetMap.set(
                cell,
                `${parseOpLine(res.stdout, cell)}${res.exitCode === 0 ? '' : ` exit ${res.exitCode}`}`,
              );
            }
          }
        }
      };
      await Promise.all(Array.from({ length: concurrency }, worker));

      for (const name of objectNames) {
        for (const op of ops) {
          const cell = `${op} ${name}`;
          observed.set(cell, {
            node: nodeMap.get(cell) ?? 'no line',
            today: todayMap.get(cell) ?? 'no line',
            ...(GENERATE_CORE_PLAN ? { core: coreMap.get(cell) ?? 'no line' } : {}),
          });
        }
      }

      if (UPDATE_PINS) {
        const updates: Record<string, OpCellPin> = {};
        for (const name of objectNames) {
          const owner = INPROC_OTHERS[name]?.owner ?? 'UNOWNED';
          for (const op of ops) {
            const cell = `${op} ${name}`;
            const row = observed.get(cell);
            if (!row) continue;
            const tf: ForbiddenKind | undefined = forbidden(row.node, row.today);
            updates[cell] = {
              node: row.node,
              today: row.today,
              owner,
              ...(tf !== undefined ? { todayForbidden: tf } : {}),
            };
          }
        }
        const merged = mergeMonotonicPins(
          recordedOps as Readonly<Record<string, OpCellPin>>,
          updates,
        );
        writeFileSync(join(FIXTURES, 'inproc-ops.json'), `${JSON.stringify(merged, null, 2)}\n`);
      }

      if (GENERATE_CORE_PLAN) {
        const planCells: Record<string, CorePlanCell> = {};
        for (const name of objectNames) {
          const owner = INPROC_OTHERS[name]?.owner ?? 'UNOWNED';
          for (const op of ops) {
            const cell = `${op} ${name}`;
            const row = observed.get(cell);
            if (!row || row.core === undefined) continue;
            const tf = forbidden(row.node, row.today);
            const cf = forbidden(row.node, row.core);
            const nOut = outcome(row.node);
            const tOut = outcome(row.today);
            const cOut = outcome(row.core);
            const isLost = tOut === nOut && cOut !== nOut;
            const isGained = tOut !== nOut && cOut === nOut;
            planCells[cell] = {
              node: row.node,
              today: row.today,
              core: row.core,
              owner,
              ...(tf !== undefined ? { todayForbidden: tf } : {}),
              ...(cf !== undefined ? { coreForbidden: cf } : {}),
              ...(isLost ? { lost: true } : {}),
              ...(isGained ? { gained: true } : {}),
            };
          }
        }
        const plan = buildCorePlanFile({
          generatedAtHead: gitHeadSha(),
          host: 'in-process',
          command: INPROC_CORE_PLAN_COMMAND,
          excludedEntries: INPROC_EXCLUDED_CORE_OBJECTS,
          cells: planCells,
        });
        writeFileSync(
          join(FIXTURES, 'inproc-core-plan.json'),
          `${JSON.stringify(plan, null, 2)}\n`,
        );
      }
    }, 180_000);

    const pins = recordedOps as Readonly<Record<string, OpCellPin>>;

    for (const name of objectNames) {
      it(`${name}: all 26 cells match pins and carry exact owners`, () => {
        const expectedOwner = INPROC_OTHERS[name]?.owner ?? 'UNOWNED';
        const rows = ops.map((op) => {
          const cell = `${op} ${name}`;
          const obs = observed.get(cell);
          expect(obs, `missing observation for ${cell}`).toBeDefined();
          const row = obs as { node: string; today: string; core?: string };
          expect(row.node, `${cell} node`).not.toBe('no line');
          expect(row.today, `${cell} today`).not.toBe('no line');
          if (GENERATE_CORE_PLAN) expect(row.core, `${cell} core`).not.toBe('no line');
          return { cell, obs: row };
        });
        if (UPDATE_PINS || GENERATE_CORE_PLAN) {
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
          const actual: OpCellPin = {
            node: obs.node,
            today: obs.today,
            owner: expectedOwner,
            ...(tf !== undefined ? { todayForbidden: tf } : {}),
          };
          if (
            actual.node !== pin.node ||
            actual.today !== pin.today ||
            actual.todayForbidden !== pin.todayForbidden ||
            pin.owner !== expectedOwner
          ) {
            diffs[cell] = { actual, pin };
          }
        }
        expect(diffs).toEqual({});
      });
    }
  });
});
