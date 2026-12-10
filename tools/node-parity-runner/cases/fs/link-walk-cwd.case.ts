import type { ParityCase } from '../../src/types.ts';

/**
 * `link-walk-matrix`'s sync ops on relative paths, the cwd reached through a link: `chdir` into
 * `L`, `m/L` (`m` → `.`) or `L/..` for the kinds that name a directory, then each op on a
 * relative shape (`..` is the physical parent of where the walk landed); then `chdir`'s own
 * answers through each link kind.
 *
 * Skipped cells (declared): `* * .. rmRf` — removing the tree that holds the cwd; rifty's cwd is a
 * path, not a held directory (`link-walk-cwd-declared.test.ts`,
 * backlog runtime-js/cwd-held-directory).
 */
export default {
  cwd: '/project',
  code: `const process=require('process');const fs=require('fs');const path=require('path');
const ROOT=fs.realpathSync('.');
const rel=(s)=>typeof s==='string'?s.split(ROOT+'/').join('').split(process.cwd()+'/').join(''):s;
const KINDS={
 file:(d)=>fs.symlinkSync('file',d+'/L'),
 dir:(d)=>fs.symlinkSync('real/sub',d+'/L'),
 chain:(d)=>{fs.symlinkSync('real/sub',d+'/L2');fs.symlinkSync('L2',d+'/L');},
 abs:(d)=>fs.symlinkSync(path.resolve(d,'real/sub'),d+'/L'),
 updot:(d)=>fs.symlinkSync('../'+path.basename(d)+'/real/sub',d+'/L'),
 dotdotTarget:(d)=>fs.symlinkSync('real/sub/../sub',d+'/L'),
 dangling:(d)=>fs.symlinkSync('ghost',d+'/L'),
 danglingDeep:(d)=>fs.symlinkSync('nowhere/x',d+'/L'),
 loop:(d)=>fs.symlinkSync('L',d+'/L'),
 missing:()=>{},
 realDir:(d)=>{fs.mkdirSync(d+'/L');fs.writeFileSync(d+'/L/g','G2');},
 realFile:(d)=>fs.writeFileSync(d+'/L','R'),
};
const fixture=(d,kind)=>{
 fs.mkdirSync(d+'/real/sub',{recursive:true});fs.writeFileSync(d+'/real/f','F');fs.writeFileSync(d+'/real/sub/g','G');
 fs.writeFileSync(d+'/file','T');fs.writeFileSync(d+'/pf','P');fs.mkdirSync(d+'/pd');fs.writeFileSync(d+'/pd/q','Q');
 fs.symlinkSync('.',d+'/m');KINDS[kind](d);
};
const tree=(d)=>{const out=[];const walk=(p,n)=>{const s=fs.lstatSync(p);const b=(s.mode&0o7777).toString(8);
 if(s.isSymbolicLink())out.push(n+'@'+rel(fs.readlinkSync(p)));
 else if(s.isDirectory()){out.push(n+'/'+b);for(const c of fs.readdirSync(p).sort())walk(p+'/'+c,n+'/'+c);}
 else out.push(n+'='+fs.readFileSync(p,'utf8')+':'+b);};
 if(!fs.existsSync(d))return 'GONE';for(const c of fs.readdirSync(d).sort())walk(d+'/'+c,c);return out.join(' ');};
const show=(v)=>{if(v===undefined)return 'ok';if(v&&typeof v==='object'){
 if(typeof v.isFile==='function')return (v.isSymbolicLink()?'l':v.isDirectory()?'d':v.isFile()?'f':'?')+(v.mode&0o7777).toString(8);
 if(Array.isArray(v))return '['+v.map(String).sort().join(',')+']';}
 if(Buffer.isBuffer(v))return 'buf:'+v.toString();return JSON.stringify(rel(v));};
const C=fs.constants;
const openClose=(p,f,m)=>{const fd=fs.openSync(p,f,m);const s=fs.fstatSync(fd);fs.closeSync(fd);return s;};
const OPS={
 stat:(p)=>fs.statSync(p),lstat:(p)=>fs.lstatSync(p),access:(p)=>fs.accessSync(p),exists:(p)=>fs.existsSync(p),
 readFile:(p)=>fs.readFileSync(p,'utf8'),readdir:(p)=>fs.readdirSync(p),
 readdirTypes:(p)=>fs.readdirSync(p,{withFileTypes:true}).map((e)=>e.name+':'+(e.isSymbolicLink()?'l':e.isDirectory()?'d':'f')),
 readlink:(p)=>fs.readlinkSync(p),realpath:(p)=>fs.realpathSync(p),realpathNative:(p)=>fs.realpathSync.native(p),
 writeFile:(p)=>fs.writeFileSync(p,'W'),writeWx:(p)=>fs.writeFileSync(p,'W',{flag:'wx'}),appendFile:(p)=>fs.appendFileSync(p,'A'),
 truncate:(p)=>fs.truncateSync(p,0),
 openR:(p)=>openClose(p,'r'),openW:(p)=>openClose(p,'w'),openWx:(p)=>openClose(p,'wx'),
 openNofollow:(p)=>openClose(p,C.O_RDONLY|C.O_NOFOLLOW),openDirNofollow:(p)=>openClose(p,C.O_RDONLY|C.O_DIRECTORY|C.O_NOFOLLOW),
 openCreat0600:(p)=>openClose(p,C.O_CREAT|C.O_WRONLY,0o600),
 mkdir:(p)=>fs.mkdirSync(p),mkdirP:(p)=>fs.mkdirSync(p,{recursive:true}),mkdir7777:(p)=>fs.mkdirSync(p,0o7777),
 rmdir:(p)=>fs.rmdirSync(p),unlink:(p)=>fs.unlinkSync(p),rm:(p)=>fs.rmSync(p),rmRf:(p)=>fs.rmSync(p,{recursive:true,force:true}),
 chmod:(p)=>fs.chmodSync(p,0o751),chmod7777:(p)=>fs.chmodSync(p,0o7777),
 utimes:(p)=>{fs.utimesSync(p,1,2);return fs.statSync(p).mtimeMs;},lutimes:(p)=>{fs.lutimesSync(p,1,2);return fs.lstatSync(p).mtimeMs;},
 symlinkAt:(p)=>fs.symlinkSync('pf',p),
 renameFrom:(p,d)=>fs.renameSync(p,d+'/out'),renameTo:(p,d)=>fs.renameSync(d+'/pf',p),renameDirTo:(p,d)=>fs.renameSync(d+'/pd',p),renameOntoL:(p,d)=>fs.renameSync(p,d+'/L'),
 copyFrom:(p,d)=>fs.copyFileSync(p,d+'/out'),copyTo:(p,d)=>fs.copyFileSync(d+'/pf',p),copyToExcl:(p,d)=>fs.copyFileSync(d+'/pf',p,C.COPYFILE_EXCL),
 cpFrom:(p,d)=>fs.cpSync(p,d+'/out',{recursive:true}),cpTo:(p,d)=>fs.cpSync(d+'/pd',p,{recursive:true}),
 cpFromDeref:(p,d)=>fs.cpSync(p,d+'/out',{recursive:true,dereference:true}),
};
const CWDS=['L','m/L','L/..'];
const SHAPES=['g','..','../f','new/..','../sub/g/','../../file'];
const lines=[];let n=0;
for(const kind of ['dir','chain','updot','dotdotTarget'])for(const at of CWDS)for(const shape of SHAPES)for(const op of Object.keys(OPS)){
 if(shape==='..'&&op==='rmRf')continue;
 const d='c'+(n++);fs.mkdirSync(d);fixture(d,kind);
 const D=ROOT+'/'+d;let r;
 try{process.chdir(D+'/'+at);r=rel(process.cwd()).split(d+'/').join('')+' ';
  try{r+=show(OPS[op](shape,D));}catch(e){r+=[e.code,e.syscall,rel(e.path),rel(e.dest)].map((x)=>x===undefined?'':String(x).split(d+'/').join('')).join('|');}
 }finally{process.chdir(ROOT);}
 lines.push(kind+' '+at+' '+shape+' '+op+' => '+r+' :: '+tree(d));
 fs.rmSync(d,{recursive:true,force:true});
}
// chdir itself: where it lands (physical), or its error (path: the cwd, dest: as given).
for(const kind of ['dir','file','dangling','loop','missing'])for(const at of ['L','L/','L/g','L/..','']){
 const d='c'+(n++);fs.mkdirSync(d);fixture(d,kind);let r;
 try{process.chdir(d);process.chdir(at);r=rel(process.cwd()).split(d+'/').join('');}
 catch(e){r=[e.code,e.syscall,rel(e.path),rel(e.dest)].map((x)=>x===undefined?'':String(x).split(d+'/').join('')).join('|');}
 finally{process.chdir(ROOT);}
 lines.push('chdir '+kind+' '+JSON.stringify(at)+' => '+r);
 fs.rmSync(d,{recursive:true,force:true});
}
console.log(lines.join('\\n'));`,
} satisfies ParityCase;
