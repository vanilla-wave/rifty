/**
 * `node main.mjs` programs over the module loader's named gaps, shared by the isolate
 * (`packages/isolate-host/tests/esm-files-rows.ts`) and the browser hosts
 * (`tests/browser-unit/fixtures/node-file-programs.ts`), pinned on each against live Node v24.16.0.
 * The message is cut before its ` (` detail.
 */

/** `import()` of a `.wasm` file: Node 24.16.0 gives a WebAssembly module namespace + ExperimentalWarning. */
export const WASM_IMPORT_FILES: Readonly<Record<string, string>> = {
  'main.mjs': `try { const m = await import('./a.wasm'); console.log(Object.keys(m).join()) } catch (e) { console.log(e.name, e.message.split(' (')[0]) }`,
  'a.wasm': '\0asm\x01\0\0\0',
};

/** `module.register` of an empty hooks file: Node runs it (returns `undefined`). */
export const MODULE_REGISTER_FILES: Readonly<Record<string, string>> = {
  'main.mjs': `import { register } from 'node:module'; try { register('./h.mjs', import.meta.url); console.log('registered') } catch (e) { console.log(e.name, e.message.split(' (')[0]) }`,
  'h.mjs': '',
};

/** A query in a `file:` URL import: Node loads a second instance, rifty drops the query (one instance). */
export const URL_INSTANCE_FILES: Readonly<Record<string, string>> = {
  'main.mjs': `try { const a = await import(new URL('./m.mjs?a', import.meta.url)); const b = await import(new URL('./m.mjs?b', import.meta.url)); console.log(a === b, globalThis.n) } catch (e) { console.log(e.name, e.feature) }`,
  'm.mjs': 'globalThis.n = (globalThis.n || 0) + 1;',
};
