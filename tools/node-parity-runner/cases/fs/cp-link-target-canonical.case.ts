import type { ParityCase } from '../../src/types.ts';

/**
 * The target a copied link gets. Native `cpSync` (a directory, no filter): `weakly_canonical(dir / target)`
 * — links in the existing prefix resolved, an absolute target too. JS `cp`/filtered `cpSync`:
 * `path.resolve(dirname(src), target)` — lexical; an absolute target kept.
 * Not here: a looping link in the native walk — Node 24's `status` throws uncaught and aborts the
 * process (`terminate called`, exit 134); rifty throws `ELOOP`.
 */
export default {
  cwd: '/project',
  code: `const fs=require('fs'),path=require('path');
const root=fs.realpathSync('.');
const show=(t)=>t.startsWith(root)?'R'+t.slice(root.length):t;
fs.mkdirSync('real/sub/deep',{recursive:true});fs.writeFileSync('real/f','F');
fs.symlinkSync('sub/deep','real/L2');
fs.mkdirSync('src/in',{recursive:true});
const links={rel:'../real/L2/..',relf:'../real/f',dot:'./in/../in',abs:root+'/real/L2/..',absplain:root+'/real/f',
 dang:'../ghost/x/..',dangL:'../real/L2/ghost/../y',self:'.',up:'..',
 fslash:'../real/f/',fdot:'../real/f/.',fthru:'../real/f/x/..',fup:'../real/f/..',gdot:'../ghost/.',gsl:'../ghost//a/./b/',rootup:'/ghost/../..'};
for(const [n,t] of Object.entries(links))fs.symlinkSync(t,'src/'+n);
const dump=(d)=>Object.keys(links).map((n)=>n+'='+show(fs.readlinkSync(d+'/'+n))).join(' ');
fs.cpSync('src','n',{recursive:true});console.log('native',dump('n'));
fs.cpSync('src','j',{recursive:true,filter:()=>true});console.log('js-sync',dump('j'));
fs.cp('src','a',{recursive:true},(e)=>{console.log('cb',e?e.code:dump('a'));
 fs.promises.cp('src','p',{recursive:true}).then(()=>console.log('promise',dump('p')),(e)=>console.log('promise',e.code));});`,
} satisfies ParityCase;
