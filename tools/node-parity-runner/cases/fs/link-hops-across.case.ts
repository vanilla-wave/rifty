import type { ParityCase } from '../../src/types.ts';

/**
 * Generated: one path walk follows at most 40 links (Linux `MAXSYMLINKS`), counted across its
 * components — `pN` a chain of N links to `D`, `D/qM` one of M to `D/E` — and within one chain
 * (`c40`, `c41`). Each op on a fresh fixture: the result (or code|syscall) and the tree's names.
 */
export default {
  cwd: '/project',
  code: `const fs=require('fs');
const chain=(dir,name,n,to)=>{for(let i=0;i<n;i++)fs.symlinkSync(i===n-1?to:name+'_'+(i+1),dir+(i?name+'_'+i:name));};
const fixture=(d)=>{fs.mkdirSync(d+'/D/E',{recursive:true});fs.writeFileSync(d+'/D/E/g','G');
 for(const n of [20,21])chain(d+'/','p'+n,n,'D');chain(d+'/D/','q20',20,'E');chain(d+'/D/','q21',21,'E');
 chain(d+'/','c40',40,'D/E/g');chain(d+'/','c41',41,'D/E/g');};
const SHAPES=['p20/q20','p20/q21','p21/q20','p20/q20/g','p20/q21/g','p21/q20/g','p20/q20/new','p20/q21/new',
 'p20/q20/','p20/q21/','p20/q20/.','p20/q21/.','c40','c41','c40/','c41/'];
const show=(v)=>{if(v===undefined)return 'ok';if(v&&typeof v==='object'){
 if(typeof v.isFile==='function')return v.isSymbolicLink()?'l':v.isDirectory()?'d':'f';
 if(Array.isArray(v))return '['+v.map(String).sort().join(',')+']';}
 if(Buffer.isBuffer(v))return 'buf:'+v.toString();return JSON.stringify(v);};
const OPS={
 stat:(p)=>fs.statSync(p),lstat:(p)=>fs.lstatSync(p),exists:(p)=>fs.existsSync(p),readFile:(p)=>fs.readFileSync(p,'utf8'),
 readdir:(p)=>fs.readdirSync(p),realpath:(p,d)=>fs.realpathSync(p).slice(fs.realpathSync(d).length),
 realpathNative:(p,d)=>fs.realpathSync.native(p).slice(fs.realpathSync(d).length),readlink:(p)=>fs.readlinkSync(p),
 writeFile:(p)=>fs.writeFileSync(p,'W'),openWx:(p)=>fs.closeSync(fs.openSync(p,'wx')),mkdir:(p)=>fs.mkdirSync(p),
 mkdirP:(p,d)=>(fs.mkdirSync(p,{recursive:true})||'').slice(fs.realpathSync(d).length),unlink:(p)=>fs.unlinkSync(p),rmdir:(p)=>fs.rmdirSync(p),
 rm:(p)=>fs.rmSync(p,{recursive:true}),chmod:(p)=>fs.chmodSync(p,0o700),symlink:(p)=>fs.symlinkSync('x',p),
 renameFrom:(p,d)=>fs.renameSync(p,d+'/out'),copyTo:(p,d)=>fs.copyFileSync(d+'/D/E/g',p),
};
const names=(d)=>{const out=[];const walk=(p,n)=>{for(const c of fs.readdirSync(p).sort()){const s=fs.lstatSync(p+'/'+c);
 if(s.isDirectory())walk(p+'/'+c,n+c+'/');else if(!s.isSymbolicLink()||!/_|^[pqc][0-9]+$/.test(c))out.push(n+c);}};walk(d,'');return out.join(' ');};
const lines=[];let n=0;
for(const shape of SHAPES)for(const op of Object.keys(OPS)){
 const d=fs.realpathSync('.')+'/h'+(n++);fs.mkdirSync(d);fixture(d);let r;
 try{r=show(OPS[op](d+'/'+shape,d));}catch(e){r=e.code+'|'+e.syscall;}
 lines.push(shape+' '+op+' => '+r+' :: '+names(d));fs.rmSync(d,{recursive:true,force:true});
}
console.log(lines.join('\\n'));`,
} satisfies ParityCase;
