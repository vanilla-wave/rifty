/**
 * Faults: a replica stored before modes and links (torn-state / provenance-lie at the
 * persistence boundary, ADR-0596) opens with Linux default modes; links and modes round-trip.
 */
import { describe, expect, it } from 'vitest';
import { decodeSegment, encodeSegment } from './opfs-replica-codec.ts';
import type { ReplicaRecord } from './opfs-replica-types.ts';

/** Bytes written by the pre-change codec (main 6a93cbc97 `encodeSegment`): `mode: null` frames. */
const PRE_CHANGE = {
  digest: '1e80a6c47d03cf2063bd02d4f1a03eb6430d28d4e2b2bbb2d66bf428f36765e9',
  bytes:
    'UklGVFlSUDEuAAAAeyJ2ZXJzaW9uIjoxLCJwYXRocyI6WyIvcHJvaiIsIi9wcm9qL3J1bi5zaCJdfQIAAABDAAAAeyJraW5kIjoiZGlyIiwicGF0aCI6Ii9wcm9qIiwiYXRpbWUiOjEwMDAsIm10aW1lIjoxMDAwLCJtb2RlIjpudWxsfawAAAB7ImtpbmQiOiJmaWxlIiwicGF0aCI6Ii9wcm9qL3J1bi5zaCIsImF0aW1lIjoyMDAwLCJtdGltZSI6MjAwMCwibW9kZSI6bnVsbCwib2Zmc2V0IjowLCJzaXplIjoxMCwiZGlnZXN0IjoiYTgwNzZkM2QyOGQyMWUwMjAxMmIyMGVhZjdkYmY3NTQwOWE2Mjc3MTM0NDM5MDI1ZjI4MmUzNjhlMzMwNWFiZiJ9IyEvYmluL3NoCg==',
};

function bytesOf(base64: string): Uint8Array<ArrayBuffer> {
  const raw = atob(base64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

describe('replica codec — modes and links (ADR-0596)', () => {
  it('[fault: torn-state] opens a pre-change segment with the Linux defaults 0o755 / 0o644', async () => {
    const decoded = await decodeSegment(bytesOf(PRE_CHANGE.bytes), PRE_CHANGE.digest);
    expect(decoded.map(({ record }) => record)).toMatchObject([
      { kind: 'dir', path: '/proj', mode: 0o755 },
      { kind: 'file', path: '/proj/run.sh', mode: 0o644 },
    ]);
  });

  it('round-trips links verbatim and modes exactly', async () => {
    const records: ReplicaRecord[] = [
      { kind: 'dir', path: '/p', atime: 1, mtime: 1, mode: 0o700 },
      {
        kind: 'file',
        path: '/p/run.sh',
        atime: 2,
        mtime: 2,
        mode: 0o4751,
        bytes: new Uint8Array([1]),
      },
      { kind: 'link', path: '/p/abs', atime: 3, mtime: 3, target: '/tmp/x' },
      { kind: 'link', path: '/p/dangling', atime: 4, mtime: 4, target: '../missing/../y' },
    ];
    const encoded = await encodeSegment(
      records,
      records.map((r) => r.path),
    );
    const decoded = await decodeSegment(encoded.bytes, encoded.digest);
    expect(decoded.map(({ record }) => record)).toMatchObject([
      { kind: 'dir', mode: 0o700 },
      { kind: 'file', mode: 0o4751 },
      { kind: 'link', target: '/tmp/x' },
      { kind: 'link', target: '../missing/../y' },
    ]);
  });

  it('refuses a mode outside the permission bits as corruption, never a default', async () => {
    const records: ReplicaRecord[] = [
      { kind: 'dir', path: '/p', atime: 1, mtime: 1, mode: 0o10000 },
    ];
    await expect(encodeSegment(records, ['/p'])).rejects.toThrow('Invalid replica mode');
  });
});
