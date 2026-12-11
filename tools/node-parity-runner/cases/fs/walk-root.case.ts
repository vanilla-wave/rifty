import type { ParityCase } from '../../src/types.ts';

/**
 * The root as a path: `/`, `/.`, `/..`, `//`, `/../..`, a relative `..` climbing past it; and a
 * link whose body is `/`.
 * Calls whose Linux answer is the same on any root and changes nothing (no write to `/` succeeds
 * there for a user; ops that could are left out). Result, or code|syscall.
 */
export default {
  cwd: '/project',
  code: `const fs=require('fs');
const depth=fs.realpathSync('.').split('/').length-1;
const up=Array(depth+2).fill('..').join('/');
const SHAPES=['/','/.','/..','//','/../..','/./','/../',up,up+'/'];
const show=(v)=>{if(v===undefined)return 'ok';if(v&&typeof v==='object'&&typeof v.isFile==='function')
 return v.isSymbolicLink()?'l':v.isDirectory()?'d':'f';return JSON.stringify(v);};
const OPS={
 stat:(p)=>fs.statSync(p),lstat:(p)=>fs.lstatSync(p),exists:(p)=>fs.existsSync(p),access:(p)=>fs.accessSync(p),
 realpath:(p)=>fs.realpathSync(p),realpathNative:(p)=>fs.realpathSync.native(p),readlink:(p)=>fs.readlinkSync(p),
 readFile:(p)=>fs.readFileSync(p),openR:(p)=>{const fd=fs.openSync(p,'r');const s=fs.fstatSync(fd);fs.closeSync(fd);return s;},
 openW:(p)=>fs.openSync(p,'w'),writeFile:(p)=>fs.writeFileSync(p,'W'),openWx:(p)=>fs.openSync(p,'wx'),
 mkdir:(p)=>fs.mkdirSync(p),mkdirP:(p)=>fs.mkdirSync(p,{recursive:true}),unlink:(p)=>fs.unlinkSync(p),
 rmdir:(p)=>fs.rmdirSync(p),symlink:(p)=>fs.symlinkSync('x',p),
};
for(const shape of SHAPES)for(const op of Object.keys(OPS)){
 let r;try{r=show(OPS[op](shape));}catch(e){r=e.code+'|'+e.syscall;}
 console.log(JSON.stringify(shape.startsWith('..')?'<up>'+shape.slice(up.length):shape),op,'=>',r);
}
// A link whose body is the root (\`R -> /\`), made fresh for each call: the walk ends at the root.
for(const shape of ['R','R/','R/.'])for(const op of Object.keys(OPS)){
 fs.rmSync('R',{force:true});fs.symlinkSync('/','R');let r;try{r=show(OPS[op](shape));}catch(e){r=e.code+'|'+e.syscall;}
 console.log(JSON.stringify(shape),op,'=>',r);
}
fs.rmSync('R',{force:true});`,
} satisfies ParityCase;
