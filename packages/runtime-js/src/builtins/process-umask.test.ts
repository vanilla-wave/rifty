/**
 * The realm's mask as Linux keeps it (parity case fs/modes-umask-create: Node v24.16.0 on Linux
 * reports 18, then the mask set; umask(2) keeps the low 9 bits: `umask(0o1000)` then reads 0).
 */
import { describe, expect, it } from 'vitest';
import { NodeProcess } from './process.ts';

describe('process.umask', () => {
  it('sets a mask and returns the previous one; the default is 0o022', () => {
    const p = new NodeProcess();
    expect(p.umask()).toBe(0o022);
    expect(p.umask(0o077)).toBe(0o022);
    expect(p.umask('0027')).toBe(0o077);
    expect(p.umask(0o1000)).toBe(0o027);
    expect(p.umask()).toBe(0);
    expect(p.umask(2 ** 32 - 1)).toBe(0);
    expect(p.umask(0o022)).toBe(0o777);
  });

  it('refuses what Node refuses', () => {
    const p = new NodeProcess();
    expect(() => p.umask('9')).toThrow(expect.objectContaining({ code: 'ERR_INVALID_ARG_VALUE' }));
    expect(() => p.umask(-1)).toThrow(expect.objectContaining({ code: 'ERR_OUT_OF_RANGE' }));
    expect(() => p.umask({})).toThrow(expect.objectContaining({ code: 'ERR_INVALID_ARG_TYPE' }));
    expect(p.umask()).toBe(0o022);
  });
});
