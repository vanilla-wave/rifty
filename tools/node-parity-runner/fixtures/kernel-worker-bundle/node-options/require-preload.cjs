// `NODE_OPTIONS=--require <this>` (a debugger's bootloader has this shape): logs the thread it ran in.
const { appendFileSync } = require('node:fs');
appendFileSync(process.env.RIFTY_PRELOAD_LOG, `require\t${require('./thread-kind.cjs')}\n`);
