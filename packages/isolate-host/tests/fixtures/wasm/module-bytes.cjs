// A valid wasm module built in-process: `moduleBytes({ functions, adds, imports, invalidLast })`.
// `functions` bodies `() -> i32`, each `i32.const 0` then `adds` × `i32.const 1; i32.add`, the last
// exported as `last`; `imports`: one `env.f: () -> ()` import; `invalidLast`: the last body's `end`
// becomes opcode 0xff, a CompileError only full validation finds.
function moduleBytes({ functions, adds, imports = false, invalidLast = false }) {
  const leb = (value) => {
    const out = [];
    let v = value;
    do {
      let b = v & 0x7f;
      v >>>= 7;
      if (v) b |= 0x80;
      out.push(b);
    } while (v);
    return out;
  };
  const section = (id, payload) => [id, ...leb(payload.length), ...payload];
  const bodyLength = 3 + 3 * adds + 1;
  const body = new Uint8Array([...leb(bodyLength), 0x00, 0x41, 0x00]);
  const fnBytes = new Uint8Array(body.length + 3 * adds + 1);
  fnBytes.set(body);
  for (let i = 0, at = body.length; i < adds; i++, at += 3) fnBytes.set([0x41, 0x01, 0x6a], at);
  fnBytes[fnBytes.length - 1] = 0x0b;
  const types = section(1, [0x02, 0x60, 0x00, 0x01, 0x7f, 0x60, 0x00, 0x00]);
  const importSection = imports
    ? section(2, [0x01, 0x03, 0x65, 0x6e, 0x76, 0x01, 0x66, 0x00, 0x01])
    : [];
  const funcs = section(3, [...leb(functions), ...new Array(functions).fill(0x00)]);
  const lastIndex = functions - 1 + (imports ? 1 : 0);
  const exports = section(7, [0x01, 0x04, 0x6c, 0x61, 0x73, 0x74, 0x00, ...leb(lastIndex)]);
  const codeCount = leb(functions);
  const codeLength = codeCount.length + functions * fnBytes.length;
  const magic = [0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00];
  const sections = [...types, ...importSection, ...funcs, ...exports];
  const head = Uint8Array.from([...magic, ...sections, 0x0a, ...leb(codeLength), ...codeCount]);
  const bytes = new Uint8Array(head.length + functions * fnBytes.length);
  bytes.set(head);
  for (let i = 0, at = head.length; i < functions; i++, at += fnBytes.length)
    bytes.set(fnBytes, at);
  if (invalidLast) bytes[bytes.length - 1] = 0xff;
  return bytes;
}
