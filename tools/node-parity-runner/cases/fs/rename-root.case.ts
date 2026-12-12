import type { ParityCase } from '../../src/types.ts';

/**
 * `rename(2)` with the root as either operand (`/`, `/.`, `/..`, `//`): `EBUSY` (a mount point;
 * vfs `rename`), nothing moved.
 */
export default {
  cwd: '/project',
  code: `const fs=require('fs');fs.writeFileSync('file','f');
for(const r of ['/','/.','/..','//'])for(const [a,b] of [[r,'out'],['file',r]]){
 let out;try{fs.renameSync(a,b);out='ok';}catch(e){out=e.code+'|'+e.syscall;}console.log(a,b,out);}
console.log(fs.readdirSync('.').sort().join(','));`,
} satisfies ParityCase;
