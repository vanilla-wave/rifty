// Many async one-shots in flight at once (backlog runtime-js/isolate-guest-no-thread-pool): every
// result's bytes, in call order, as one digest.
const zlib = require('node:zlib');
const { promisify } = require('node:util');
const { sha } = require('./lib.js');

const N = Number(process.argv[2]);
const gzip = promisify(zlib.gzip);
Promise.all(Array.from({ length: N }, (_, i) => gzip(`hello ${i}`))).then((all) =>
  console.log(N, sha(Buffer.concat(all))),
);
