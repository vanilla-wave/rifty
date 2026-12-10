import type { ParityCase } from '../../src/types.ts';

/**
 * A link at the destination: `cp`'s JS walk (a file, `filter`, `promises.cp`) unlinks it, dangling
 * too, and `force:false` sees it — with `dereference` it stats the dest, so a dangling one is no dest
 * and is written through; the C++ walk (`cpSync` of a directory) and `copyFile` write
 * through it; `COPYFILE_EXCL` refuses any link.
 */
export default {
  cwd: '/project',
  code: `const fs=require('fs');
let n=0;
async function run(name,fn){const d='c'+(n++)+'/';const p=(x)=>d+x;fs.mkdirSync(d);
 fs.writeFileSync(p('src'),'NEW');fs.writeFileSync(p('target'),'OLD');fs.symlinkSync('target',p('dest'));fs.symlinkSync('missing',p('dang'));
 fs.mkdirSync(p('dir'));fs.symlinkSync('dir',p('dl'));fs.mkdirSync(p('s'));fs.writeFileSync(p('s/f'),'NEWF');fs.writeFileSync(p('s/g'),'NEWG');
 fs.mkdirSync(p('d'));fs.symlinkSync('../target',p('d/f'));fs.symlinkSync('../missing',p('d/g'));
 const dk=(x)=>{try{const s=fs.lstatSync(p(x));return s.isSymbolicLink()?'link->'+fs.readlinkSync(p(x)):s.isDirectory()?'dir['+fs.readdirSync(p(x))+']':'file:'+fs.readFileSync(p(x),'utf8')}catch(e){return e.code}};
 let r;try{await fn(p);r='ok'}catch(e){r=e.code}
 return [name,r,...['dest','target','dang','missing','dl','dir','d/f','d/g'].map((x)=>x+'='+dk(x))].join(' ');}
(async()=>{const rows=[];
rows.push(await run('sync',(p)=>fs.cpSync(p('src'),p('dest'))));
rows.push(await run('sync-filter',(p)=>fs.cpSync(p('src'),p('dest'),{filter:()=>true})));
rows.push(await run('promise',(p)=>fs.promises.cp(p('src'),p('dest'))));
rows.push(await run('sync-dang',(p)=>fs.cpSync(p('src'),p('dang'))));
rows.push(await run('promise-dang',(p)=>fs.promises.cp(p('src'),p('dang'))));
rows.push(await run('force-false-dang',(p)=>fs.cpSync(p('src'),p('dang'),{force:false})));
rows.push(await run('error-on-exist-dang',(p)=>fs.cpSync(p('src'),p('dang'),{force:false,errorOnExist:true})));
rows.push(await run('onto-dir-link',(p)=>fs.cpSync(p('src'),p('dl'))));
rows.push(await run('tree-native',(p)=>fs.cpSync(p('s'),p('d'),{recursive:true})));
rows.push(await run('tree-filter',(p)=>fs.cpSync(p('s'),p('d'),{recursive:true,filter:()=>true})));
rows.push(await run('tree-promise',(p)=>fs.promises.cp(p('s'),p('d'),{recursive:true})));
rows.push(await run('deref-dang-sync',(p)=>fs.cpSync(p('src'),p('dang'),{dereference:true})));
rows.push(await run('deref-dang-filter',(p)=>fs.cpSync(p('src'),p('dang'),{dereference:true,filter:()=>true})));
rows.push(await run('deref-dang-promise',(p)=>fs.promises.cp(p('src'),p('dang'),{dereference:true})));
rows.push(await run('deref-dang-noforce',(p)=>fs.cpSync(p('src'),p('dang'),{dereference:true,force:false,errorOnExist:true})));
rows.push(await run('deref-dang-noforce-promise',(p)=>fs.promises.cp(p('src'),p('dang'),{dereference:true,force:false})));
rows.push(await run('deref-link-sync',(p)=>fs.cpSync(p('src'),p('dest'),{dereference:true})));
rows.push(await run('tree-deref-filter',(p)=>fs.cpSync(p('s'),p('d'),{recursive:true,dereference:true,filter:()=>true})));
rows.push(await run('tree-deref-promise',(p)=>fs.promises.cp(p('s'),p('d'),{recursive:true,dereference:true})));
rows.push(await run('copyFile',(p)=>fs.copyFileSync(p('src'),p('dest'))));
rows.push(await run('copyFile-dang',(p)=>fs.copyFileSync(p('src'),p('dang'))));
rows.push(await run('copyFile-excl',(p)=>fs.copyFileSync(p('src'),p('dest'),fs.constants.COPYFILE_EXCL)));
rows.push(await run('copyFile-excl-dang',(p)=>fs.copyFileSync(p('src'),p('dang'),fs.constants.COPYFILE_EXCL)));
console.log(rows.join('\\n'));})();`,
} satisfies ParityCase;
