import type { ParityCase } from '../../src/types.ts';

/** `throwIfNoEntry: false`: `stat` swallows `ENOENT` and `ENOTDIR`, `lstat` only `ENOENT` (Node 24); `rm` with `force` lstats first. */
export default {
  cwd: '/project',
  code: `const fs=require('fs');
fs.writeFileSync('f','F');fs.symlinkSync('f','L');
const t=(l,f)=>{try{const r=f();console.log(l,r===undefined?'undefined':typeof r==='object'?'stats':r)}catch(e){console.log(l,e.code,e.syscall)}};
for(const p of ['f/x','nope/x','L/','nope'])for(const m of ['statSync','lstatSync'])t(m+' '+p,()=>fs[m](p,{throwIfNoEntry:false}));
for(const p of ['f/x','L/','nope/x'])t('rm force '+p,()=>fs.rmSync(p,{force:true}));`,
} satisfies ParityCase;
