import type { ParityCase } from '../../src/types.ts';

/**
 * `fs.promises.open` through a link and a dangling one (`w` makes the target; `r`, `wx` and `O_NOFOLLOW`
 * refuse), the handle's `chmod`/`stat`/`writeFile`/`truncate` on the target it opened (the link
 * re-pointed meanwhile), a bad `chmod` mode, the mode a create through a dangling link asks.
 */
export default {
  cwd: '/project',
  code: `const fs=require('fs');const {O_RDONLY,O_NOFOLLOW}=fs.constants;
const err=(e)=>[e.code,e.syscall].join('|');
const mode=(p)=>(fs.statSync(p).mode&0o7777).toString(8);
(async()=>{const P=fs.promises;const out={};
fs.writeFileSync('a','AAAA');fs.writeFileSync('b','BBBB');fs.symlinkSync('a','l');fs.symlinkSync('gone','dangle');
const fh=await P.open('l','r+');fs.unlinkSync('l');fs.symlinkSync('b','l');
await fh.chmod(0o640);const st=await fh.stat();
await fh.writeFile('XY');await fh.truncate(3);
out.handle={mode:(st.mode&0o7777).toString(8),isFile:st.isFile(),a:fs.readFileSync('a','latin1'),b:fs.readFileSync('b','utf8'),aMode:mode('a'),bMode:mode('b'),
 linkMode:(fs.lstatSync('l').mode&0o170000).toString(8)};
out.badMode=await fh.chmod('xyz').then(()=>'ok',(e)=>e.code);
await fh.close();
const w=await P.open('dangle','w',0o600);await w.write('made');await w.close();
out.dangling={made:fs.readFileSync('gone','utf8'),mode:mode('gone'),stillLink:fs.lstatSync('dangle').isSymbolicLink()};
fs.symlinkSync('missing','d2');
out.readDangling=await P.open('d2','r').then(()=>'ok',err);
out.exclLink=await P.open('l','wx').then(()=>'ok',err);
out.exclDangling=await P.open('d2','wx').then(()=>'ok',err);
out.noFollow=await P.open('l',O_RDONLY|O_NOFOLLOW).then(()=>'ok',err);
out.noFollowFile=await P.open('a',O_RDONLY|O_NOFOLLOW).then(async(h)=>{await h.close();return 'ok'},err);
out.missingMade=fs.existsSync('missing');
const fd=fs.openSync('l','r');fs.fchmodSync(fd,0o604);out.fstat=(fs.fstatSync(fd).mode&0o7777).toString(8);fs.closeSync(fd);
out.viaFd=mode('b');
console.log(JSON.stringify(out));})();`,
} satisfies ParityCase;
