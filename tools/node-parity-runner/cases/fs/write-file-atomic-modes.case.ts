import type { ParityCase } from '../../src/types.ts';

/** write-file-atomic's sequence: tmp written, chmod to the target's mode, renamed over it — the mode survives. */
export default {
  cwd: '/project',
  code: `const fs=require('fs');const m=(p)=>(fs.statSync(p).mode).toString(8);
fs.writeFileSync('cli.js','old');fs.chmodSync('cli.js',0o751);
const mode=fs.statSync('cli.js').mode;
const fd=fs.openSync('cli.js.123','w',0o600);fs.writeSync(fd,'new');fs.fchmodSync(fd,mode);fs.closeSync(fd);
const tmpMode=m('cli.js.123');
fs.renameSync('cli.js.123','cli.js');
fs.writeFileSync('fresh.tmp','x');fs.chmodSync('fresh.tmp',0o755);fs.renameSync('fresh.tmp','fresh');
fs.symlinkSync('cli.js','link');fs.writeFileSync('via.tmp','y');fs.chmodSync('via.tmp',0o700);fs.renameSync('via.tmp','link');
console.log(JSON.stringify({tmpMode,after:m('cli.js'),body:fs.readFileSync('cli.js','utf8'),fresh:m('fresh'),
 linkReplaced:fs.lstatSync('link').isSymbolicLink(),link:m('link'),target:m('cli.js')}));`,
} satisfies ParityCase;
