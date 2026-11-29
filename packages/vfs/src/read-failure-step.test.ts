// `VfsError.syscall` names a file read's failing step where the store fails (runtime-js's async
// `readFile` tells its open from what follows by it): after resolution `'read'`, during it unset.
import { describe, expect, it } from 'vitest';
import { VfsError } from './errors.ts';
import { MemoryFsSync } from './sync-mirror.ts';

const failure = (read: () => unknown): VfsError => {
  try {
    read();
  } catch (error) {
    if (error instanceof VfsError) return error;
    throw error;
  }
  throw new Error('expected a VfsError');
};

describe('a file read names its failing step', () => {
  const fs = new MemoryFsSync();
  fs.mkdirSync('/d', { recursive: true });
  fs.writeFileSync('/f', new Uint8Array([1]));
  it('a directory: EISDIR after the open', () => {
    expect(failure(() => fs.readFileBytesSync('/d'))).toMatchObject({
      code: 'EISDIR',
      syscall: 'read',
    });
  });
  it('a missing path or a file on the way: the open', () => {
    expect(failure(() => fs.readFileBytesSync('/m')).syscall).toBeUndefined();
    expect(failure(() => fs.readFileBytesSync('/f/x')).syscall).toBeUndefined();
  });
});
