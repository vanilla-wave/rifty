import type { ParityCase } from '../../src/types.ts';

/**
 * `spawn`/`execFile` of `sh` named with a `..` after a program directory (`/usr/bin/../bin/sh`):
 * execve walks it to `sh`. This machine's program directories hold no files (their programs are
 * its own), so the lookup takes them as directories; the rest walks as execve does (a real
 * directory, a link before the `..`: physical; a missing one: ENOENT).
 */
export default {
  cwd: '/project',
  code: `const cp=require('node:child_process');const fs=require('node:fs');
fs.mkdirSync('/tmp',{recursive:true});fs.mkdirSync('deep/sub',{recursive:true});fs.symlinkSync('deep/sub','L');
const ROOT=fs.realpathSync('.');const UP='/..'.repeat(ROOT.split('/').filter(Boolean).length);
(async()=>{for(const raw of ['/usr/bin/../bin/sh','/bin/../bin/sh','/bin/./sh','/bin//sh','/tmp/../usr/bin/../bin/sh',
 '/project/deep/..'+'/up/usr/bin/../bin/sh','/project/L/../..'+'/up/usr/bin/../bin/sh','/project/L/..'+'/up/usr/bin/../bin/sh','/nonexistent/../bin/sh']){const p=raw.replace('/project',ROOT).replace('/up',UP);
 console.log('execFile',raw,await new Promise((r)=>cp.execFile(p,['-c','echo x'],(e,out)=>r(e?'error '+e.code:JSON.stringify(out)))));
 console.log('spawn',raw,await new Promise((r)=>{let o='';const c=cp.spawn(p,['-c','echo x']);c.stdout.on('data',(x)=>{o+=x;});
  c.on('error',(e)=>r('error '+e.code));c.on('close',(n)=>r('exit '+n+' '+JSON.stringify(o)));}));
}})();`,
} satisfies ParityCase;
