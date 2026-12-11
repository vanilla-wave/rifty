/**
 * A Workbench guest's WASI program follows links as Node's `node:wasi` does (uvwasi: the preopen
 * boundary is lexical, links the kernel walks are unchecked — ADR-0596), so what bounds it is the
 * guest namespace (ADR-0531), the one its own `node:fs` walks. Proof: through every kind of link
 * toward owner-only state it reaches nothing `node:fs` cannot, and gets the refusal `node:fs` gets.
 */
import { loadBuiltin } from '@riftydev/io';
import { MemoryFsSync, resetSyncMirror, setSyncMirror } from '@riftydev/vfs/internal';
import { afterEach, expect, it } from 'vitest';
import { createGuestLayout } from './guest-layout.ts';
import { ProjectTerminalFsSync } from './project-terminal-namespace.ts';

afterEach(() => resetSyncMirror());

const enc = new TextEncoder();
// biome-ignore format: a wasm module, one section per line.
const MODULE = new Uint8Array([
  0, 0x61, 0x73, 0x6d, 1, 0, 0, 0, 1, 4, 1, 0x60, 0, 0, 3, 2, 1, 0, 5, 3, 1, 0, 1, 7, 0x18, 2, 6,
  ...enc.encode('memory'), 2, 0, 11, ...enc.encode('_initialize'), 0, 0, 10, 4, 1, 2, 0, 0x0b,
]);
const FOLLOW = 1;
const E_NOTCAPABLE = 76;
const E_NOENT = 44;

type NodeWasi = new (
  options: object,
) => {
  readonly wasiImport: Record<string, (...args: (number | bigint)[]) => number>;
  initialize(instance: WebAssembly.Instance): void;
};
type Fs = { readFileSync(path: string, encoding: string): string };

it("reaches through links exactly what the guest's node:fs reaches", () => {
  const owner = new MemoryFsSync();
  owner.mkdirSync('/c/tree', { recursive: true });
  owner.mkdirSync('/c/guest/home/lib', { recursive: true });
  owner.writeFileSync('/c/guest/home/lib/a', enc.encode('HOME'));
  owner.mkdirSync('/c/secret', { recursive: true });
  owner.writeFileSync('/c/secret/key', enc.encode('OWNER-ONLY'));
  owner.mkdirSync('/secret', { recursive: true });
  owner.writeFileSync('/secret/key', enc.encode('OWNER-ONLY'));
  const guest = new ProjectTerminalFsSync(owner, createGuestLayout('/home/project', '/c/tree'));
  setSyncMirror(guest);
  const links: Record<string, string> = {
    abs: '/c/secret/key', // an owner path, absolute
    abs2: '/secret/key',
    dirabs: '/c/secret', // walked before a final name
    up: '../../../c/secret/key', // `..` out of the project mount, relative
    upDir: '../../../secret',
    home: '/home/rifty/lib', // another mount: the guest's fs reaches it too
    root: '/',
  };
  for (const [name, target] of Object.entries(links))
    guest.symlinkSync(target, `/home/project/${name}`);

  const WASI = (loadBuiltin('wasi') as { WASI: NodeWasi }).WASI;
  const wasi = new WASI({ version: 'preview1', preopens: { '/sandbox': '/home/project' } });
  const instance = new WebAssembly.Instance(new WebAssembly.Module(MODULE), {});
  wasi.initialize(instance);
  const memory = instance.exports.memory as WebAssembly.Memory;
  const open = (path: string, lookup: number): number => {
    const bytes = enc.encode(path);
    new Uint8Array(memory.buffer).set(bytes, 1024);
    return wasi.wasiImport.path_open?.(3, lookup, 1024, bytes.length, 0, 0n, 0n, 0, 512) as number;
  };
  const fs = loadBuiltin('fs') as unknown as Fs;
  const read = (path: string): string => {
    try {
      return fs.readFileSync(`/home/project/${path}`, 'utf8');
    } catch (error) {
      return (error as NodeJS.ErrnoException).code ?? 'throw';
    }
  };

  const paths = [
    'abs',
    'abs2',
    'dirabs/key',
    'up',
    'upDir/key',
    'root/c/secret/key',
    'root/secret/key',
    'home/a',
    'root/home/rifty/lib/a',
  ];
  const seen = paths.map((path) => [path, open(path, 0), read(path)]);
  expect(seen).toEqual([
    ['abs', E_NOENT, 'ENOENT'],
    ['abs2', E_NOENT, 'ENOENT'],
    ['dirabs/key', E_NOENT, 'ENOENT'],
    ['up', E_NOENT, 'ENOENT'],
    ['upDir/key', E_NOENT, 'ENOENT'],
    ['root/c/secret/key', E_NOENT, 'ENOENT'],
    ['root/secret/key', E_NOENT, 'ENOENT'],
    ['home/a', 0, 'HOME'],
    ['root/home/rifty/lib/a', 0, 'HOME'],
  ]);
  // uvwasi follows a final link itself and refuses one out of the preopen (lexically), stricter
  // than `node:fs`; a `..` above the preopen is refused before any walk.
  expect(open('abs', FOLLOW)).toBe(E_NOTCAPABLE);
  expect(open('up', FOLLOW)).toBe(E_NOTCAPABLE);
  expect(open('../../../c/secret/key', 0)).toBe(E_NOTCAPABLE);
  expect(read('../../../c/secret/key')).toBe('ENOENT');
});
