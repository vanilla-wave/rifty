// usage: node run.cjs <program.cjs> — the program as main module under proto.cjs (one callback scope).
const { inScope } = require('./proto.cjs');
const path = require('node:path');
inScope(() => require(path.resolve(process.argv[2])))();
