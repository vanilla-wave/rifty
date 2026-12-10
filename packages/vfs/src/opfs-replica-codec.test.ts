import { describe, expect, it, vi } from 'vitest';
import { OpfsPreloadError } from './opfs-preload.ts';
import {
  ReplicaCorruptionError,
  decodeSegment,
  encodeHead,
  encodeSegment,
  segmentName,
} from './opfs-replica-codec.ts';
import { OpfsReplicaStore } from './opfs-replica-store.ts';

const encoder = new TextEncoder();

describe('opfs-replica-codec', () => {
  it('authenticates every file byte with one whole-segment digest and rejects single-byte corruption', async () => {
    const files = Array.from({ length: 10 }, (_, index) => ({
      kind: 'file' as const,
      path: `/file-${index}.txt`,
      atime: 100,
      mtime: 200,
      bytes: encoder.encode(`payload-${index}`),
    }));
    const encoded = await encodeSegment(
      files,
      files.map((file) => file.path),
    );
    const digestSpy = vi.spyOn(crypto.subtle, 'digest');
    try {
      const decoded = await decodeSegment(encoded.bytes, encoded.digest);
      expect(decoded).toHaveLength(10);
      // Whole-segment SHA-256 authenticates every metadata frame and file byte in one digest call.
      expect(digestSpy).toHaveBeenCalledTimes(1);
      expect(decoded[3]?.record).toMatchObject({
        kind: 'file',
        path: '/file-3.txt',
        bytes: encoder.encode('payload-3'),
      });
      expect(decoded[3]?.location.digest).toBe(encoded.records[3]?.location.digest);
    } finally {
      digestSpy.mockRestore();
    }

    const tampered = new Uint8Array(encoded.bytes);
    tampered[tampered.length - 1] = (tampered[tampered.length - 1] ?? 0) ^ 0xff;
    await expect(decodeSegment(tampered, encoded.digest)).rejects.toThrow(ReplicaCorruptionError);
    await expect(decodeSegment(tampered, encoded.digest)).rejects.toThrow(
      /Segment checksum mismatch/,
    );
  });

  it('classifies multi-segment load errors deterministically in segment order so a later corrupt segment cannot mask an earlier transient I/O error', async () => {
    const seg0 = await encodeSegment(
      [{ kind: 'file', path: '/a.txt', atime: 1, mtime: 1, bytes: encoder.encode('a') }],
      ['/a.txt'],
    );
    const seg1 = await encodeSegment(
      [{ kind: 'file', path: '/b.txt', atime: 1, mtime: 1, bytes: encoder.encode('b') }],
      ['/b.txt'],
    );
    const headBytes = await encodeHead([seg0.digest, seg1.digest]);
    const seg0Name = segmentName(seg0.digest);
    const seg1Name = segmentName(seg1.digest);
    const transientErr = Object.assign(new Error('transient disk read failure'), {
      name: 'NotReadableError',
    });

    let releaseSeg0!: () => void;
    const seg1Rejected = new Promise<void>((resolve) => {
      releaseSeg0 = resolve;
    });

    const replicaDir = {
      kind: 'directory',
      name: '.rifty-replica-v1',
      getFileHandle: async (name: string) => {
        if (name === 'writer.lock') {
          return { kind: 'file', name, createSyncAccessHandle: async () => ({ close() {} }) };
        }
        if (name === 'HEAD') {
          return {
            kind: 'file',
            name,
            getFile: async () => ({
              size: headBytes.byteLength,
              arrayBuffer: async () => headBytes.slice().buffer,
            }),
          };
        }
        if (name === seg0Name) {
          // Delayed transient I/O error on earlier segment 0 (settles strictly after segment 1).
          await seg1Rejected;
          throw transientErr;
        }
        if (name === seg1Name) {
          // Immediate missing-segment corruption on later segment 1.
          releaseSeg0();
          throw Object.assign(new Error('missing'), { name: 'NotFoundError' });
        }
        throw Object.assign(new Error('unexpected'), { name: 'NotFoundError' });
      },
      [Symbol.asyncIterator]: async function* () {},
    } as unknown as FileSystemDirectoryHandle;

    const root = {
      kind: 'directory',
      name: '',
      getDirectoryHandle: async () => replicaDir,
      [Symbol.asyncIterator]: async function* () {},
    } as unknown as FileSystemDirectoryHandle;

    // Must fail loudly with retryable OpfsPreloadError from segment 0, NOT reset tree as corrupt from segment 1.
    await expect(OpfsReplicaStore.open(root)).rejects.toBeInstanceOf(OpfsPreloadError);
  });
});
