import type { ParityCase } from '../../src/types.ts';

/** ESM through linked packages: `import.meta.url` is the real path, one instance per real file, deps from the real place. */
export default {
  kind: 'esm',
  setup: {
    files: {
      'store/dep@1/node_modules/dep/index.mjs':
        'import peer from "peer"; export const url = import.meta.url; export const peerUrl = peer.url; export const filename = import.meta.filename;',
      'store/dep@1/node_modules/dep/package.json': '{"name":"dep","exports":"./index.mjs"}',
      'store/peer@1/node_modules/peer/index.mjs': 'export default { url: import.meta.url };',
      'store/peer@1/node_modules/peer/package.json': '{"name":"peer","exports":"./index.mjs"}',
      'store/cjs@1/node_modules/cjs/index.js': 'module.exports = { file: __filename };',
      'store/cjs@1/node_modules/cjs/package.json': '{"name":"cjs"}',
    },
    links: {
      'node_modules/dep': '../store/dep@1/node_modules/dep',
      'node_modules/cjs': '../store/cjs@1/node_modules/cjs',
      'store/dep@1/node_modules/peer': '../../peer@1/node_modules/peer',
    },
  },
  code: `import path from 'node:path';import { fileURLToPath } from 'node:url';
const root=path.dirname(fileURLToPath(import.meta.url));const rel=(p)=>path.relative(root,p);
const a=await import('dep');
const b=await import('./store/dep@1/node_modules/dep/index.mjs');
const c=await import('cjs');
const d=await import('./node_modules/dep/index.mjs');
console.log(JSON.stringify({url:rel(fileURLToPath(a.url)),peer:rel(fileURLToPath(a.peerUrl)),filename:rel(a.filename),
 same:a===b&&a===d,cjs:rel(c.default.file),resolved:rel(fileURLToPath(import.meta.resolve('dep')))}));`,
} satisfies ParityCase;
