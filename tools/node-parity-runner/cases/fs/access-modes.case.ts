import type { ParityCase } from '../../src/types.ts';

/** `access` answers from the mode bits for the file's owner (F/R/W/X_OK), sync, callback and promise. */
export default {
  cwd: '/project',
  code: `const fs=require('fs');const {F_OK,R_OK,W_OK,X_OK}=fs.constants;
const probe=(p,mode)=>{try{fs.accessSync(p,mode);return 'ok'}catch(e){return [e.code,e.syscall,e.message].join('|')}};
fs.writeFileSync('f','x');fs.mkdirSync('d');
const out={};
for(const mode of [0o755,0o644,0o400,0o200,0o100,0o000,0o070]){
 fs.chmodSync('f',mode);
 out[mode.toString(8)]=[F_OK,R_OK,W_OK,X_OK,R_OK|X_OK].map((k)=>probe('f',k));
}
out.dir=probe('d',X_OK);out.missing=probe('nope',F_OK);out.through=probe('f/x',F_OK);
out.badMode=probe('f',8);
fs.chmodSync('f',0o644);
fs.access('f',X_OK,(e)=>{out.cb=e&&[e.code,e.syscall];
 fs.promises.access('f',X_OK).catch((e)=>{out.promise=[e.code,e.syscall];
  console.log(JSON.stringify(out));});});`,
} satisfies ParityCase;
