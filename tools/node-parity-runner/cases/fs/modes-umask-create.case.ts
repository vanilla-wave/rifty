import type { ParityCase } from '../../src/types.ts';

/** Linux modes: umask 0o022, create modes masked, `mode` arguments honoured, modes kept by rename/copy. */
export default {
  cwd: '/project',
  code: `const process=require('process');const fs=require('fs');
const m=(p)=>(fs.statSync(p).mode).toString(8);
const out={umask:process.umask()};
fs.writeFileSync('plain','x');fs.mkdirSync('dir');
fs.writeFileSync('w600','x',{mode:0o600});fs.writeFileSync('w777','x',{mode:0o777});
fs.writeFileSync('wstr','x',{mode:'640'});
fs.appendFileSync('a600','x',{mode:0o600});
fs.closeSync(fs.openSync('o640','w',0o640));fs.closeSync(fs.openSync('ostr','wx','751'));
fs.mkdirSync('d700',{mode:0o700});fs.mkdirSync('d777/deep',{recursive:true,mode:0o777});
fs.mkdirSync('d1777',{mode:0o1777});
const t=fs.mkdtempSync('tmp-');
fs.writeFileSync('w600','again',{mode:0o777});
Object.assign(out,{plain:m('plain'),dir:m('dir'),w600:m('w600'),w777:m('w777'),wstr:m('wstr'),
 a600:m('a600'),o640:m('o640'),ostr:m('ostr'),d700:m('d700'),d777:m('d777'),deep:m('d777/deep'),
 d1777:m('d1777'),mkdtemp:m(t)});
fs.renameSync('w600','renamed');out.renamed=m('renamed');
fs.copyFileSync('o640','copied');out.copied=m('copied');
fs.copyFileSync('w777','copied');out.copiedOver=m('copied');
fs.cpSync('d700','cpdir',{recursive:true});out.cpdir=m('cpdir');
fs.cpSync('ostr','cpfile');out.cpfile=m('cpfile');
out.old=process.umask(0o077);out.now=process.umask();
fs.writeFileSync('under077','x');fs.mkdirSync('dunder077');
out.under077=m('under077');out.dunder077=m('dunder077');
out.strMask=process.umask('0022');out.back=process.umask();
const ws=fs.createWriteStream('stream',{mode:0o600});
ws.end('s',()=>{out.stream=m('stream');console.log(JSON.stringify(out));});`,
} satisfies ParityCase;
