import type { ParityCase } from '../../src/types.ts';

/**
 * The async forms of `link-walk-matrix`'s ops: callback and `fs.promises`, on a sample of its
 * cells (six kinds × seven shapes, every op, `rmdir` with the deprecated `recursive` too), each cell
 * on a fresh fixture, plus the streams
 * (`createReadStream`/`createWriteStream`). `exists`, `realpath.native` and the streams have no
 * promise form: callback only. One case per kind (`link-walk-async-*`):
 * the runner's 1 s drain cap holds a case's whole async run.
 *
 * Skipped cells:
 * - no Node oracle: `loop * cpTo`, `loop * cpFileTo`, as in the sync case;
 * - declared: `openAsBlob` of a directory (`dir`/`chain` × `L`, `L/`, `L/..`, `L/.`): Node opens it,
 *   rifty refuses the open — `open-as-blob-directory-declared.test.ts`.
 */
export const linkWalkAsync = (kind: string): ParityCase => ({
  cwd: '/project',
  // DEP0147 (`rmdirRec`; its rows: `rmdir-recursive-warning-*`) off for the run: on `require('process')`,
  // the object rifty's shared harness warns on (not the guest's `process`) — else in the compared output.
  code: `const P=require('process');const quiet=P.noDeprecation;P.noDeprecation=true;
const fs=require('fs');const path=require('path');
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
const SHAPES=['L','L/','L/g','L/..','L/new/..','m/L/g','L/.'];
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
const SAMPLE=[${JSON.stringify(kind)}];
const C=fs.constants;
const FORMS={
 cb:(name,...a)=>new Promise((res,rej)=>name.split('.').reduce((o,k)=>o[k],fs)(...a,(e,v)=>e?rej(e):res(v))),
 pr:(name,...a)=>name.split('.').reduce((o,k)=>o[k],fs.promises)(...a),
};
const openClose=async(form,p,f,m)=>{const call=FORMS[form];
 if(form==='pr'){const fh=await fs.promises.open(p,f,m);try{return await fh.stat();}finally{await fh.close();}}
 const fd=await call('open',p,f,m);try{return await call('fstat',fd);}finally{await call('close',fd);}};
const written=(p,o)=>new Promise((res,rej)=>{const s=fs.createWriteStream(p,o);s.on('error',rej);s.on('finish',()=>res());s.end('S');});
const OPS={
 stat:(c,p)=>c('stat',p),lstat:(c,p)=>c('lstat',p),access:(c,p)=>c('access',p),
 exists:(c,p,d,form)=>form==='cb'?new Promise((res)=>fs.exists(p,res)):null,
 readFile:(c,p)=>c('readFile',p,'utf8'),readdir:(c,p)=>c('readdir',p),
 readdirTypes:async(c,p)=>(await c('readdir',p,{withFileTypes:true})).map((e)=>e.name+':'+(e.isSymbolicLink()?'l':e.isDirectory()?'d':'f')),
 readdirRec:(c,p)=>c('readdir',p,{recursive:true}),
 readdirRecTypes:async(c,p,d)=>(await c('readdir',p,{recursive:true,withFileTypes:true})).map((e)=>(e.parentPath+'/'+e.name).split(d+'/').join('')+':'+(e.isSymbolicLink()?'l':e.isDirectory()?'d':'f')),
 readlink:(c,p)=>c('readlink',p),realpath:(c,p)=>c('realpath',p),
 realpathNative:(c,p,d,form)=>form==='cb'?c('realpath.native',p):null,
 writeFile:(c,p)=>c('writeFile',p,'W'),writeWx:(c,p)=>c('writeFile',p,'W',{flag:'wx'}),appendFile:(c,p)=>c('appendFile',p,'A'),
 truncate:(c,p)=>c('truncate',p,0),
 openR:(c,p,d,form)=>openClose(form,p,'r'),openW:(c,p,d,form)=>openClose(form,p,'w'),openWx:(c,p,d,form)=>openClose(form,p,'wx'),
 openNofollow:(c,p,d,form)=>openClose(form,p,C.O_RDONLY|C.O_NOFOLLOW),
 openDirNofollow:(c,p,d,form)=>openClose(form,p,C.O_RDONLY|C.O_DIRECTORY|C.O_NOFOLLOW),
 openCreat0600:(c,p,d,form)=>openClose(form,p,C.O_CREAT|C.O_WRONLY,0o600),
 mkdir:(c,p)=>c('mkdir',p),mkdirP:(c,p)=>c('mkdir',p,{recursive:true}),mkdir7777:(c,p)=>c('mkdir',p,0o7777),
 rmdir:(c,p)=>c('rmdir',p),rmdirRec:(c,p)=>c('rmdir',p,{recursive:true}),unlink:(c,p)=>c('unlink',p),rm:(c,p)=>c('rm',p),rmRf:(c,p)=>c('rm',p,{recursive:true,force:true}),
 chmod:(c,p)=>c('chmod',p,0o751),chmod7777:(c,p)=>c('chmod',p,0o7777),
 utimes:async(c,p)=>{await c('utimes',p,1,2);return (await c('stat',p)).mtimeMs;},
 lutimes:async(c,p)=>{await c('lutimes',p,1,2);return (await c('lstat',p)).mtimeMs;},
 symlinkAt:(c,p)=>c('symlink','pf',p),
 renameFrom:(c,p,d)=>c('rename',p,d+'/out'),renameTo:(c,p,d)=>c('rename',d+'/pf',p),renameDirTo:(c,p,d)=>c('rename',d+'/pd',p),renameOntoL:(c,p,d)=>c('rename',p,d+'/L'),
 copyFrom:(c,p,d)=>c('copyFile',p,d+'/out'),copyTo:(c,p,d)=>c('copyFile',d+'/pf',p),copyToExcl:(c,p,d)=>c('copyFile',d+'/pf',p,C.COPYFILE_EXCL),
 cpFrom:(c,p,d)=>c('cp',p,d+'/out',{recursive:true}),cpTo:(c,p,d)=>c('cp',d+'/pd',p,{recursive:true}),
 cpFromDeref:(c,p,d)=>c('cp',p,d+'/out',{recursive:true,dereference:true}),
 cpFileTo:(c,p,d)=>c('cp',d+'/pf',p),
 openAsBlob:(c,p,d,form)=>form==='pr'?Promise.resolve().then(()=>fs.openAsBlob(p)).then((b)=>b.text()):null,
 streamR:(c,p,d,form)=>form==='cb'?new Promise((res,rej)=>{let t='';fs.createReadStream(p,'utf8').on('error',rej).on('data',(x)=>{t+=x;}).on('end',()=>res(t));}):null,
 streamW:(c,p,d,form)=>form==='cb'?written(p,{}):null,
 streamWx:(c,p,d,form)=>form==='cb'?written(p,{flags:'wx'}):null,
 streamA:(c,p,d,form)=>form==='cb'?written(p,{flags:'a'}):null,
};
// See the header.
const SKIP=new Set(['loop * cpTo','loop * cpFileTo',...['dir','chain'].flatMap((k)=>['L','L/','L/..','L/.'].map((s)=>k+' '+s+' openAsBlob'))]);
(async()=>{const lines=[];let n=0;
for(const form of Object.keys(FORMS))for(const kind of SAMPLE)for(const shape of SHAPES)for(const op of Object.keys(OPS)){
 if(SKIP.has(kind+' * '+op)||SKIP.has(kind+' '+shape+' '+op))continue;
 const d='c'+(n++);fs.mkdirSync(d);fixture(d,kind);
 const p=d+'/'+shape;let r;
 const pending=OPS[op](FORMS[form],p,d,form);
 if(pending===null){fs.rmSync(d,{recursive:true,force:true});continue;}
 try{r=show(await pending);}catch(e){r=[e.code,e.syscall,rel(e.path),rel(e.dest)].map((x)=>x===undefined?'':String(x).split(d+'/').join('')).join('|');}
 lines.push(form+' '+kind+' '+shape+' '+op+' => '+r+' :: '+tree(d));
 fs.rmSync(d,{recursive:true,force:true});
}
P.noDeprecation=quiet;console.log(lines.join('\\n'));})();`,
});
