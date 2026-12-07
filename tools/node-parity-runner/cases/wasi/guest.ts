/**
 * Hand-built preview1 guest, as case source text (evaluated in Node and rifty alike).
 * `runGuest(options, ops)` constructs `node:wasi` WASI with `{ version: 'preview1', ...options }`
 * and runs `_start`, which performs `ops` in order:
 *   - `{ write: fd, bytes }` → `fd_write(fd, [bytes])`
 *   - `{ echo: [inFd, outFd, length] }` → `fd_read(inFd, [length])`, then `fd_write(outFd, <read bytes>)`
 * Returns each op's errno (`echo`: `[readErrno, writeErrno]`).
 */
export const WASI_GUEST_JS = String.raw`
function wasiGuest(ops) {
  const sleb = (n) => { const o = []; for (;;) { const b = n & 0x7f; n >>= 7; if ((n === 0 && !(b & 0x40)) || (n === -1 && (b & 0x40))) { o.push(b); return o; } o.push(b | 0x80); } };
  const uleb = (n) => { const o = []; do { let b = n & 0x7f; n >>>= 7; if (n) b |= 0x80; o.push(b); } while (n); return o; };
  const le = (n) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
  const str = (s) => [...uleb(s.length), ...new TextEncoder().encode(s)];
  const sec = (id, b) => [id, ...uleb(b.length), ...b];
  const vec = (xs) => [...uleb(xs.length), ...xs.flat()];
  const c = (n) => [0x41, ...sleb(n)];
  const store = [0x36, 2, 0];
  const code = [];
  const data = [];
  let p = 8192;
  ops.forEach((op, i) => {
    const errAt = 4096 + 8 * i;
    if (op.write !== undefined) {
      const bytes = [...op.bytes];
      const buf = p; p += bytes.length + 16;
      const iov = p; p += 16;
      data.push([buf, bytes], [iov, [...le(buf), ...le(bytes.length)]]);
      code.push(...c(errAt), ...c(op.write), ...c(iov), ...c(1), ...c(iov + 8), 0x10, 0, ...store);
    } else {
      const [inFd, outFd, len] = op.echo;
      const buf = p; p += len + 16;
      const iov = p; p += 16;
      const iov2 = p; p += 16;
      const nread = p; p += 8;
      data.push([iov, [...le(buf), ...le(len)]], [iov2, [...le(buf), ...le(0)]]);
      code.push(...c(errAt), ...c(inFd), ...c(iov), ...c(1), ...c(nread), 0x10, 1, ...store);
      code.push(...c(iov2 + 4), ...c(nread), 0x28, 2, 0, ...store);
      code.push(...c(errAt + 4), ...c(outFd), ...c(iov2), ...c(1), ...c(iov2 + 8), 0x10, 0, ...store);
    }
  });
  const body = [0, ...code, 0x0b];
  const imp = (name) => [...str('wasi_snapshot_preview1'), ...str(name), 0, 0];
  return new Uint8Array([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0,
    ...sec(1, vec([[0x60, 4, 0x7f, 0x7f, 0x7f, 0x7f, 1, 0x7f], [0x60, 0, 0]])),
    ...sec(2, vec([imp('fd_write'), imp('fd_read')])),
    ...sec(3, vec([[1]])),
    ...sec(5, vec([[0, 1]])),
    ...sec(7, vec([[...str('memory'), 2, 0], [...str('_start'), 0, 2]])),
    ...sec(10, vec([[...uleb(body.length), ...body]])),
    ...sec(11, vec(data.map(([at, b]) => [0, ...c(at), 0x0b, ...uleb(b.length), ...b]))),
  ]);
}
function runGuest(options, ops) {
  const { WASI } = require('node:wasi');
  const wasi = new WASI({ version: 'preview1', ...options });
  const instance = new WebAssembly.Instance(new WebAssembly.Module(wasiGuest(ops)), wasi.getImportObject());
  wasi.start(instance);
  const view = new DataView(instance.exports.memory.buffer);
  const errno = (i, k) => view.getUint32(4096 + 8 * i + 4 * k, true);
  return ops.map((op, i) => (op.write !== undefined ? errno(i, 0) : [errno(i, 0), errno(i, 1)]));
}
`;

/**
 * Node prints the `node:wasi` ExperimentalWarning to stderr; rifty does not (backlog
 * `runtime-js/wasi-experimental-warning`). Rows that read stderr drop it before `require`.
 */
export const DROP_WASI_WARNING_JS = "process.removeAllListeners('warning');";
