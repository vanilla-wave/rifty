import type { ParityCase } from '../../src/types.ts';

/**
 * Generated: every sync path operation × path shape × link kind, each cell on a fresh fixture; then
 * every op on the empty path.
 * A cell prints the result (or code|syscall|path|dest) and the fixture tree after it (kinds, link
 * targets, contents, permission bits).
 *
 * `openAsBlob`: the call only — a throw or a Promise (its read: `link-walk-async-*`).
 *
 * Skipped cells (no Node oracle):
 * - `loop * cpTo`, `loop * cpFileTo`: Node 24's native cp aborts the process (uncaught
 *   `std::filesystem_error`, "cannot check file equivalence") copying onto a link loop.
 * - `realDir L/.. cpFrom|cpFromDeref` (and `L/..//`): a directory copied into its own subtree; Node recurses
 *   until ENAMETOOLONG, how deep depending on the length of the absolute work directory.
 * - `realDir L/g/ renameOntoL` (`rename("L/g/", "L")`, `g` a file, `L` its non-empty parent):
 *   Node 24.16 answers by kernel — ENOTEMPTY on the CI runner (ubuntu-24.04), ENOTDIR on WSL
 *   Linux 6.18; which check `rename(2)` takes first is the kernel's.
 *
 * Declared, the empty path with another argument Node refuses first: `empty-path-argument-checks-declared.test.ts`.
 * Declared (`cp-empty-dest-declared.test.ts`): `"" cpTo` — Node's native cp takes an empty dest as
 * libstdc++ does (a directory's copy `EINVAL`, `cp`), rifty answers the walk's `ENOENT` (`copyfile`).
 */
