import { isBuiltinSpecifier } from '@riftydev/io';
import { afterEach, expect, it } from 'vitest';
import { spawn } from './child_process.ts';
import { resetSyncMirror, syncMirror } from './fs-sync-mirror.ts';
import { writeFileSync } from './fs.ts';

afterEach(() => resetSyncMirror());

async function run(source: string, start = spawn) {
  writeFileSync('/entry.cjs', source);
  const child = start('node', ['/entry.cjs']);
  let out = '';
  child.stdout.on('data', (chunk) => {
    out += String(chunk);
  });
  const code = await new Promise((resolve) => child.once('close', resolve));
  return [code, out];
}

it('the standalone child_process subpath provides entry-local aliases before registration', async () => {
  expect(isBuiltinSpecifier('process')).toBe(false);
  expect(isBuiltinSpecifier('console')).toBe(false);
  expect(
    await run(`
    process.stdout.write(String(require('process') === process && require('node:process') === process &&
      require('console') === console && require('node:console') === console));
  `),
  ).toEqual([0, 'true']);
});

it('children start with their own builtins even when the parent changes its exports', async () => {
  const { createModuleLoader } = await import('../module-loader/loader.ts');
  const loader = createModuleLoader(syncMirror());
  const cp = loader.require('child_process') as typeof import('./child_process.ts').default;
  const os = loader.require('os') as Record<string, unknown>;
  const timers = loader.require('timers') as Record<string, unknown>;
  const threads = loader.require('worker_threads') as Record<string, unknown>;
  let reads = 0;
  const trap = {
    enumerable: true,
    get() {
      reads++;
      throw new Error('parent getter');
    },
  };
  Object.defineProperty(os, 'arch', trap);
  Object.defineProperty(timers, 'setTimeout', trap);
  os.machine = () => 'parent';
  Object.freeze(threads);
  const start = cp.spawn;
  Object.defineProperty(cp, 'spawn', trap);
  expect(await run('process.stdout.write(process.arch);', start)).toEqual([0, 'wasm32']);
  expect(
    await run(
      `
    const w = require('worker_threads');
    w.MessageChannel = 42;
    process.stdout.write([require('os').machine(), require('timers').setTimeout === setTimeout,
      typeof w.Worker, w.MessageChannel, typeof require('child_process').spawn].join(' '));
  `,
      start,
    ),
  ).toEqual([0, 'wasm32 true function 42 function']);
  expect(reads).toBe(0);
  expect(threads.MessageChannel).not.toBe(42);
});
