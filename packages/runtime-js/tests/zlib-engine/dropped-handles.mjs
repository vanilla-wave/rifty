// ADR-0573 §6 (Node's MakeWeak): rounds of deflate handles, each written once and dropped without
// close(); between rounds a full GC and a few loop turns let the FinalizationRegistry free their
// zlib state. Prints the engine's linear memory after each round. usage: node --expose-gc --import tsx
import { ZlibEngine } from '../../src/zlib-engine/engine.ts';
import { createZlibBinding } from '../../src/zlib-engine/handle.ts';
import { zlibWasmBytes } from '../../src/zlib-engine/wasm-bytes.ts';

const [rounds, perRound] = process.argv.slice(2).map(Number);
let engine;
const binding = createZlibBinding(
  () => {
    engine = new ZlibEngine(zlibWasmBytes());
    return engine;
  },
  setImmediate,
  setImmediate,
);
const DEFLATE = 1;
const input = new Uint8Array(1024).fill(0x61);
const turn = () => new Promise((r) => setImmediate(r));
function round() {
  for (let i = 0; i < perRound; i++) {
    const h = new binding.Zlib(DEFLATE);
    const result = new Uint32Array(2);
    h.init(15, 6, 8, 0, result, () => {}, undefined);
    h.writeSync(0, input, 0, input.length, new Uint8Array(64), 0, 64);
  }
}
const sizes = [];
for (let r = 0; r < rounds; r++) {
  round();
  for (let i = 0; i < 3; i++) {
    globalThis.gc();
    await turn();
  }
  sizes.push(engine.x.memory.buffer.byteLength);
}
process.stdout.write(`${JSON.stringify(sizes)}\n`);
