// Declared: `watchFile`/`unwatchFile` of a value that is no path (a number, `null`, an object) and
// `fs.watch` of a missing path given as a plain `Uint8Array`. Node: `ERR_INVALID_ARG_TYPE` naming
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
 'watch Uint8Array':()=>fs.watch(new Uint8Array([97,98,115,101,110,116])),
})){try{f();console.log(k,'ok')}catch(e){console.log(k,e.code,'path' in e?JSON.stringify(e.path):'-')}}`,
};

describe('declared: watchFile/unwatchFile of a non-path, watch of a Uint8Array path in its error', () => {
  it('unwatchFile 123, watchFile null, unwatchFile {}, watch Uint8Array', async () => {
    const rows = (code: string, path: string) =>
      `unwatchFile 123 ${code} -\nwatchFile null ${code} -\nunwatchFile {} ${code} -\nwatch Uint8Array ENOENT ${path}\n`;
    expect(await runInNode(forms)).toBe(rows('ERR_INVALID_ARG_TYPE', '"97,98,115,101,110,116"'));
    expect(await runInRifty(forms)).toBe(rows('undefined', '"absent"'));
  }, 60_000);
});
