import type { ParityCase } from '../../src/types.ts';

/** `symlink`/`readlink`/`lstat`/`Dirent` for file, directory, relative, absolute and dangling links. */
export default {
  cwd: '/project',
  code: `const process=require('process');const fs=require('fs');const {Buffer}=require('buffer');const path=require('path');
const err=(f)=>{try{return f()}catch(e){return [e.code,e.syscall,e.message.split(process.cwd()).join('<cwd>')].join('|')}};
const kind=(s)=>[s.isFile(),s.isDirectory(),s.isSymbolicLink(),(s.mode).toString(8),s.nlink];
fs.mkdirSync('d');fs.writeFileSync('d/f','hello');
fs.symlinkSync('d/f','rel-file');fs.symlinkSync('d','rel-dir','dir');
fs.symlinkSync(path.resolve('d/f'),'abs-file');fs.symlinkSync('missing','dangling');
fs.symlinkSync('../project/d','up-dir');
const out={};
for(const n of ['rel-file','rel-dir','abs-file','dangling','up-dir']){
 const l=fs.lstatSync(n);
 out[n]={lstat:kind(l),size:l.size===Buffer.byteLength(fs.readlinkSync(n)),link:path.relative(process.cwd(),path.resolve(fs.readlinkSync(n))),
  raw:path.isAbsolute(fs.readlinkSync(n)),stat:err(()=>kind(fs.statSync(n)))};
}
out.read=[fs.readFileSync('rel-file','utf8'),fs.readFileSync('abs-file','utf8'),fs.readFileSync('rel-dir/f','utf8')];
out.dirents=fs.readdirSync('.',{withFileTypes:true}).map((d)=>[d.name,d.isFile(),d.isDirectory(),d.isSymbolicLink()]);
out.exists=[fs.existsSync('dangling'),fs.existsSync('rel-dir/f')];
out.exist=err(()=>fs.symlinkSync('x','rel-file'));
out.readlinkFile=err(()=>fs.readlinkSync('d/f'));
out.readlinkMissing=err(()=>fs.readlinkSync('nope'));
out.buffer=fs.readlinkSync('rel-file','buffer').toString('hex');
out.through=err(()=>fs.symlinkSync('x','d/f/y'));
out.parentMissing=err(()=>fs.symlinkSync('x','nope/y'));
out.empty=err(()=>fs.symlinkSync('','e'));
out.lstatMissing=err(()=>fs.lstatSync('nope'));
out.lstatThrow=fs.lstatSync('nope',{throwIfNoEntry:false});
fs.symlink('d','cb-link',(e)=>{out.cb=[e,fs.readlinkSync('cb-link')];
 fs.promises.symlink('d/f','p-link').then(()=>fs.promises.readlink('p-link')).then((t)=>{out.promise=t;
  return fs.promises.lstat('p-link')}).then((s)=>{out.plstat=kind(s);
  fs.readlink('p-link',{encoding:'buffer'},(e,b)=>{out.cbBuf=Buffer.isBuffer(b);
   console.log(JSON.stringify(out));});});});`,
} satisfies ParityCase;
