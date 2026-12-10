import { describe, expect, it, vi } from 'vitest';
import { ReplicaCorruptionError, decodeSegment, encodeSegment } from './opfs-replica-codec.ts';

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
});
