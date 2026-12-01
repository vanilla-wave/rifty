// esbuild lowers class fields into a computed `get ["constructor"]()` (Node's internal/errors.js
// NodeError shape): `node repro.mjs` from the repo root prints esbuild's output and whether it
// parses. Not reported upstream (the user, 2026-11-29: «не надо»).
import { transform, version } from 'esbuild';

const input = `function makeNodeError(Base, key) {
  class NodeError extends Base {
    code = key;
    constructor(...args) {
      super(...args);
    }
    get ["constructor"]() {
      return Base;
    }
  }
  return NodeError;
}
`;
for (const target of ['es2022', 'es2020']) {
  const { code } = await transform(input, { target });
  let parses = 'parses';
  try {
    new Function(code);
  } catch (error) {
    parses = String(error);
  }
  console.log(`--- esbuild ${version}, target ${target}: ${parses}\n${code}`);
}
