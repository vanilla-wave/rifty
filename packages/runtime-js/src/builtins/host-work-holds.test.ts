/**
 * Host work behind a Node callback or stream holds the loop until it delivers (ADR-0594): an
 * ES module entry awaiting it is otherwise judged unsettled (13). Mutants dropping a hold red these.
 */
import { createMemoryFs } from '@riftydev/vfs/internal';
import { afterEach, describe, expect, it } from 'vitest';
import { activeRefs, resetKeepalive } from '../internal/event-loop-keepalive.ts';
import { createReadStream } from './fs-streams.ts';
import { resetSyncMirror, setSyncMirror } from './fs-sync-mirror.ts';
import zlib from './zlib.ts';

afterEach(() => {
  resetKeepalive();
  resetSyncMirror();
});

describe('host work holds the loop until it delivers', () => {
  it('zlib.gzip: from the call until its callback', async () => {
    const seen: number[] = [];
    await new Promise<void>((resolve, reject) => {
      zlib.gzip('abc', (err) => {
        seen.push(activeRefs());
        if (err) reject(err);
        else resolve();
      });
      seen.push(activeRefs());
    });
    expect(seen).toEqual([1, 1]);
    expect(activeRefs()).toBe(0);
  });

  it('a Gzip stream: until its final block is out', async () => {
    const gz = zlib.createGzip();
    const atData: number[] = [];
    gz.on('data', () => atData.push(activeRefs()));
    const ended = new Promise<void>((resolve) => gz.on('end', () => resolve()));
    gz.end('abc');
    await ended;
    expect(atData.length).toBeGreaterThan(0);
    expect(atData.every((n) => n > 0)).toBe(true);
    expect(activeRefs()).toBe(0);
  });

  it('fs.createReadStream over an async VFS: from the open until the stream ends', async () => {
    const { vfs, fsSync } = createMemoryFs();
    fsSync.writeFileSync('/f.txt', new TextEncoder().encode('data'));
    setSyncMirror(fsSync, { async: vfs });
    const stream = createReadStream('/f.txt');
    const atOpen = new Promise<number>((resolve) => stream.on('open', () => resolve(activeRefs())));
    let text = '';
    stream.on('data', (chunk: unknown) => {
      text += String(chunk);
    });
    await new Promise((resolve) => stream.on('close', resolve));
    expect(text).toBe('data');
    expect(await atOpen).toBe(1);
    await new Promise((r) => setTimeout(r, 0));
    expect(activeRefs()).toBe(0);
  });
});