export default {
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
 fileSlash:(d)=>fs.symlinkSync('file/',d+'/L'),
 dirSlash:(d)=>fs.symlinkSync('real/sub/',d+'/L'),
 dirDot:(d)=>fs.symlinkSync('real/sub/.',d+'/L'),
 dangling:(d)=>fs.symlinkSync('ghost',d+'/L'),
 danglingDeep:(d)=>fs.symlinkSync('nowhere/x',d+'/L'),
 loop:(d)=>fs.symlinkSync('L',d+'/L'),
 missing:()=>{},
 realDir:(d)=>{fs.mkdirSync(d+'/L');fs.writeFileSync(d+'/L/g','G2');},
 realFile:(d)=>fs.writeFileSync(d+'/L','R'),
};
const SHAPES=['L','L/','L/g','L/new','L/..','L/../f','L/new/..','L/g/','m/L/g','L/.','L/./','L/g/.','L/..//','L//g'];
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
 readdirRec:(p)=>fs.readdirSync(p,{recursive:true}),
 readdirRecTypes:(p,d)=>fs.readdirSync(p,{recursive:true,withFileTypes:true}).map((e)=>(e.parentPath+'/'+e.name).split(d+'/').join('')+':'+(e.isSymbolicLink()?'l':e.isDirectory()?'d':'f')),
 readlink:(p)=>fs.readlinkSync(p),realpath:(p)=>fs.realpathSync(p),realpathNative:(p)=>fs.realpathSync.native(p),
 writeFile:(p)=>fs.writeFileSync(p,'W'),writeWx:(p)=>fs.writeFileSync(p,'W',{flag:'wx'}),appendFile:(p)=>fs.appendFileSync(p,'A'),
 truncate:(p)=>fs.truncateSync(p,0),
 openR:(p)=>openClose(p,'r'),openW:(p)=>openClose(p,'w'),openWx:(p)=>openClose(p,'wx'),
 openNofollow:(p)=>openClose(p,C.O_RDONLY|C.O_NOFOLLOW),openDirNofollow:(p)=>openClose(p,C.O_RDONLY|C.O_DIRECTORY|C.O_NOFOLLOW),
 openCreat0600:(p)=>openClose(p,C.O_CREAT|C.O_WRONLY,0o600),
 mkdir:(p)=>fs.mkdirSync(p),mkdirP:(p)=>fs.mkdirSync(p,{recursive:true}),mkdir7777:(p)=>fs.mkdirSync(p,0o7777),
 rmdir:(p)=>fs.rmdirSync(p),rmdirRec:(p)=>fs.rmdirSync(p,{recursive:true}),unlink:(p)=>fs.unlinkSync(p),rm:(p)=>fs.rmSync(p),rmRf:(p)=>fs.rmSync(p,{recursive:true,force:true}),
 chmod:(p)=>fs.chmodSync(p,0o751),chmod7777:(p)=>fs.chmodSync(p,0o7777),
 utimes:(p)=>{fs.utimesSync(p,1,2);return fs.statSync(p).mtimeMs;},lutimes:(p)=>{fs.lutimesSync(p,1,2);return fs.lstatSync(p).mtimeMs;},
 symlinkAt:(p)=>fs.symlinkSync('pf',p),
 renameFrom:(p,d)=>fs.renameSync(p,d+'/out'),renameTo:(p,d)=>fs.renameSync(d+'/pf',p),renameDirTo:(p,d)=>fs.renameSync(d+'/pd',p),renameOntoL:(p,d)=>fs.renameSync(p,d+'/L'),
 copyFrom:(p,d)=>fs.copyFileSync(p,d+'/out'),copyTo:(p,d)=>fs.copyFileSync(d+'/pf',p),copyToExcl:(p,d)=>fs.copyFileSync(d+'/pf',p,C.COPYFILE_EXCL),
 cpFrom:(p,d)=>fs.cpSync(p,d+'/out',{recursive:true}),cpTo:(p,d)=>fs.cpSync(d+'/pd',p,{recursive:true}),
 cpFromDeref:(p,d)=>fs.cpSync(p,d+'/out',{recursive:true,dereference:true}),
 cpFileTo:(p,d)=>fs.cpSync(d+'/pf',p),
 openAsBlob:(p)=>{const b=fs.openAsBlob(p);Promise.resolve(b).catch(()=>{});return Object.prototype.toString.call(b);},
};
// No oracle, or declared (see the case's header).
const SKIP=new Set(['loop * cpTo','loop * cpFileTo','realDir L/.. cpFrom','realDir L/.. cpFromDeref','realDir L/..// cpFrom','realDir L/..// cpFromDeref','realDir L/g/ renameOntoL','"" cpTo']);
const lines=[];let n=0;
for(const kind of Object.keys(KINDS))for(const shape of SHAPES)for(const op of Object.keys(OPS)){
 if(SKIP.has(kind+' * '+op)||SKIP.has(kind+' '+shape+' '+op))continue;
 const d='c'+(n++);fs.mkdirSync(d);fixture(d,kind);
 const p=d+'/'+shape;let r;
 try{r=show(OPS[op](p,d));}catch(e){r=[e.code,e.syscall,rel(e.path),rel(e.dest)].map((x)=>x===undefined?'':String(x).split(d+'/').join('')).join('|');}
 lines.push(kind+' '+shape+' '+op+' => '+r+' :: '+tree(d));
 fs.rmSync(d,{recursive:true,force:true});
}
// The empty path (Linux: ENOENT in every syscall), each op run from inside a fresh fixture: a
// call that took it for the cwd shows in that fixture's tree.
for(const op of Object.keys(OPS)){
 if(SKIP.has('"" '+op))continue;
 const d='c'+(n++);fs.mkdirSync(d);fixture(d,'missing');const D=ROOT+'/'+d;let r;
 try{P.chdir(D);r=show(OPS[op]('',D));}
 catch(e){r=[e.code,e.syscall,rel(e.path),rel(e.dest)].map((x)=>x===undefined?'':String(x).split(d+'/').join('')).join('|');}
 finally{P.chdir(ROOT);}
 lines.push('missing "" '+op+' => '+r+' :: '+tree(d));
 fs.rmSync(d,{recursive:true,force:true});
}
P.noDeprecation=quiet;console.log(lines.join('\\n'));`,
} satisfies ParityCase;
