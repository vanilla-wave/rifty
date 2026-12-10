import type { ParityCase } from '../../src/types.ts';

/** `url.pathToFileURL` validates its argument as `"path"` (Node 24 `validateString`). */
export default {
  code: `const url=require('url');
for(const v of [Buffer.from('/x'),5,{},null,undefined])try{url.pathToFileURL(v)}catch(e){console.log(e.code,e.message)}`,
} satisfies ParityCase;
