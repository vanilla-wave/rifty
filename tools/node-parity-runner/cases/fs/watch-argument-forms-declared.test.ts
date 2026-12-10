// Declared: `watchFile`/`unwatchFile` of a value that is no path (a number, `null`, an object) and
// `fs.watch` of a missing path given as a plain `Uint8Array`; `watchFile(5)` with no listener
// (Node checks the path first, rifty the listener). Node: `ERR_INVALID_ARG_TYPE` naming
// `"path"`; the watch error's `path` is the array as `String()` shows it. rifty's `pathToString`
// (`fs-path-like.ts`): a TypeError with no code; the watch error names the bytes' text. Same on
// main: the members' own argument checks (backlog vfs/one-path-walk-for-consumers «Argument
// checks»). Pinned both ways: either changing reds the row.
import { describe, expect, it } from 'vitest';
import { runInNode } from '../../src/run-in-node.ts';
import { runInRifty } from '../../src/run-in-rifty.ts';
import type { ParityCase } from '../../src/types.ts';

const forms: ParityCase = {
  cwd: '/project',
  code: `const fs=require('node:fs');
for(const [k,f] of Object.entries({
 'unwatchFile 123':()=>fs.unwatchFile(123),
 'watchFile null':()=>fs.watchFile(null,{persistent:false},()=>{}),
 'unwatchFile {}':()=>fs.unwatchFile({}),
 'watchFile 5, no listener':()=>fs.watchFile(5),
 'watch Uint8Array':()=>fs.watch(new Uint8Array([97,98,115,101,110,116])),
})){try{f();console.log(k,'ok')}catch(e){console.log(k,e.code,'path' in e?JSON.stringify(e.path):'-',e.message.includes('listener')?'listener':'path')}}`,
};

describe('declared: watchFile/unwatchFile of a non-path, watch of a Uint8Array path in its error', () => {
  it('unwatchFile 123, watchFile null, unwatchFile {}, watchFile 5 with no listener, watch Uint8Array', async () => {
    const rows = (code: string, noListener: string, path: string) =>
      [
        `unwatchFile 123 ${code} - path`,
        `watchFile null ${code} - path`,
        `unwatchFile {} ${code} - path`,
        `watchFile 5, no listener ${noListener}`,
        `watch Uint8Array ENOENT ${path} path`,
        '',
      ].join('\n');
    expect(await runInNode(forms)).toBe(
      rows('ERR_INVALID_ARG_TYPE', 'ERR_INVALID_ARG_TYPE - path', '"97,98,115,101,110,116"'),
    );
    expect(await runInRifty(forms)).toBe(
      rows('undefined', 'ERR_INVALID_ARG_TYPE - listener', '"absent"'),
    );
  }, 60_000);
});
