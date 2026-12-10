import type { ParityCase } from '../../src/types.ts';

/** `cp`/`cpSync` over trees with links: default, `dereference`, `verbatimSymlinks`, a link as the source. */
export default {
  cwd: '/project',
  code: `const process=require('process');const fs=require('fs');const path=require('path');
const err=(f)=>{try{const r=f();return r===undefined?'ok':r}catch(e){return [e.code,e.syscall].join('|')}};
const show=(root)=>{const rows=[];const walk=(d)=>{for(const e of fs.readdirSync(d,{withFileTypes:true})){const p=d+'/'+e.name;
 if(e.isSymbolicLink()){const t=fs.readlinkSync(p);rows.push([p,'link',path.isAbsolute(t)?'abs:'+path.relative(process.cwd(),t):t])}
 else if(e.isDirectory()){rows.push([p,'dir']);walk(p)}else rows.push([p,'file',fs.readFileSync(p,'utf8')])}};walk(root);return rows};
fs.mkdirSync('src/sub',{recursive:true});fs.writeFileSync('src/sub/f','F');fs.writeFileSync('outside','O');
fs.symlinkSync('sub/f','src/rel');fs.symlinkSync('../outside','src/up');fs.symlinkSync('sub','src/dirlink');
fs.symlinkSync(path.resolve('outside'),'src/abs');fs.symlinkSync('nowhere','src/dang');
const out={};
out.plain=err(()=>{fs.cpSync('src','plain',{recursive:true});return show('plain')});
out.deref=err(()=>{fs.cpSync('src','deref',{recursive:true,dereference:true});return show('deref')});
out.verbatim=err(()=>{fs.cpSync('src','verb',{recursive:true,verbatimSymlinks:true});return show('verb')});
out.linkSource=err(()=>{fs.cpSync('src/rel','one');return show('.').filter((r)=>r[0]==='./one')});
out.linkSourceDeref=err(()=>{fs.cpSync('src/rel','two',{dereference:true});return show('.').filter((r)=>r[0]==='./two')});
out.filter=err(()=>{fs.cpSync('src','filt',{recursive:true,filter:()=>true});return show('filt')});
fs.promises.cp('src','pcp',{recursive:true}).then(()=>{out.promise=show('pcp');console.log(JSON.stringify(out));},
 (e)=>{out.promise=[e.code];console.log(JSON.stringify(out));});`,
} satisfies ParityCase;
