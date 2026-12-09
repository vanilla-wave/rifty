import fs from 'node:fs';
import { run } from './unclosed-filehandle-program.mjs';
console.log(JSON.stringify(await run(fs, process, process.argv[2])));
