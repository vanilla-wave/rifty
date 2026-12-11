// Declared: a directory (named through a link: `link-walk-async-{dir,chain}`'s skipped `openAsBlob`
// cells) opens in Node — its Blob's read rejects `NotReadableError`; rifty's eager read rejects the
// open (backlog runtime-js/fs-open-as-blob-eager-read).
// Pinned both ways: Node's lines as measured, rifty's as they are — either changing reds the row.
import { describe, expect, it } from 'vitest';
import { runInNode } from '../../src/run-in-node.ts';
import { runInRifty } from '../../src/run-in-rifty.ts';
import type { ParityCase } from '../../src/types.ts';

const directoryBlob: ParityCase = {
  cwd: '/project',
  code: `const fs=require('fs');
fs.mkdirSync('real/sub',{recursive:true});fs.writeFileSync('real/sub/g','G');
fs.symlinkSync('real/sub','dir');fs.symlinkSync('real/sub','L2');fs.symlinkSync('L2','chain');
const why=(e)=>e.constructor.name+'|'+e.name+'|'+e.code;
(async()=>{for(const kind of ['dir','chain'])for(const shape of ['','/','/..','/.']){
 const p=kind+shape;let line;
 try{const b=await fs.openAsBlob(p);
  try{line='open ok, read '+JSON.stringify(await b.text());}catch(e){line='open ok, read rejects '+why(e);}}
 catch(e){line='open rejects '+why(e);}
 console.log(p,line);}})();`,
};

const cells = ['dir', 'dir/', 'dir/..', 'dir/.', 'chain', 'chain/', 'chain/..', 'chain/.'];

describe('declared: fs.openAsBlob of a directory opens in Node, is refused at the open by rifty', () => {
  it('a directory through a link and a chain of links, × L, L/, L/.., L/.', async () => {
    expect(await runInNode(directoryBlob)).toBe(
      `${cells.map((p) => `${p} open ok, read rejects DOMException|NotReadableError|0`).join('\n')}\n`,
    );
    expect(await runInRifty(directoryBlob)).toBe(
      `${cells.map((p) => `${p} open rejects Error|Error|ERR_INVALID_ARG_VALUE`).join('\n')}\n`,
    );
  }, 30_000);
});
