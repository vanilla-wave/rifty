import { MemoryFsSync } from '@riftydev/vfs/internal';
import { describe, expect, it } from 'vitest';
import {
  exportPlaygroundArchiveV1,
  exportPlaygroundScratchRecoveryV1,
  preparePlaygroundArchiveV1Import,
} from './playground-archive.ts';

const enc = new TextEncoder();
const ROOT = '/p';

/** A project with a top-level dir link, a file link, a 0o755 script, a 0o700 dir and node_modules links. */
function project(): MemoryFsSync {
  const fs = new MemoryFsSync();
  fs.mkdirSync(`${ROOT}/src`, { recursive: true });
  fs.writeFileSync(`${ROOT}/src/main.ts`, enc.encode('main'));
  fs.symlinkSync('src', `${ROOT}/lib`);
  fs.mkdirSync(`${ROOT}/bin`, {});
  fs.writeFileSync(`${ROOT}/bin/run`, enc.encode('#!/bin/sh'), 0o755);
  fs.symlinkSync('../src/main.ts', `${ROOT}/bin/main`);
  fs.mkdirSync(`${ROOT}/secret`, { mode: 0o700 });
  fs.writeFileSync(`${ROOT}/secret/key`, enc.encode('k'));
  fs.mkdirSync(`${ROOT}/node_modules/x`, { recursive: true });
  fs.writeFileSync(`${ROOT}/node_modules/x/cli.js`, enc.encode('cli'), 0o755);
  fs.mkdirSync(`${ROOT}/node_modules/.bin`, {});
  fs.symlinkSync('../x/cli.js', `${ROOT}/node_modules/.bin/x`);
  fs.symlinkSync('..', `${ROOT}/node_modules/loop`);
  return fs;
}

describe('playground archive links and modes (ADR-0596)', () => {
  it('exports v2 with links unfollowed and modes; node_modules stays derived', () => {
    const parsed = JSON.parse(exportPlaygroundArchiveV1(project(), ROOT)) as Record<
      string,
      unknown
    >;
    expect(Object.keys(parsed)).toEqual(['version', 'root', 'files', 'links', 'modes']);
    expect(parsed.version).toBe(2);
    expect(parsed.links).toEqual([
      { path: 'bin/main', target: '../src/main.ts' },
      { path: 'lib', target: 'src' },
    ]);
    expect(parsed.modes).toEqual({ 'bin/run': 0o755, secret: 0o700 });
  });

  it('keeps the mode of a path named __proto__ (export and import)', () => {
    const fs = new MemoryFsSync();
    fs.mkdirSync(`${ROOT}/__proto__`, { recursive: true, mode: 0o700 });
    fs.writeFileSync(`${ROOT}/__proto__/f`, enc.encode('f'), 0o755);
    const json = exportPlaygroundArchiveV1(fs, ROOT);
    expect((JSON.parse(json) as { modes: unknown }).modes).toEqual(
      JSON.parse('{"__proto__":448,"__proto__/f":493}'),
    );
    const prepared = preparePlaygroundArchiveV1Import(new MemoryFsSync(), ROOT, json);
    expect(Object.entries(prepared.extras.modes)).toEqual([
      ['__proto__', 0o700],
      ['__proto__/f', 0o755],
    ]);
  });

  it('imports v2 links and modes for the owner to apply', () => {
    const json = exportPlaygroundArchiveV1(project(), ROOT);
    const prepared = preparePlaygroundArchiveV1Import(new MemoryFsSync(), ROOT, json);
    expect(prepared.extras.links).toEqual([
      { path: 'bin/main', target: '../src/main.ts' },
      { path: 'lib', target: 'src' },
    ]);
    expect(prepared.extras.modes).toEqual({ 'bin/run': 0o755, secret: 0o700 });
    expect(prepared.decodedFiles().map((file) => file.path)).toEqual([
      'bin/run',
      'secret/key',
      'src/main.ts',
    ]);
  });

  it('keeps v1 for a link-free default-mode tree; v1 imports with no extras', () => {
    const fs = new MemoryFsSync();
    fs.mkdirSync(`${ROOT}/src`, { recursive: true });
    fs.writeFileSync(`${ROOT}/src/a.ts`, enc.encode('a'));
    const json = exportPlaygroundArchiveV1(fs, ROOT);
    expect(JSON.parse(json)).toMatchObject({ version: 1 });
    expect(preparePlaygroundArchiveV1Import(new MemoryFsSync(), ROOT, json).extras).toEqual({
      links: [],
      modes: {},
    });
  });

  it.each([
    [
      'an entry below a link',
      {
        files: [{ path: 'lib/x', encoding: 'base64', content: '' }],
        links: [{ path: 'lib', target: 'src' }],
        modes: {},
      },
      'file-as-ancestor collision: lib',
    ],
    [
      'a link in node_modules',
      { files: [], links: [{ path: 'node_modules/.bin/x', target: '../x' }], modes: {} },
      'reserved segment',
    ],
    [
      'a mode on a link',
      { files: [], links: [{ path: 'lib', target: 'src' }], modes: { lib: 0o755 } },
      'mode is invalid',
    ],
    [
      'a mode out of range',
      { files: [{ path: 'a', encoding: 'base64', content: '' }], links: [], modes: { a: 0o10000 } },
      'mode is invalid',
    ],
    ['v2 without links', { files: [] }, 'exact version, root, and files keys'],
  ])('refuses %s', (_label, body, message) => {
    const json = JSON.stringify({ version: 2, root: '/', ...body });
    expect(() => preparePlaygroundArchiveV1Import(new MemoryFsSync(), ROOT, json)).toThrow(message);
  });

  it('scratch recovery v2 carries node_modules links and modes without walking a loop link', () => {
    const parsed = JSON.parse(exportPlaygroundScratchRecoveryV1(project(), ROOT)) as {
      version: number;
      links: unknown;
      modes: unknown;
    };
    expect(parsed.version).toBe(2);
    expect(parsed.links).toEqual([
      { path: 'bin/main', target: '../src/main.ts' },
      { path: 'lib', target: 'src' },
      { path: 'node_modules/.bin/x', target: '../x/cli.js' },
      { path: 'node_modules/loop', target: '..' },
    ]);
    expect(parsed.modes).toEqual({
      'bin/run': 0o755,
      'node_modules/x/cli.js': 0o755,
      secret: 0o700,
    });
  });
});
