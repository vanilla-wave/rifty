import type { ParityCase } from '../../src/types.ts';

/**
 * `cp`'s path checks before it writes: src and dest the same entry (by `lstat`, or `stat` with
 * `dereference`), a directory onto a non-directory (a link to one included) and back, a tree
 * into itself. Each of `cpSync` (C++ check), `cpSync` with `filter` and `promises.cp`; below the
 * top only `promises.cp` checks. The subdirectory test: `cpSync` compares the strings as passed,
 * then dest's parent by name against src on disk; `promises.cp` collapses `..` by name; the JS walk joins a child's path by name
 * too, so a `..` after a link (`deep/..`) is the link's parent at the top, the lexical one below.
 */
export default {
  cwd: '/project',
  code: `const fs=require('fs');
let n=0;
async function run(name,fn){const d='c'+(n++)+'/';const p=(x)=>d+x;fs.mkdirSync(d);
 fs.writeFileSync(p('f'),'F');fs.symlinkSync('f',p('ln'));fs.mkdirSync(p('s/sub'),{recursive:true});fs.writeFileSync(p('s/sub/x'),'X');
 fs.mkdirSync(p('real'));fs.writeFileSync(p('real/old'),'OLD');fs.symlinkSync('real',p('dl'));fs.symlinkSync('s',p('sl'));
 fs.mkdirSync(p('t'));fs.symlinkSync('../real',p('t/sub'));fs.symlinkSync('missing',p('dg'));fs.symlinkSync('s/sub',p('deep'));
 const ls=(x)=>{try{const s=fs.lstatSync(p(x));return s.isSymbolicLink()?'link->'+fs.readlinkSync(p(x)):s.isDirectory()?'dir['+fs.readdirSync(p(x)).sort()+']':'file:'+fs.readFileSync(p(x),'utf8')}catch(e){return e.code}};
 let r;try{await fn(p);r='ok'}catch(e){r=e.code+' '+String(e.message).replace(/\\/[^ ']*\\/c\\d+\\//g,'<d>/')}
 return [name,r,...['f','ln','dl','real','sl','s','t/sub','dg','missing','sib','s/real'].map((x)=>x+'='+ls(x))].join(' | ');}
const forms={sync:(a,b,o)=>fs.cpSync(a,b,o),filter:(a,b,o)=>fs.cpSync(a,b,{...o,filter:()=>true}),promise:(a,b,o)=>fs.promises.cp(a,b,o)};
// '@x': x absolute (\`path.resolve\`, no \`..\` in the part resolved).
const q=(p,x)=>x[0]==='@'?require('path').resolve(p(''))+'/'+x.slice(1):p(x);
const R={recursive:true},D={dereference:true},RD={recursive:true,dereference:true};
const rows=[['file-self','f','f',{}],['link-self','ln','ln',{}],['link-self-deref','ln','ln',D],
 ['link-onto-target','ln','f',{}],['link-onto-target-deref','ln','f',D],['file-onto-own-link','f','ln',{}],['file-onto-own-link-deref','f','ln',D],
 ['dir-self','s','s',R],['dir-onto-file','s','f',R],['file-onto-dir','f','s',{}],['dir-into-sub','s','s/sub/in',R],
 ['dir-onto-dirlink','s','dl',R],['dir-onto-dirlink-deref','s','dl',RD],['dir-onto-own-link','s','sl',R],['dir-onto-own-link-deref','s','sl',RD],
 ['nested-onto-dirlink','s','t',R],['dir-onto-dangling-deref','s','dg',RD],['dir-onto-dangling','s','dg',R],
 ['dangling-src-deref','dg','zz',D],
 ['dir-to-sibling-dotdot','s','s/../sib',R],['dir-dotted-to-sibling','./s','s/../sib',R],['dir-to-sibling-dotted','s/.','./sib',R],
 ['dir-into-own-name-via-link','real','deep/../real/in',R],
 ['abs-dest-dotdot-sibling','s','@s/../x',R],['abs-src-dotdot-sibling','@s','s/../x',R],['abs-dest-into','s','@s/x',R],
 ['dotted-into','./s','s/./x',R],['dest-parent-dotdot','s','./s/sub/../x',R],['dest-parent-link','s','sl/sub/../y',R],
 ['src-dotdot-parent','deep/..','./s/y',R]];
(async()=>{const out=[];for(const [name,a,b,o] of rows)for(const [form,f] of Object.entries(forms))out.push(await run(name+'/'+form,(p)=>f(q(p,a),q(p,b),o)));console.log(out.join('\\n'));})();`,
} satisfies ParityCase;
