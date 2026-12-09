// usage: node --expose-gc --import tsx unclosed-filehandle-rifty.mjs <dir>; rifty's fs over its memory store.
import { loadBuiltin } from '@riftydev/io';
import { ensureRuntimeJsBuiltinsRegistered } from '../../src/builtins/index.ts';
import { run } from './unclosed-filehandle-program.mjs';
ensureRuntimeJsBuiltinsRegistered();
const fs = loadBuiltin('fs');
fs.mkdirSync('/w', { recursive: true });
console.log(JSON.stringify(await run(fs, loadBuiltin('process'), '/w')));
