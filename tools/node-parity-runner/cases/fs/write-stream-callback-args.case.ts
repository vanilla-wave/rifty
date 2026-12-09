import type { ParityCase } from '../../src/types.ts';

/** A WriteStream's `write`/`end` callbacks: `null` on success (Node's `onwrite`/`finish`), the error on failure. */
export default {
  cwd: '/project',
  code: `const fs=require('fs');
const k=(a)=>a.length+':'+a.map((x)=>x===null?'null':x===undefined?'undefined':x.code??typeof x).join(',');
const s=fs.createWriteStream('w');
s.write('a',(...a)=>console.log('write cb',k(a)));
s.end('b',(...a)=>{console.log('end cb',k(a));
 const t=fs.createWriteStream('w',{flags:'a'});
 t.end((...a)=>{console.log('chunkless end cb',k(a));
  const u=fs.createWriteStream('nodir/w');u.on('error',()=>{});
  u.end('x',(...a)=>console.log('end cb on error',k(a)));});});`,
} satisfies ParityCase;
