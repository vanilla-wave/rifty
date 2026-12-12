import { MemoryFsSync } from '@riftydev/vfs/internal';
import { afterEach, expect, it } from 'vitest';
import childProcess from '../builtins/child_process.ts';
import { resetSyncMirror, syncMirror } from '../builtins/fs-sync-mirror.ts';
import { readRuntimeGlobal } from '../internal/worker-globals.ts';
import { cjsLineOnePrefix } from './cjs-factory.ts';
import { createModuleLoader, createModuleLoaderWithBuiltinOverrides } from './loader.ts';

afterEach(() => resetSyncMirror());

it('retained spawn keeps its VFS, aliases and overrides when another loader starts', async () => {
  const fs = new MemoryFsSync();
  const encode = (code: string) => new TextEncoder().encode(code);
  // fs and the Node command read the entry on the mirror. Only the loader has its dependencies.
  syncMirror().writeFileSync(
    '/entry.cjs',
    encode(`
    const req = require('module').createRequire(process.argv[1]);
    const path = require('path');
    Promise.resolve().then(() => {
      process.stdout.write([req('target'), path === req('node:path'), path.sep].join(' '));
    }).catch(error => process.stderr.write(String(error)));
  `),
  );
  fs.writeFileSync('/data.cjs', encode("module.exports = require('node:path').sep;"));
  const win32 = createModuleLoader(fs).require('path/win32') as Record<string, unknown>;
  const loader = createModuleLoaderWithBuiltinOverrides(
    fs,
    { cwd: '/', paths: { target: '/data.cjs' } },
    new Map([['node:path', win32]]),
  );
  loader.require('/data.cjs');
  const prefix = cjsLineOnePrefix('/data.cjs');
  const { spawn } = loader.require('child_process') as typeof childProcess;
  createModuleLoader(new MemoryFsSync());
  const last = readRuntimeGlobal('createRequireImpl');
  const child = spawn('node', ['/entry.cjs']);
  let out = '';
  child.stdout.on('data', (chunk) => {
    out += String(chunk);
  });
  const code = await new Promise<number>((resolve) =>
    child.once('close', (value) => resolve(Number(value))),
  );
  expect([code, out]).toEqual([0, '\\ true \\']);
  expect(cjsLineOnePrefix('/data.cjs')).toBe(prefix);
  expect(readRuntimeGlobal('createRequireImpl')).toBe(last);
});

it('host spawn uses the mirror even after two unrelated guest loaders', async () => {
  const mirror = syncMirror();
  const encode = (code: string) => new TextEncoder().encode(code);
  mirror.writeFileSync(
    '/entry.cjs',
    encode(`
      const req = require('module').createRequire(process.argv[1]);
      process.stdout.write(req('./data.cjs') === process ? 'child' : 'other');
    `),
  );
  mirror.writeFileSync('/data.cjs', encode('module.exports = process;'));
  createModuleLoader(new MemoryFsSync());
  createModuleLoader(new MemoryFsSync());
  const last = readRuntimeGlobal('createRequireImpl');
  const child = childProcess.spawn('node', ['/entry.cjs']);
  let out = '';
  child.stdout.on('data', (chunk) => {
    out += String(chunk);
  });
  const code = await new Promise<number>((resolve) =>
    child.once('close', (value) => resolve(Number(value))),
  );
  expect([code, out]).toEqual([0, 'child']);
  expect(readRuntimeGlobal('createRequireImpl')).toBe(last);
});
