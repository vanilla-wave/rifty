/**
 * The realm's async view walks links as its sync view does (ADR-0596): the store names the link,
 * only that link is replaced, `..` after a link is physical, a final link is followed only where
 * the call follows it. Answers: Linux (Node 24 `fs`, probed 2026-12-09).
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  asyncVfs,
  createMemoryFs,
  resetSyncMirror,
  setSyncMirror,
  syncMirror,
} from './sync-mirror.ts';

describe('LinkResolvingVfs', () => {
  beforeEach(() => {
    const { vfs, fsSync } = createMemoryFs();
    setSyncMirror(fsSync, { async: vfs });
    const fs = syncMirror();
    fs.mkdirSync('/p/real/sub', { recursive: true });
    fs.writeFileSync('/p/x', new TextEncoder().encode('TOP'));
    fs.writeFileSync('/p/real/x', new TextEncoder().encode('REAL'));
    fs.writeFileSync('/p/real/sub/f', new TextEncoder().encode('F'));
    fs.symlinkSync('real/sub', '/p/ln');
    fs.symlinkSync('f', '/p/real/sub/fl');
  });
  afterEach(() => resetSyncMirror());
  const vfs = () => asyncVfs() ?? expect.unreachable('async view');

  it('takes `..` after a link physically (read, stream)', async () => {
    expect(await vfs().readFileText('/p/ln/../x')).toBe('REAL');
    const chunks = await new Response(await vfs().openReadable('/p/ln/../x')).text();
    expect(chunks).toBe('REAL');
  });

  it('rm of a link reached through a link removes the link, never its target', async () => {
    await vfs().rm('/p/ln/fl');
    expect(syncMirror().existsSync('/p/real/sub/f')).toBe(true);
    expect(() => syncMirror().lstatSync('/p/real/sub/fl')).toThrow(/ENOENT/);
  });

  it('mkdir -p through a link creates under the target', async () => {
    await vfs().mkdir('/p/ln/a/b', { recursive: true });
    expect(syncMirror().statSync('/p/real/sub/a/b').isDirectory).toBe(true);
  });

  it('follows a final link where the call does (read, chmod)', async () => {
    expect(await vfs().readFileText('/p/ln/fl')).toBe('F');
    await vfs().chmod('/p/ln/fl', 0o600);
    expect((syncMirror().statSync('/p/real/sub/f').mode ?? 0) & 0o777).toBe(0o600);
  });

  it('answers `exists` false through a loop, as `existsSync` (Node: `fs.existsSync` false)', async () => {
    syncMirror().symlinkSync('b', '/p/a');
    syncMirror().symlinkSync('a', '/p/b');
    expect(await vfs().exists('/p/a')).toBe(false);
    expect(await vfs().exists('/p/a/x')).toBe(false);
    expect(syncMirror().existsSync('/p/a')).toBe(false);
  });
});
