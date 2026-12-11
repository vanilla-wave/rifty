import { readFileSync } from 'node:fs';
import type { ParityCase } from '../../src/types.ts';

type Pins = Record<string, { node: string; rifty: string }>;
const pins = JSON.parse(
  readFileSync(new URL('./path-argument-forms.declared.json', import.meta.url), 'utf8'),
) as { sameAsMain: Pins; changedByThisPr: Pins };
const DECLARED: Pins = { ...pins.sameAsMain, ...pins.changedByThisPr };

/**
 * Generated: where a `node:fs` member fails for its path relative to its own argument checks, since
 * the reading (vfs `askedPath`) refuses the empty path. Member (sync, callback, promises) × path form
 * (string, Buffer, Uint8Array, file URL) × content (an ordinary name, empty, with a NUL; a URL also
 * of another scheme) × options (valid, invalid, one that returns before touching anything: `cp`'s
 * `filter` false). Each cell in a fresh directory; its answer: `ok`, or `throws`/`error` (thrown at
 * the call / given to the callback or promise) with code, syscall and whether the error has a
 * `path`. A cell rifty answers otherwise is declared (`path-argument-forms.declared.json`: same as
 * main, or changed by PR #757 where main acted on the cwd): each side prints `declared` only for its
 * own pinned answer, so either changing reds the cell.
 */
const MEMBERS: Record<
  string,
  { target: string; ok: string; bad: string | null; early?: string; styles: string }
