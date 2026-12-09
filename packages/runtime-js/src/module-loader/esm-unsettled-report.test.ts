/**
 * ADR-0594: an ES module entry still evaluating at a natural exit — rifty's warning text
 * and status against live `node main.mjs` (v24.16.0) over the same files. Positions,
 * lines and carets are V8's (`GetStalledTopLevelAwaitMessages`), never assumed.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { MemoryFsSync } from '@riftydev/vfs/internal';
import { afterEach, describe, expect, it } from 'vitest';
import { endUnsettledEntry, forgetEntryEvaluation } from '../builtins/entry-unsettled-await.ts';
import { importNodeMain } from '../builtins/node-entry-main.ts';
import { resetKeepalive } from '../internal/event-loop-keepalive.ts';
import { NEVER, ROWS } from './esm-unsettled-report-rows.test-fixture.ts';
import { createModuleLoader } from './loader.ts';

afterEach(() => {
  forgetEntryEvaluation();
  resetKeepalive();
});

function nodeRun(files: Record<string, string>): { stderr: string; status: number | null } {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'rifty-unsettled-')));
  try {
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), text);
    }
    const run = spawnSync(process.execPath, ['main.mjs'], { cwd: dir, encoding: 'utf8', env: {} });
    return {
      stderr: run.stderr.split(`file://${dir}/`).join('file:///<root>/'),
      status: run.status,
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function riftyRun(
  files: Record<string, string>,
): Promise<{ stderr: string; status: number }> {
  const vfs = new MemoryFsSync();
  vfs.loadFixture(
    Object.fromEntries(Object.entries(files).map(([path, text]) => [`/work/${path}`, text])),
  );
  const loader = createModuleLoader(vfs, { cwd: '/work' });
  const silent = console.log;
  console.log = () => {};
  try {
    void importNodeMain(loader, '/work/main.mjs', '/work/main.mjs', () => {}).catch(() => {});
    await new Promise((resolve) => setTimeout(resolve, 10));
  } finally {
    console.log = silent;
  }
  let stderr = '';
  let code: unknown;
  endUnsettledEntry({
    readExitCode: () => code as number | undefined,
    writeExitCode: (value) => {
      code = value;
    },
    writeStderr: (text) => {
      stderr += text;
    },
  });
  return { stderr: stderr.split('file:///work/').join('file:///<root>/'), status: code as number };
}

describe('an unsettled ES module entry ends as node main.mjs', () => {
  for (const row of ROWS) {
    it(row.name, async () => {
      const node = nodeRun(row.files);
      expect(node.status, node.stderr).toBe(13);
      expect(await riftyRun(row.files)).toEqual(node);
    });
  }

  // The site is recorded beside the loop, never around its iterable: V8 names that text.
  for (const source of [
    'for await (const x of 5) {}',
    'const o = { a: 5 }; for await (const x of o.a) {}',
    'l: for await (const x of (0, {})) {}',
  ]) {
    it(`a for await over a non-iterable keeps V8's message: ${source}`, async () => {
      const node = /^TypeError: .*$/mu.exec(nodeRun({ 'main.mjs': source }).stderr)?.[0];
      const vfs = new MemoryFsSync();
      vfs.loadFixture({ '/work/main.mjs': source });
      const loader = createModuleLoader(vfs, { cwd: '/work' });
      const error = await importNodeMain(loader, '/work/main.mjs', '/work/main.mjs', () => {}).then(
        () => null,
        (reason: Error) => `${reason.name}: ${reason.message}`,
      );
      expect(node).toMatch(/is not async iterable$/u);
      expect(error).toBe(node);
    });
  }

  it('an exitCode set first is the status, with no warning', async () => {
    const files = { 'main.mjs': `process.exitCode = 2; await ${NEVER};` };
    expect(nodeRun(files)).toEqual({ stderr: '', status: 2 });
    const vfs = new MemoryFsSync();
    vfs.loadFixture({ '/work/main.mjs': `await ${NEVER};` });
    void importNodeMain(
      createModuleLoader(vfs, { cwd: '/work' }),
      '/work/main.mjs',
      '/work/main.mjs',
      () => {},
    );
    await new Promise((resolve) => setTimeout(resolve, 10));
    let stderr = '';
    let code: unknown = 2;
    endUnsettledEntry({
      readExitCode: () => code as number,
      writeExitCode: (value) => {
        code = value;
      },
      writeStderr: (text) => {
        stderr += text;
      },
    });
    expect({ stderr, status: code }).toEqual({ stderr: '', status: 2 });
  });
});
