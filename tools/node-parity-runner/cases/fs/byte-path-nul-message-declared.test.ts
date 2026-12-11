// Declared: a path given as bytes with a NUL. Node's `nullCheck` shows the bytes as `inspect` does
// (`<Buffer 66 00 78>`, `Uint8Array(3) [ 102, 0, 120 ]`); rifty's `pathToString` (`fs-path-like.ts`)
// shows their UTF-8 text (`'f\x00x'`). Same code (`ERR_INVALID_ARG_VALUE`), same on main, every
// member taking a path. Pinned both ways: either changing reds the row.
import { describe, expect, it } from 'vitest';
import { runInNode } from '../../src/run-in-node.ts';
import { runInRifty } from '../../src/run-in-rifty.ts';
import type { ParityCase } from '../../src/types.ts';

const nulBytes: ParityCase = {
  cwd: '/project',
  code: `const fs=require('node:fs');
for(const [k,f] of Object.entries({
 'readFileSync Buffer':()=>fs.readFileSync(Buffer.from([102,0,120])),
 'statSync Uint8Array':()=>fs.statSync(new Uint8Array([102,0,120])),
 'watchFile Buffer':()=>fs.watchFile(Buffer.from([102,0,120]),{persistent:false},()=>{}),
 'unwatchFile Uint8Array':()=>fs.unwatchFile(new Uint8Array([102,0,120])),
})){try{f();console.log(k,'ok')}catch(e){console.log(k,e.code,e.message.split('Received ')[1])}}`,
};

describe('declared: the bytes of a NUL-bearing byte path in the error message', () => {
  it('readFileSync, statSync, watchFile, unwatchFile', async () => {
    const rows = (buffer: string, uint8: string) =>
      [
        `readFileSync Buffer ERR_INVALID_ARG_VALUE ${buffer}`,
        `statSync Uint8Array ERR_INVALID_ARG_VALUE ${uint8}`,
        `watchFile Buffer ERR_INVALID_ARG_VALUE ${buffer}`,
        `unwatchFile Uint8Array ERR_INVALID_ARG_VALUE ${uint8}`,
        '',
      ].join('\n');
    expect(await runInNode(nulBytes)).toBe(
      rows('<Buffer 66 00 78>', 'Uint8Array(3) [ 102, 0, 120 ]'),
    );
    expect(await runInRifty(nulBytes)).toBe(rows("'f\\x00x'", "'f\\x00x'"));
  }, 60_000);
});
