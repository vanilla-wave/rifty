import type { ParityCase } from '../../src/types.ts';

/**
 * Generated: a path whose last component is `.` or `..` (bare, after a directory, with and without a
 * trailing `/`) for each call acting on a name — `rename` from and to, `rmdir`, `unlink`, `open(O_CREAT)`
 * (`writeFile`, `wx`), `mkdir`, `symlink`. Linux: `EBUSY` (rename), `EINVAL`/`ENOTEMPTY` (rmdir),
 * `EISDIR` (unlink, create), `EEXIST` (`wx`, mkdir, symlink); nothing changed. Each cell from inside a
 * fresh `w/c<n>` (holding `d/` and `f`): the result (or code|syscall) and the tree after.
 */
export default {
  cwd: '/project',
  code: `const P=require('process');const fs=require('fs');
const ROOT=fs.realpathSync('.');
const SHAPES=['.','./','..','../','d/.','d/./','d/..','d/../'];
const OPS={
 renameFrom:(p)=>fs.renameSync(p,'out'),renameTo:(p)=>fs.renameSync('f',p),renameDirTo:(p)=>fs.renameSync('d',p),
 rmdir:(p)=>fs.rmdirSync(p),unlink:(p)=>fs.unlinkSync(p),writeFile:(p)=>fs.writeFileSync(p,'W'),
 writeWx:(p)=>fs.writeFileSync(p,'W',{flag:'wx'}),mkdir:(p)=>fs.mkdirSync(p),symlink:(p)=>fs.symlinkSync('t',p),
};
const tree=(d)=>{const out=[];const walk=(p,n)=>{const s=fs.lstatSync(p);
 if(s.isSymbolicLink())out.push(n+'@'+fs.readlinkSync(p));
 else if(s.isDirectory()){out.push(n+'/');for(const c of fs.readdirSync(p).sort())walk(p+'/'+c,n+'/'+c);}
 else out.push(n+'='+fs.readFileSync(p,'utf8'));};walk(d,'.');return out.join(' ');};
fs.mkdirSync('w');let n=0;
for(const shape of SHAPES)for(const op of Object.keys(OPS)){
 const d=ROOT+'/w/c'+(n++);fs.mkdirSync(d+'/d',{recursive:true});fs.writeFileSync(d+'/f','F');let r;
 try{P.chdir(d);OPS[op](shape);r='ok';}catch(e){r=e.code+'|'+e.syscall;}finally{P.chdir(ROOT);}
 console.log(JSON.stringify(shape),op,'=>',r,'::',tree(ROOT+'/w'));
 fs.rmSync(ROOT+'/w',{recursive:true,force:true});fs.mkdirSync('w');
}`,
} satisfies ParityCase;
