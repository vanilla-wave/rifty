import type { ParityCase } from '../../src/types.ts';

/**
 * `spawn`/`execFile` of `sh` named with a `..` after a program directory (`/usr/bin/../bin/sh`):
 * execve walks it to `sh`. This machine's program directories hold no files (their programs are
 * its own), so the lookup takes that `..` by name there.
 */
export default {
  cwd: '/project',
  code: `const cp=require('node:child_process');
(async()=>{for(const p of ['/usr/bin/../bin/sh','/bin/../bin/sh','/bin/./sh','/bin//sh']){
 console.log('execFile',p,await new Promise((r)=>cp.execFile(p,['-c','echo x'],(e,out)=>r(e?'error '+e.code:JSON.stringify(out)))));
 console.log('spawn',p,await new Promise((r)=>{let o='';const c=cp.spawn(p,['-c','echo x']);c.stdout.on('data',(x)=>{o+=x;});
  c.on('error',(e)=>r('error '+e.code));c.on('close',(n)=>r('exit '+n+' '+JSON.stringify(o)));}));
}})();`,
} satisfies ParityCase;
