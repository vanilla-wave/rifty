import type { ParityCase } from '../../src/types.ts';

/**
 * One path walk follows at most 40 links (Linux `MAXSYMLINKS`), a `..` after a link included: the
 * links before the `..` and those after it share the count. Sync, callback and promise forms.
 */
export default {
  cwd: '/project',
  code: `const fs=require('fs');
fs.mkdirSync('d');fs.writeFileSync('f','F');
const chain=(p,n,end)=>{for(let i=0;i<n;i++)fs.symlinkSync(i===n-1?end:p+(i+1),p+i);};
chain('x',20,'d');chain('y',21,'f');chain('a',20,'d');chain('b',20,'f');chain('c',40,'f');chain('e',41,'f');
const show=(r)=>r&&r.code?r.code:JSON.stringify(typeof r==='object'?r.size:r);
for(const p of ['x0/../y0','a0/../b0','c0','e0','x0/../c0','a0/../a0/../b0'])
 try{console.log('sync',p,show(fs.readFileSync(p,'utf8')),show(fs.statSync(p)))}catch(e){console.log('sync',p,e.code)}
fs.readFile('x0/../y0','utf8',(e,v)=>{console.log('cb x0/../y0',show(e||v));
 fs.promises.stat('x0/../y0').then(show,show).then((r)=>{console.log('promise x0/../y0',r);
  return fs.promises.readFile('a0/../b0','utf8').then(show,show);}).then((r)=>console.log('promise a0/../b0',r));});`,
} satisfies ParityCase;
