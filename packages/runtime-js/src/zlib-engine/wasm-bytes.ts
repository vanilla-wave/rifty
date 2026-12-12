/**
 * ADR-0573: the committed zlib.wasm (generated/, sha256 in generated/sources.json) as bytes, and as
 * one module compiled per realm at its first use — shared by the zlib handle and the isolate guest's
 * URL engine, which inflates ada.wasm with it (ADR-0590). Intrinsics captured at load: the URL
 * engine's path reads nothing a guest replaces (`tools/checks/primordials-only.mjs`).
 */
import { ZLIB_WASM_BASE64 } from './generated/zlib-wasm.js';

const apply = Reflect.apply;
const charCodeAt = String.prototype.charCodeAt;
const Uint8ArrayCtor = Uint8Array;
let ModuleCtor: typeof WebAssembly.Module | undefined =
  typeof WebAssembly !== 'undefined' ? WebAssembly.Module : undefined;

/** Capture `WebAssembly.Module` before guest code (needed after V8 snapshot restore where WebAssembly is absent during snapshot creation). */
export function captureZlibWebAssembly(): void {
  if (ModuleCtor === undefined && typeof WebAssembly !== 'undefined') {
    ModuleCtor = WebAssembly.Module;
  }
}
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
/** Each base64 character's six bits, by char code. */
const SIXTETS = new Uint8ArrayCtor(128);
for (let i = 0; i < 64; i++) SIXTETS[apply(charCodeAt, ALPHABET, [i]) as number] = i;

const code = (text: string, at: number): number => apply(charCodeAt, text, [at]) as number;
const sixtet = (text: string, at: number): number => SIXTETS[code(text, at)] as number;

/** Padded standard base64 (a generated literal: no validation) as bytes. */
export function decodeBase64(text: string): Uint8Array<ArrayBuffer> {
  let n = (text.length / 4) * 3;
  if (code(text, text.length - 1) === 0x3d) n--;
  if (code(text, text.length - 2) === 0x3d) n--;
  const out = new Uint8ArrayCtor(n);
  let o = 0;
  for (let i = 0; i < text.length; i += 4) {
    const v =
      (sixtet(text, i) << 18) |
      (sixtet(text, i + 1) << 12) |
      (sixtet(text, i + 2) << 6) |
      sixtet(text, i + 3);
    out[o++] = v >>> 16;
    if (o < n) out[o++] = (v >>> 8) & 0xff;
    if (o < n) out[o++] = v & 0xff;
  }
  return out;
}

export function zlibWasmBytes(): Uint8Array<ArrayBuffer> {
  return decodeBase64(ZLIB_WASM_BASE64);
}

let compiled: WebAssembly.Module | undefined;
/** zlib.wasm compiled once in this realm, at the first call. A failure throws and caches nothing. */
export function zlibModule(): WebAssembly.Module {
  if (compiled === undefined) {
    if (ModuleCtor === undefined) captureZlibWebAssembly();
    compiled = new (ModuleCtor as typeof WebAssembly.Module)(zlibWasmBytes());
  }
  return compiled;
}
