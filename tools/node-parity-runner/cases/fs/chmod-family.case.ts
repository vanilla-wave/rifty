import type { ParityCase } from '../../src/types.ts';

/** `chmod`/`fchmod` (sync, callback, promise) as Node on Linux; `lchmod` is absent there. */
export default {
  cwd: '/project',
  code: `const fs=require('fs');
const m=(p)=>(fs.statSync(p).mode).toString(8);
const err=(f)=>{try{f();return 'ok'}catch(e){return [e.code,e.syscall,e.message].join('|')}};
const out={};
fs.writeFileSync('f','x');fs.mkdirSync('d');
fs.chmodSync('f',0o755);out.num=m('f');
fs.chmodSync('f','600');out.str=m('f');
fs.chmodSync('f',0o7777);out.high=m('f');
fs.chmodSync('d',0o700);out.dir=m('d');
fs.chmodSync('d',0o755);
out.missing=err(()=>fs.chmodSync('nope',0o600));
out.badType=err(()=>fs.chmodSync('f',{}));
out.badStr=err(()=>fs.chmodSync('f','9'));
out.range=err(()=>fs.chmodSync('f',-1));
out.big=err(()=>fs.chmodSync('f',0x100000000));
const fd=fs.openSync('f','r');fs.fchmodSync(fd,0o640);out.fchmod=m('f');
out.fbad=err(()=>fs.fchmodSync(9999,0o600));
out.lchmod=[typeof fs.lchmod,typeof fs.lchmodSync,typeof fs.promises.lchmod];
fs.chmod('f',0o604,(e)=>{out.cb=[e,m('f')];
 fs.fchmod(fd,0o606,(e2)=>{out.fcb=[e2,m('f')];fs.closeSync(fd);
  fs.promises.chmod('f',0o644).then(()=>{out.promise=m('f');
   return fs.promises.lchmod('f',0o600)}).catch((e)=>{out.plchmod=[e.code,e.message];
   return fs.promises.chmod('nope',0o600)}).catch((e)=>{out.pmissing=[e.code,e.syscall];
   console.log(JSON.stringify(out));});});});`,
} satisfies ParityCase;