> = {
  stat: { target: 'f', ok: '(X,P,cb)=>X(P,{},cb)', bad: '(X,P,cb)=>X(P,5,cb)', styles: 'scp' },
  lstat: { target: 'l', ok: '(X,P,cb)=>X(P,{},cb)', bad: '(X,P,cb)=>X(P,5,cb)', styles: 'scp' },
  access: { target: 'f', ok: '(X,P,cb)=>X(P,0,cb)', bad: '(X,P,cb)=>X(P,99,cb)', styles: 'scp' },
  exists: { target: 'f', ok: '(X,P,cb)=>X(P,cb)', bad: null, styles: 's' },
  readFile: {
    target: 'f',
    ok: '(X,P,cb)=>X(P,{},cb)',
    bad: "(X,P,cb)=>X(P,{flag:'bad'},cb)",
    styles: 'scp',
  },
  writeFile: {
    target: 'n',
    ok: "(X,P,cb)=>X(P,'x',{},cb)",
    bad: "(X,P,cb)=>X(P,'x',{encoding:'bad'},cb)",
    styles: 'scp',
  },
  appendFile: {
    target: 'f',
    ok: "(X,P,cb)=>X(P,'x',{},cb)",
    bad: '(X,P,cb)=>X(P,null,{},cb)',
    styles: 'scp',
  },
  readdir: {
    target: 'd',
    ok: '(X,P,cb)=>X(P,{},cb)',
    bad: "(X,P,cb)=>X(P,{encoding:'bad'},cb)",
    styles: 'scp',
  },
  readlink: {
    target: 'l',
    ok: '(X,P,cb)=>X(P,{},cb)',
    bad: "(X,P,cb)=>X(P,{encoding:'bad'},cb)",
    styles: 'scp',
  },
  mkdir: {
    target: 'n',
    ok: '(X,P,cb)=>X(P,{},cb)',
    bad: "(X,P,cb)=>X(P,{recursive:'x'},cb)",
    styles: 'scp',
  },
  rmdir: {
    target: 'd',
    ok: '(X,P,cb)=>X(P,{},cb)',
    bad: '(X,P,cb)=>X(P,{maxRetries:-1},cb)',
    styles: 'scp',
  },
  rm: {
    target: 'f',
    ok: '(X,P,cb)=>X(P,{},cb)',
    bad: "(X,P,cb)=>X(P,{force:'x'},cb)",
    styles: 'scp',
  },
  unlink: { target: 'f', ok: '(X,P,cb)=>X(P,cb)', bad: null, styles: 'scp' },
  open: {
    target: 'f',
    ok: "(X,P,cb)=>X(P,'r',cb)",
    bad: "(X,P,cb)=>X(P,'bad',cb)",
    styles: 'scp',
  },
  opendir: {
    target: 'd',
    ok: '(X,P,cb)=>X(P,{},cb)',
    bad: "(X,P,cb)=>X(P,{encoding:'bad'},cb)",
    styles: 'scp',
  },
  realpath: {
    target: 'f',
    ok: '(X,P,cb)=>X(P,{},cb)',
    bad: "(X,P,cb)=>X(P,{encoding:'bad'},cb)",
    styles: 'scp',
  },
  'realpath.native': {
    target: 'f',
    ok: '(X,P,cb)=>X(P,{},cb)',
    bad: "(X,P,cb)=>X(P,{encoding:'bad'},cb)",
    styles: 'sc',
  },
  chmod: {
    target: 'f',
    ok: '(X,P,cb)=>X(P,0o644,cb)',
    bad: "(X,P,cb)=>X(P,'bad',cb)",
    styles: 'scp',
  },
  utimes: {
    target: 'f',
    ok: '(X,P,cb)=>X(P,1,1,cb)',
    bad: "(X,P,cb)=>X(P,'x','y',cb)",
    styles: 'scp',
  },
  truncate: {
    target: 'f',
    ok: '(X,P,cb)=>X(P,0,cb)',
    bad: "(X,P,cb)=>X(P,'x',cb)",
    styles: 'scp',
  },
  mkdtemp: {
    target: 'n-',
    ok: '(X,P,cb)=>X(P,{},cb)',
    bad: "(X,P,cb)=>X(P,{encoding:'bad'},cb)",
    styles: 'scp',
  },
  copyFile: {
    target: 'f',
    ok: "(X,P,cb)=>X(P,'g',cb)",
    bad: "(X,P,cb)=>X(P,'g',-1,cb)",
    styles: 'scp',
  },
  rename: { target: 'f', ok: "(X,P,cb)=>X(P,'g',cb)", bad: '(X,P,cb)=>X(P,1,cb)', styles: 'scp' },
  link: { target: 'f', ok: "(X,P,cb)=>X(P,'g',cb)", bad: '(X,P,cb)=>X(P,1,cb)', styles: 'scp' },
  symlink: {
    target: 'n',
    ok: "(X,P,cb)=>X('f',P,cb)",
    bad: "(X,P,cb)=>X('f',P,7,cb)",
    styles: 'scp',
  },
  cp: {
    target: 'f',
    ok: "(X,P,cb)=>X(P,'g',{},cb)",
    bad: "(X,P,cb)=>X(P,'g',{filter:5},cb)",
    early: "(X,P,cb)=>X(P,'g',{filter:()=>false},cb)",
    styles: 'scp',
  },
  watch: {
    target: 'f',
    ok: '(X,P)=>X(P,{}).close()',
    bad: "(X,P)=>X(P,{encoding:'bad'}).close()",
    styles: 's',
  },
  watchFile: {
    target: 'f',
    ok: '(X,P)=>{X(P,{persistent:false},()=>{});fs.unwatchFile(P);}',
    bad: "(X,P)=>X(P,{interval:'x'},()=>{})",
    styles: 's',
  },
  createReadStream: {
    target: 'f',
    ok: '(X,P)=>X(P,{})',
    bad: "(X,P)=>X(P,{encoding:'bad'})",
    styles: 's',
  },
  createWriteStream: {
    target: 'n',
    ok: '(X,P)=>X(P,{})',
    bad: "(X,P)=>X(P,{encoding:'bad'})",
    styles: 's',
  },
};

const members = Object.entries(MEMBERS)
  .map(
    ([name, m]) =>
      `${JSON.stringify(name)}:{target:${JSON.stringify(m.target)},styles:${JSON.stringify(m.styles)},ok:${m.ok},bad:${m.bad},early:${m.early ?? null}}`,
  )
  .join(',\n');

