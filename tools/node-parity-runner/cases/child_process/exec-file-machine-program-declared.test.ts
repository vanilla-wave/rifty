// Declared: `spawn`/`execFile` of this machine's own programs (`/bin/sh`, node: no file in rifty)
// named through a final link, with a trailing `/` or a `..` after the program, and of a file named as a directory (`prog/`,
// a link to `prog/`, `prog/..`). Linux's execve follows the final link (`./shlink` → `/bin/sh` runs)
// and refuses a non-directory asked as one (ENOTDIR, thrown at the call);
// rifty's child-command lookup (`packages/shell/src/child-commands.ts`) names the program by the
// link's own name (ENOENT), drops the slash (`/bin/sh/` runs; node's own path: ENOENT) and reads
// a file's ENOTDIR as ENOENT. A lookup rule of that consumer, same on
// main (backlog vfs/one-path-walk-for-consumers: `lookup(asked)` on the view).
// Pinned both ways: Node's lines as measured, rifty's as they are — either changing reds the row.
import { describe, expect, it } from 'vitest';
import { runInNode } from '../../src/run-in-node.ts';
import { runInRifty } from '../../src/run-in-rifty.ts';
import type { ParityCase } from '../../src/types.ts';

const CELLS: [string, string[]][] = [
  ['/bin/sh/', ['-c', 'echo ok']],
  ['/bin/sh/../sh', ['-c', 'echo ok']],
  ['<node>/', ['-e', 'console.log("ok")']],
  ['./shlink', ['-c', 'echo ok']],
  ['./nodelink', ['-e', 'console.log("ok")']],
  ['./shlink/', ['-c', 'echo ok']],
  ['./prog/', []],
  ['./pls', []],
  ['./prog/..', []],
];

const machinePrograms: ParityCase = {
  cwd: '/project',
  code: `const cp=require('node:child_process');const fs=require('node:fs');
fs.symlinkSync('/bin/sh','shlink');fs.symlinkSync(process.execPath,'nodelink');
fs.writeFileSync('prog','#!/bin/sh\\necho ok\\n');fs.chmodSync('prog',0o755);fs.symlinkSync('prog/','pls');
const real=(p)=>p.replace('<node>',process.execPath);
(async()=>{for(const [p,args] of ${JSON.stringify(CELLS)}){
 console.log('execFile',p,await new Promise((r)=>{try{cp.execFile(real(p),args,(e,out)=>r(e?'error '+e.code:out.trim()));}catch(e){r('throws '+e.code);}}));
 console.log('spawn',p,await new Promise((r)=>{let o='';let c;try{c=cp.spawn(real(p),args);}catch(e){r('throws '+e.code);return;}
  c.stdout.on('data',(x)=>{o+=x;});c.on('error',(e)=>r('error '+e.code));c.on('close',(n)=>r('exit '+n+' '+o.trim()));}));
}
 // Control: one start rifty makes (its physical-Worker count).
 console.log('control',await new Promise((r)=>cp.execFile(process.execPath,['-e','console.log(1)'],(e,o)=>r(e?e.code:o.trim()))));
})();`,
  kind: 'child-worker',
  expectedPhysicalWorkers: 1,
};

describe('declared: execFile/spawn lookup of a final link to a machine program, or of a name asked as a directory', () => {
  it('/bin/sh/, /bin/sh/../sh, node/, ./shlink, ./nodelink, ./shlink/, ./prog/, ./pls, ./prog/..', async () => {
    const rows = (answer: Record<string, [string, string]>) =>
      `${CELLS.flatMap(([p]) => [`execFile ${p} ${answer[p]?.[0]}`, `spawn ${p} ${answer[p]?.[1]}`]).join('\n')}\ncontrol 1\n`;
    expect(await runInNode(machinePrograms)).toBe(
      rows({
        '/bin/sh/': ['throws ENOTDIR', 'throws ENOTDIR'],
        '/bin/sh/../sh': ['throws ENOTDIR', 'throws ENOTDIR'],
        '<node>/': ['throws ENOTDIR', 'throws ENOTDIR'],
        './shlink': ['ok', 'exit 0 ok'],
        './nodelink': ['ok', 'exit 0 ok'],
        './shlink/': ['throws ENOTDIR', 'throws ENOTDIR'],
        './prog/': ['throws ENOTDIR', 'throws ENOTDIR'],
        './pls': ['throws ENOTDIR', 'throws ENOTDIR'],
        './prog/..': ['throws ENOTDIR', 'throws ENOTDIR'],
      }),
    );
    expect(await runInRifty(machinePrograms)).toBe(
      rows({
        '/bin/sh/': ['ok', 'exit 0 ok'],
        '/bin/sh/../sh': ['error ENOENT', 'error ENOENT'],
        '<node>/': ['error ENOENT', 'error ENOENT'],
        './shlink': ['error ENOENT', 'error ENOENT'],
        './nodelink': ['error ENOENT', 'error ENOENT'],
        './shlink/': ['error ENOENT', 'error ENOENT'],
        './prog/': ['error ENOENT', 'error ENOENT'],
        './pls': ['error ENOENT', 'error ENOENT'],
        './prog/..': ['error ENOENT', 'error ENOENT'],
      }),
    );
  }, 60_000);
});
