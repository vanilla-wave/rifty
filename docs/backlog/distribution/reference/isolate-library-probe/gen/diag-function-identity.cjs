// node diag-function-identity.cjs <out>: `Function` passed between two CommonJS modules (pdf-lib's
// `[Function]` type tags), beside the same checks inside one module; one line per check.
const fs = require('node:fs');
const path = require('node:path');
const dir = path.resolve(path.dirname(process.argv[2]));
const mod = (name, src) => {
  fs.writeFileSync(path.join(dir, name), src);
  return path.join(dir, name);
};
const tags = require(
  mod('tags.js', 'module.exports = { F: [Function], O: [Object], A: [Array] };'),
);
console.log('cross-module Function ===', tags.F[0] === Function);
console.log('cross-module Object ===', tags.O[0] === Object);
console.log('cross-module Array ===', tags.A[0] === Array);
console.log('same-module [Function][0] ===', [Function][0] === Function);
console.log('instanceof Function', (() => 1) instanceof Function);
try {
  console.log(
    'read globalThis.Function',
    require(mod('read.js', 'module.exports = Function === globalThis.Function;')),
  );
} catch (e) {
  console.log('read globalThis.Function', e?.name, String(e?.message).split(' (')[0]);
}
