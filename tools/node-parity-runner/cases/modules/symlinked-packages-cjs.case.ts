import type { ParityCase } from '../../src/types.ts';

/**
 * CJS through a pnpm-shaped link layout (no `--preserve-symlinks`): a module is its real path —
 * `__filename`, `require.resolve`, cache keys — and its dependencies resolve from there.
 */
export default {
  setup: {
    files: {
      'store/dep@1/node_modules/dep/index.js':
        'exports.file = __filename; exports.dir = __dirname; exports.peer = require("peer"); exports.self = require("./index.js") === exports;',
      'store/dep@1/node_modules/dep/package.json': '{"name":"dep","main":"index.js"}',
      'store/peer@1/node_modules/peer/index.js':
        'exports.file = __filename; exports.loads = (globalThis.peerLoads = (globalThis.peerLoads || 0) + 1);',
      'store/peer@1/node_modules/peer/package.json': '{"name":"peer"}',
      'src/real-main.js': 'module.exports = { main: require.main === module, file: __filename };',
    },
    links: {
      'node_modules/dep': '../store/dep@1/node_modules/dep',
      'store/dep@1/node_modules/peer': '../../peer@1/node_modules/peer',
      alias: 'src',
    },
  },
  code: `const path=require('path');const rel=(p)=>path.relative(__dirname,p);
const dep=require('dep');
const out={file:rel(dep.file),dir:rel(dep.dir),peer:rel(dep.peer.file),self:dep.self};
out.resolve=rel(require.resolve('dep'));
out.twice=require('./node_modules/dep/index.js')===dep;
out.viaAlias=require('./alias/real-main.js')===require('./src/real-main.js');
out.alias=[rel(require('./alias/real-main.js').file),require('./alias/real-main.js').main];
out.peerDirect=require('./store/peer@1/node_modules/peer/index.js')===dep.peer;
out.loads=globalThis.peerLoads;
out.cacheKeys=Object.keys(require.cache).map(rel).filter((k)=>!k.startsWith('..')).sort();
console.log(JSON.stringify(out));`,
} satisfies ParityCase;
