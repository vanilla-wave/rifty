import type { ParityCase } from '../../src/types.ts';

/** A system error's own keys in Node's order (`errno, code, syscall, path, dest`): what `Object.keys`, `JSON.stringify` and a spread see. */
export default {
  cwd: '/project',
  code: `const fs=require('fs');const process=require('process');
const keys=(f)=>{try{f();return 'ok';}catch(e){return Object.keys(e).join(',')+' '+JSON.stringify(e);}};
fs.writeFileSync('f','');
console.log('stat',keys(()=>fs.statSync('nope')));
console.log('rename',keys(()=>fs.renameSync('nope','x')));
console.log('open',keys(()=>fs.openSync('nope')));
console.log('mkdir -p',keys(()=>fs.mkdirSync('f/x',{recursive:true})));
console.log('readdir',keys(()=>fs.readdirSync('nope')));
try{process.chdir('nope');}catch(e){console.log('chdir',Object.keys(e).join(','));}
fs.stat('nope',(e)=>{console.log('cb stat',Object.keys(e).join(','));
 fs.promises.stat('nope').catch((e)=>console.log('promise stat',Object.keys(e).join(',')));});`,
} satisfies ParityCase;
