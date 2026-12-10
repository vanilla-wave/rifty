import type { ParityCase } from '../../src/types.ts';

/** `readdir`/`opendir` with `withFileTypes` (and recursive readdir) list a link as a link and do not descend it. */
export default {
  cwd: '/project',
  code: `const fs=require('fs');
fs.mkdirSync('t/real',{recursive:true});fs.writeFileSync('t/real/f','x');
fs.symlinkSync('real','t/dl');fs.symlinkSync('real/f','t/fl');fs.symlinkSync('none','t/dang');
const row=(d)=>[d.name,d.isFile(),d.isDirectory(),d.isSymbolicLink()];
const out={};
out.plain=fs.readdirSync('t',{withFileTypes:true}).map(row);
out.recursive=fs.readdirSync('t',{recursive:true});
out.recursiveTypes=fs.readdirSync('t',{recursive:true,withFileTypes:true}).map((d)=>[d.parentPath,...row(d)]);
out.throughLink=fs.readdirSync('t/dl');
const dir=fs.opendirSync('t');const seen=[];let e;while((e=dir.readSync())!==null)seen.push(row(e));dir.closeSync();
out.opendir=seen.sort((a,b)=>a[0]<b[0]?-1:1);
fs.readdir('t',{withFileTypes:true},(err,list)=>{out.cb=list.map(row);
 fs.promises.readdir('t/dl',{withFileTypes:true}).then((l)=>{out.promise=l.map(row);console.log(JSON.stringify(out));});});`,
} satisfies ParityCase;
