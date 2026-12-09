import type { ParityCase } from '../../../../tools/node-parity-runner/src/types.ts';

/** A trailing `/` follows a final link and demands a directory (path_resolution(7)), for each call that takes a path. */
export default {
  cwd: '/project',
  code: `const fs=require('fs');
const err=(f)=>{try{const r=f();return r===undefined?'ok':r}catch(e){return e.code}};
const fresh=(d)=>{fs.mkdirSync(d);fs.writeFileSync(d+'/file','F');fs.mkdirSync(d+'/dir');fs.writeFileSync(d+'/dir/x','X');
 fs.symlinkSync('file',d+'/fl');fs.symlinkSync('dir',d+'/dl');fs.symlinkSync('nowhere',d+'/dang');};
const left=(d)=>fs.readdirSync(d).sort().join(',')+'|'+err(()=>fs.readdirSync(d+'/dir').sort().join(','));
const ops={
 stat:(p)=>fs.statSync(p).isDirectory(),lstat:(p)=>{const s=fs.lstatSync(p);return s.isSymbolicLink()?'link':s.isDirectory()?'dir':'file'},
 readlink:(p)=>fs.readlinkSync(p),realpath:(p)=>fs.realpathSync(p).split('/').pop(),readFile:(p)=>fs.readFileSync(p,'utf8'),
 readdir:(p)=>fs.readdirSync(p).join(','),exists:(p)=>fs.existsSync(p),access:(p)=>fs.accessSync(p),
 unlink:(p)=>fs.unlinkSync(p),rmdir:(p)=>fs.rmdirSync(p),rm:(p)=>fs.rmSync(p),rmR:(p)=>fs.rmSync(p,{recursive:true}),
 rename:(p)=>fs.renameSync(p,p.replace(/\\/?$/,'')+'.moved'),writeFile:(p)=>fs.writeFileSync(p,'W'),
 mkdir:(p)=>fs.mkdirSync(p),open:(p)=>fs.closeSync(fs.openSync(p,'r')),chmod:(p)=>fs.chmodSync(p,0o700),
 symlinkAt:(p)=>fs.symlinkSync('file',p),
};
const out=[];let n=0;
for(const [op,f] of Object.entries(ops))for(const name of ['file','dir','fl','dl','dang','none']){
 const d='t'+(n++);fresh(d);out.push([op,name,err(()=>f(d+'/'+name+'/')),left(d)].join(' '));}
console.log(out.join('\\n'));`,
} satisfies ParityCase;
