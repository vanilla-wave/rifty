import type { ParityCase } from '../../src/types.ts';

/** `realpath` (JS and `.native`; sync, callback, promise) through link chains, `..` and missing parts. */
export default {
  cwd: '/project',
  code: `const process=require('process');const fs=require('fs');const {Buffer}=require('buffer');const path=require('path');
const rel=(p)=>path.relative(process.cwd(),p)||'.';
const err=(f)=>{try{return rel(f())}catch(e){return [e.code,e.syscall,e.message.split(process.cwd()).join('<cwd>')].join('|')}};
fs.mkdirSync('a/b/c',{recursive:true});fs.writeFileSync('a/b/c/f','x');
fs.symlinkSync('a/b','lb');fs.symlinkSync('lb/c','lc');fs.symlinkSync(path.resolve('a'),'abs');
fs.symlinkSync('../../lb','a/b/up');fs.symlinkSync('gone','dang');fs.symlinkSync('lp2','lp1');fs.symlinkSync('lp1','lp2');
const out={};
for(const fn of [['js',fs.realpathSync],['native',fs.realpathSync.native]]){
 const rp=fn[1];
 out[fn[0]]=['lb','lc/f','abs/b/c','a/b/up/c/f','lb/../a','lc/..','.','a/./b//c/','dang','missing/x','lp1','a/b/c/f/x','lc/f/'].map((p)=>err(()=>rp(p)));
}
out.buffer=Buffer.isBuffer(fs.realpathSync('lb',{encoding:'buffer'}));
fs.realpath('lc',(e,r)=>{out.cb=rel(r);
 fs.realpath.native('lc',(e2,r2)=>{out.cbn=rel(r2);
  fs.promises.realpath('lc/f').then((r3)=>{out.promise=rel(r3);
   return fs.promises.realpath('dang')}).catch((e)=>{out.pdang=[e.code,e.syscall];
   console.log(JSON.stringify(out));});});});`,
} satisfies ParityCase;
