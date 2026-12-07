/**
 * Guest stdio through `ctx.stdio` (`WasiOptions.stdio`): bytes as written, WASI
 * errnos returned to the guest, POSIX readv/writev partial results.
 */
import { describe, expect, it } from 'vitest';
import { setupFdCtx } from './fd-test-fixture.ts';
import { E_BADF, E_SUCCESS } from './shared.ts';

function iovecs(memory: WebAssembly.Memory, at: number, spans: readonly [number, number][]): void {
  const view = new DataView(memory.buffer);
  spans.forEach(([ptr, len], i) => {
    view.setUint32(at + i * 8, ptr, true);
    view.setUint32(at + i * 8 + 4, len, true);
  });
}

describe('fd_write — stdio', () => {
  it('hands each stdout/stderr iovec over as an exact byte copy', () => {
    const writes: [number, Uint8Array][] = [];
    const write = (fd: 1 | 2, bytes: Uint8Array): number => {
      writes.push([fd, bytes]);
      return E_SUCCESS;
    };
    const t = setupFdCtx({ stdio: { write } });
    const mem = new Uint8Array(t.memory.buffer);
    mem.set([0xef, 0xbb, 0xbf, 0xff, 0xe2, 0x82], 200);
    iovecs(t.memory, 0, [
      [200, 4],
      [204, 2],
    ]);
    expect(t.ns.fd_write(1, 0, 2, 300)).toBe(E_SUCCESS);
    expect(t.ns.fd_write(2, 0, 1, 304)).toBe(E_SUCCESS);
    mem.fill(0, 200, 206); // the guest reuses its buffer
    expect(writes.map(([fd, b]) => [fd, [...b]])).toEqual([
      [1, [0xef, 0xbb, 0xbf, 0xff]],
      [1, [0xe2, 0x82]],
      [2, [0xef, 0xbb, 0xbf, 0xff]],
    ]);
    expect(writes.every(([, b]) => b.buffer !== t.memory.buffer)).toBe(true);
    expect(new DataView(t.memory.buffer).getUint32(300, true)).toBe(6);
  });

  it('routes by the entry, so a renumbered stdout stays stdout', () => {
    const fds: number[] = [];
    const write = (fd: 1 | 2): number => {
      fds.push(fd);
      return E_SUCCESS;
    };
    const t = setupFdCtx({ stdio: { write } });
    expect(t.ns.fd_renumber(1, 7)).toBe(E_SUCCESS);
    iovecs(t.memory, 0, [[200, 1]]);
    expect(t.ns.fd_write(7, 0, 1, 300)).toBe(E_SUCCESS);
    expect(fds).toEqual([1]);
  });

  it('returns the sink errno when nothing was written', () => {
    const t = setupFdCtx({ stdio: { write: () => E_BADF } });
    iovecs(t.memory, 0, [[200, 3]]);
    expect(t.ns.fd_write(1, 0, 1, 300)).toBe(E_BADF);
  });

  it('reports the bytes already written when a later iovec fails', () => {
    let calls = 0;
    const t = setupFdCtx({ stdio: { write: () => (calls++ === 0 ? 0 : E_BADF) } });
    iovecs(t.memory, 0, [
      [200, 3],
      [210, 4],
      [220, 5],
    ]);
    expect(t.ns.fd_write(2, 0, 3, 300)).toBe(E_SUCCESS);
    expect(calls).toBe(2);
    expect(new DataView(t.memory.buffer).getUint32(300, true)).toBe(3);
  });
});

describe('fd_read — stdin (ADR-0049)', () => {
  // esbuild's `transform` surface (vite's TS/JSX path) feeds source over
  // stdin. fd 0 pulls from `ctx.stdio.read`; an empty chunk is EOF.
  it('reads stdin bytes, asking for the iovec length', () => {
    const asked: number[] = [];
    const chunks = [new TextEncoder().encode('hi stdin')];
    const t = setupFdCtx({
      stdio: {
        read: (length) => {
          asked.push(length);
          return chunks.shift() ?? new Uint8Array(0);
        },
      },
    });
    iovecs(t.memory, 0, [[200, 32]]);
    expect(t.ns.fd_read(0, 0, 1, 300)).toBe(E_SUCCESS);
    expect(new DataView(t.memory.buffer).getUint32(300, true)).toBe(8);
    expect(new TextDecoder().decode(new Uint8Array(t.memory.buffer, 200, 8))).toBe('hi stdin');
    expect(t.ns.fd_read(0, 0, 1, 300)).toBe(E_SUCCESS);
    expect(new DataView(t.memory.buffer).getUint32(300, true)).toBe(0);
    expect(asked).toEqual([32, 32]);
  });

  it('keeps a chunk longer than the iovec for the next read', () => {
    const chunks = [new TextEncoder().encode('abcdef')];
    const t = setupFdCtx({ stdio: { read: () => chunks.shift() ?? new Uint8Array(0) } });
    iovecs(t.memory, 0, [[200, 4]]);
    expect(t.ns.fd_read(0, 0, 1, 300)).toBe(E_SUCCESS);
    expect(t.ns.fd_read(0, 0, 1, 304)).toBe(E_SUCCESS);
    const view = new DataView(t.memory.buffer);
    expect([view.getUint32(300, true), view.getUint32(304, true)]).toEqual([4, 2]);
    expect(new TextDecoder().decode(new Uint8Array(t.memory.buffer, 200, 2))).toBe('ef');
  });

  it('asks once for the capacity of all iovecs and fills them (readv)', () => {
    // Node v24: 'abcd' piped, two 2-byte iovecs → nread 4, 'ab' / 'cd'.
    const asked: number[] = [];
    const t = setupFdCtx({
      stdio: {
        read: (length) => {
          asked.push(length);
          return new TextEncoder().encode('abcd').subarray(0, length);
        },
      },
    });
    iovecs(t.memory, 0, [
      [200, 0],
      [200, 2],
      [210, 2],
    ]);
    expect(t.ns.fd_read(0, 0, 3, 300)).toBe(E_SUCCESS);
    expect(asked).toEqual([4]);
    expect(new DataView(t.memory.buffer).getUint32(300, true)).toBe(4);
    const text = (at: number): string =>
      new TextDecoder().decode(new Uint8Array(t.memory.buffer, at, 2));
    expect([text(200), text(210)]).toEqual(['ab', 'cd']);
  });

  it('does not pull again once bytes are in hand (readv returns what is available)', () => {
    let reads = 0;
    const read = (): Uint8Array => {
      reads++;
      return new Uint8Array([1, 2]);
    };
    const t = setupFdCtx({ stdio: { read } });
    iovecs(t.memory, 0, [
      [200, 2],
      [210, 2],
    ]);
    expect(t.ns.fd_read(0, 0, 2, 300)).toBe(E_SUCCESS);
    expect(reads).toBe(1);
    expect(new DataView(t.memory.buffer).getUint32(300, true)).toBe(2);
  });

  it('returns the source errno to the guest', () => {
    const t = setupFdCtx({ stdio: { read: () => E_BADF } });
    iovecs(t.memory, 0, [[200, 4]]);
    expect(t.ns.fd_read(0, 0, 1, 300)).toBe(E_BADF);
  });
});
