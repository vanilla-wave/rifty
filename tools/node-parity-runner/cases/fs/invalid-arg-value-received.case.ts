import type { ParityCase } from '../../src/types.ts';

/**
 * `ERR_INVALID_ARG_VALUE`'s "Received": `util.inspect` of the value, cut at 128 characters.
 * Not here, rifty's `util.inspect` differing: an anonymous function, a string past 120 characters
 * (backlog runtime-js/inspect-default-format-gaps), nesting past depth 2 or a value past
 * `breakLength` (runtime-js/util-surface-completions).
 */
export default {
  code: `const fs=require('fs');
for(const v of ['x',1,-0,{a:1},[1],Symbol('s'),function named(){},12345678901234567890n,'a'.repeat(100),"it's",new Map([[1,2]]),{a:{b:1}},true,Symbol('s'.repeat(150))])
 try{fs.symlinkSync('a','b',v);}catch(e){console.log(e.code,e.message);}`,
} satisfies ParityCase;
