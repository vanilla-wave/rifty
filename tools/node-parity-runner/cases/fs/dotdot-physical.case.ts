import type { ParityCase } from '../../src/types.ts';

/** A `..` after a name is resolved by the kernel after the links before it, not lexically (fs calls, not `path`). */
export default {
  cwd: '/project',
  code: `const fs=require('fs');
const err=(f)=>{try{const r=f();return r===undefined?'ok':r}catch(e){return [e.code,e.syscall].join('|')}};
fs.mkdirSync('a/b/c',{recursive:true});fs.writeFileSync('top','T');fs.writeFileSync('a/b/f','F');
fs.symlinkSync('a/b/c','lc');fs.writeFileSync('f','plain');
const out={
 viaLink:err(()=>fs.readFileSync('lc/../f','utf8')),
 lexical:err(()=>fs.readFileSync('a/b/c/../f','utf8')),
 missing:err(()=>fs.statSync('missing/../top').size),
 throughFile:err(()=>fs.statSync('top/../top').size),
 write:err(()=>{fs.writeFileSync('lc/../w','W');return fs.readFileSync('a/b/w','utf8')}),
 mkdir:err(()=>{fs.mkdirSync('lc/../m');return fs.statSync('a/b/m').isDirectory()}),
 mkdirP:err(()=>{fs.mkdirSync('lc/../p/q/r',{recursive:true});return fs.readdirSync('a/b/p/q').join()+'|'+fs.existsSync('p')}),
 mkdirPDangling:err(()=>{fs.symlinkSync('missing','a/b/dang');return [err(()=>fs.mkdirSync('lc/../dang/dir',{recursive:true})),fs.existsSync('a/b/missing')].join()}),
 writeNew:err(()=>{fs.writeFileSync('lc/../p/q/r/w','W');return fs.readFileSync('a/b/p/q/r/w','utf8')}),
 exists:[fs.existsSync('lc/../f'),fs.existsSync('missing/../top')],
 readdir:err(()=>fs.readdirSync('lc/..').sort().join()),
 rootUp:err(()=>fs.readdirSync('/../').length>0),
 underLink:err(()=>{fs.mkdirSync('a/b/c/d');return fs.readFileSync('lc/d/../../f','utf8')}),
 chain:err(()=>{fs.symlinkSync('lc','lc2');return fs.readFileSync('lc2/d/../../b/../f','utf8')}),
};
console.log(JSON.stringify(out));`,
} satisfies ParityCase;
