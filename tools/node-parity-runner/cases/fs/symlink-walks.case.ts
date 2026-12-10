import type { ParityCase } from '../../src/types.ts';

/** Path walks through links: writes, `..` after a link, loops, dangling, mkdir/rm/rename/unlink of links. */
export default {
  cwd: '/project',
  code: `const fs=require('fs');
const err=(f)=>{try{const r=f();return r===undefined?'ok':r}catch(e){return [e.code,e.syscall].join('|')}};
const ls=(p)=>fs.readdirSync(p).join(',');
fs.mkdirSync('real/sub',{recursive:true});fs.writeFileSync('real/sub/f','F');fs.writeFileSync('top','T');
fs.symlinkSync('real/sub','ln');fs.symlinkSync('ln','chain');fs.symlinkSync('chain/f','chainf');
const out={};
out.chain=[fs.readFileSync('chain/f','utf8'),fs.readFileSync('chainf','utf8')];
out.dotdot=err(()=>fs.readFileSync('ln/../sub/f','utf8'));
out.dotdotTop=err(()=>fs.readFileSync('ln/../../top','utf8'));
out.dotdotLs=err(()=>ls('ln/..'));
fs.writeFileSync('ln/new','N');out.writeThrough=ls('real/sub');
fs.mkdirSync('ln/made');out.mkdirThrough=fs.statSync('real/sub/made').isDirectory();
fs.mkdirSync('chain/a/b',{recursive:true});out.mkdirp=fs.existsSync('real/sub/a/b');
out.mkdirLink=err(()=>fs.mkdirSync('ln'));out.mkdirLinkRec=err(()=>fs.mkdirSync('ln',{recursive:true}));
fs.symlinkSync('ghost','dang');fs.writeFileSync('dang','created');out.danglingWrite=[fs.readFileSync('ghost','utf8'),fs.lstatSync('dang').isSymbolicLink()];
fs.symlinkSync('nowhere/x','dang2');out.dang2=err(()=>fs.writeFileSync('dang2','x'));
out.wx=err(()=>fs.writeFileSync('chainf','x',{flag:'wx'}));
fs.symlinkSync('l2','l1');fs.symlinkSync('l1','l2');fs.symlinkSync('self','self');
out.loop=[err(()=>fs.statSync('l1')),err(()=>fs.readFileSync('l1/x')),err(()=>fs.statSync('self')),err(()=>fs.lstatSync('l1').isSymbolicLink())];
out.loopWrite=err(()=>fs.writeFileSync('l1','x'));
out.loopRealpath=err(()=>fs.realpathSync('l1'));
out.fileComponent=err(()=>fs.statSync('chainf/x'));
fs.symlinkSync('top','toplink');out.linkToFileComponent=err(()=>fs.statSync('toplink/x'));
out.rmdirLink=err(()=>fs.rmdirSync('ln'));
out.unlinkDirLink=err(()=>fs.unlinkSync('chain'));out.afterUnlink=[fs.existsSync('chain'),fs.existsSync('real/sub/f')];
fs.symlinkSync('real/sub','ln2');
out.rmLink=err(()=>fs.rmSync('ln2'));out.afterRm=[fs.existsSync('ln2'),fs.existsSync('real/sub/f')];
fs.mkdirSync('tree');fs.symlinkSync('../real','tree/out');fs.writeFileSync('tree/own','o');
fs.rmSync('tree',{recursive:true});out.rmTree=[fs.existsSync('tree'),ls('real/sub')];
fs.renameSync('ln','moved');out.rename=[fs.lstatSync('moved').isSymbolicLink(),fs.readlinkSync('moved'),fs.existsSync('real/sub')];
fs.mkdirSync('other');fs.renameSync('moved','other/moved');out.renameAway=err(()=>fs.readFileSync('other/moved/f','utf8'));
fs.symlinkSync('../real/sub','other/rel');out.renameKeepsRel=fs.readFileSync('other/rel/f','utf8');
fs.renameSync('real/sub/new','real/sub/new2');fs.symlinkSync('new2','real/sub/l');fs.renameSync('real/sub/l','top');
out.renameOverFile=[fs.lstatSync('top').isSymbolicLink(),err(()=>fs.readFileSync('top','utf8'))];
fs.writeFileSync('target','t');fs.symlinkSync('target','tl');fs.renameSync('target','target2');
out.targetMoved=[err(()=>fs.readFileSync('tl','utf8')),fs.existsSync('tl')];
fs.unlinkSync('tl');out.unlinked=[fs.existsSync('target2'),err(()=>fs.lstatSync('tl'))];
out.lutimes=err(()=>{fs.symlinkSync('target2','lu');fs.lutimesSync('lu',1,2);return [fs.lstatSync('lu').mtimeMs,fs.statSync('lu').mtimeMs===2]});
out.utimes=err(()=>{fs.utimesSync('lu',3,4);return [fs.statSync('target2').mtimeMs,fs.lstatSync('lu').mtimeMs]});
out.truncate=err(()=>{fs.truncateSync('lu',0);return fs.statSync('target2').size});
out.appendLink=err(()=>{fs.appendFileSync('lu','+');return fs.readFileSync('target2','utf8')});
out.chmodFollows=err(()=>{fs.chmodSync('lu',0o600);return [(fs.statSync('target2').mode&0o777).toString(8),(fs.lstatSync('lu').mode&0o777).toString(8)]});
out.fdThrough=err(()=>{const fd=fs.openSync('lu','r');const s=fs.fstatSync(fd);fs.closeSync(fd);return [s.isFile(),s.isSymbolicLink()]});
out.copyFileLink=err(()=>{fs.copyFileSync('lu','copy');return [fs.lstatSync('copy').isSymbolicLink(),fs.readFileSync('copy','utf8')]});
out.copyFileDangling=err(()=>fs.copyFileSync('dang2','c2'));
console.log(JSON.stringify(out));`,
} satisfies ParityCase;
