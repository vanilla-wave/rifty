import type { ParityCase } from '../../src/types.ts';

/**
 * An fd opened through a link keeps the file it opened when the link is re-pointed (read, write,
 * fchmod, fstat); so do a write stream (log rotation) and a read stream, from their 'open'.
 */
export default {
  cwd: '/project',
  code: `const fs=require('fs');
fs.writeFileSync('a','AAA');fs.writeFileSync('b','BBB');fs.symlinkSync('a','l');
const fd=fs.openSync('l','r+');fs.unlinkSync('l');fs.symlinkSync('b','l');
const buf=Buffer.alloc(3);fs.readSync(fd,buf,0,3,0);
fs.writeSync(fd,'Z',0);fs.fchmodSync(fd,0o600);const size=fs.fstatSync(fd).size;fs.closeSync(fd);
fs.mkdirSync('d');fs.writeFileSync('d/f','DF');fs.symlinkSync('d','dl');
const fd2=fs.openSync('dl/f','r');fs.unlinkSync('dl');fs.mkdirSync('dl');fs.writeFileSync('dl/f','OTHER');
const b2=Buffer.alloc(5);const n2=fs.readSync(fd2,b2,0,5,0);fs.closeSync(fd2);
console.log(JSON.stringify({read:buf.toString(),a:fs.readFileSync('a','utf8'),b:fs.readFileSync('b','utf8'),
 aMode:(fs.statSync('a').mode&0o777).toString(8),bMode:(fs.statSync('b').mode&0o777).toString(8),size,viaDirLink:b2.toString('utf8',0,n2)}));
fs.writeFileSync('w1','');fs.writeFileSync('w2','');fs.symlinkSync('w1','log');
const ws=fs.createWriteStream('log',{flags:'a'});
ws.write('1',()=>{fs.unlinkSync('log');fs.symlinkSync('w2','log');ws.end('2',()=>{
 console.log(JSON.stringify({w1:fs.readFileSync('w1','utf8'),w2:fs.readFileSync('w2','utf8')}));
 fs.writeFileSync('r1','R1');fs.writeFileSync('r2','R2');fs.symlinkSync('r1','rl');
 const rs=fs.createReadStream('rl');let got='';
 rs.on('open',()=>{fs.unlinkSync('rl');fs.symlinkSync('r2','rl');});
 rs.on('data',(c)=>{got+=c;});rs.on('end',()=>console.log(JSON.stringify({readStream:got})));});});`,
} satisfies ParityCase;