export default {
  cwd: '/project',
  code: `const fs=require('node:fs');const url=require('node:url');const process=require('process');
const BASE=fs.realpathSync('.');const RIFTY=!!process.versions.rifty;
const DECLARED=${JSON.stringify(DECLARED)};
const M={${members}};
const show=(e)=>[e.code,e.syscall,'path' in e?'+path':'-path'].join('|');
// The member under each style: sync, callback, promises.
const fn=(name,style)=>{const [a,b]=name.split('.');
 if(style==='s')return b?fs[a+'Sync'][b]:(name==='watch'||name==='watchFile'||name.startsWith('create')?fs[a]:fs[a+'Sync']);
 if(style==='c')return b?fs[a][b]:fs[a];return fs.promises[a];};
const forms={
 string:(n,c)=>c==='ordinary'?n:c==='empty'?'':c==='nul'?n+'\\0x':undefined,
 Buffer:(n,c)=>c==='ordinary'?Buffer.from(n):c==='empty'?Buffer.alloc(0):c==='nul'?Buffer.from(n+'\\0x'):undefined,
 Uint8Array:(n,c)=>c==='ordinary'?new TextEncoder().encode(n):c==='empty'?new Uint8Array(0):c==='nul'?new TextEncoder().encode(n+'\\0x'):undefined,
 URL:(n,c,dir)=>c==='ordinary'?url.pathToFileURL(dir+'/'+n):c==='nul'?new URL('file://'+dir+'/'+n+'%00x'):c==='other scheme'?new URL('http://x/'+n):undefined,
};
let i=0;
// An error the member throws outside the call and its callback: the cell's answer, \`uncaught\`.
let uncaught=null;process.on('uncaughtException',(e)=>{if(uncaught)uncaught('uncaught '+show(e));else throw e;});
const settled=(start)=>new Promise((r)=>{uncaught=r;start(r);}).finally(()=>{uncaught=null;});
const cell=async(name,style,form,content,opts)=>{
 const dir=BASE+'/c'+(i++);fs.mkdirSync(dir);process.chdir(dir);
 fs.writeFileSync('f','F');fs.mkdirSync('d');fs.symlinkSync('f','l');
 const P=forms[form](M[name].target,content,dir);
 const X=fn(name,style);const run=(p,cb)=>M[name][opts](X,p,cb);
 let got;
 try{
  if(style==='s'){const v=run(P);
   if(name.startsWith('create'))got=await settled((r)=>{v.on('error',(e)=>r('error '+show(e)));v.on('open',()=>{v.destroy();r('ok');});});
   else{if(name==='open')fs.closeSync(v);if(name==='opendir')v.closeSync();got='ok';}}
  else if(style==='c')got=await settled((r)=>{run(P,(e,v)=>{if(e)return r('error '+show(e));if(name==='open')fs.closeSync(v);if(name==='opendir')v.closeSync();r('ok');});});
  else{const v=await run(P).then((v)=>v,(e)=>({e}));
   if(v&&v.e)got='error '+show(v.e);else{if(name==='open')await v.close();if(name==='opendir')await v.close();got='ok';}}
 }catch(e){got='throws '+show(e);}
 process.chdir(BASE);
 const key=[name,style,form,content,opts].join(' ');const pin=DECLARED[key];
 console.log(key,'=>',pin&&got===(RIFTY?pin.rifty:pin.node)?'declared: node '+pin.node+', rifty '+pin.rifty:got);
};
(async()=>{for(const name of Object.keys(M))for(const style of M[name].styles)for(const form of Object.keys(forms))
 for(const content of ['ordinary','empty','nul','other scheme'])for(const opts of ['ok','bad','early']){
  if(forms[form]('x',content,BASE)===undefined||M[name][opts]===null)continue;
  await cell(name,style,form,content,opts);}
})();`,
} satisfies ParityCase;
