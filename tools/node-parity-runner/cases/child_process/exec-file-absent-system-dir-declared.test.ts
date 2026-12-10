// Declared: `spawn`/`execFile` of `sh` named with a `..` after a system directory rifty's machine
// has none of (`/usr/lib`, `/etc`: no entry in the store, not a program directory). Linux has them:
// execve walks to `/bin/sh` and runs it; rifty's lookup walks as execve does on its own machine
// (`packages/shell/src/child-commands.ts` `machineDotDots`): no such directory, ENOENT — as for
// `/nonexistent/../bin/sh` on both (child_process/exec-file-machine-dir-dotdot). Main took every
// `..` by name: ran these and `/nonexistent/../bin/sh` alike. The guest's own `stat` of them is ENOENT
// (in-process and in a child): a ceiling of the machine's contents. Which system directories rifty's
// machine holds: backlog kernel/machine-system-directories.
// Pinned both ways: Node's lines as measured, rifty's as they are — either changing reds the row.
import { describe, expect, it } from 'vitest';
import { runInNode } from '../../src/run-in-node.ts';
import { runInRifty } from '../../src/run-in-rifty.ts';
import type { ParityCase } from '../../src/types.ts';

const CELLS = ['/usr/lib/../bin/sh', '/etc/../bin/sh'];

const absentSystemDirs: ParityCase = {
  cwd: '/project',
  code: `const cp=require('node:child_process');
// The guest's own view of the directories, in-process and in a child.
const probe="for(const p of ['/usr/lib','/etc']){let r;try{r=require('node:fs').statSync(p).isDirectory()?'dir':'other'}catch(e){r=e.code}console.log('stat',p,r)}";
eval(probe);
(async()=>{console.log(await new Promise((r)=>cp.execFile(process.execPath,['-e',probe],(e,o)=>r(e?e.code:o.trim()))));
for(const p of ${JSON.stringify(CELLS)}){
 console.log('execFile',p,await new Promise((r)=>cp.execFile(p,['-c','echo x'],(e,out)=>r(e?'error '+e.code:out.trim()))));
 console.log('spawn',p,await new Promise((r)=>{let o='';const c=cp.spawn(p,['-c','echo x']);c.stdout.on('data',(x)=>{o+=x;});
  c.on('error',(e)=>r('error '+e.code));c.on('close',(n)=>r('exit '+n+' '+o.trim()));}));
}
 console.log('control',await new Promise((r)=>cp.execFile(process.execPath,['-e','console.log(1)'],(e,o)=>r(e?e.code:o.trim()))));
})();`,
  kind: 'child-worker',
  expectedPhysicalWorkers: 2,
};

describe('declared: execFile/spawn of sh through a system directory rifty has none of', () => {
  it('/usr/lib/../bin/sh, /etc/../bin/sh; the guest stat of /usr/lib, /etc', async () => {
    const rows = (stat: string, exec: string, spawn: string) => {
      const view = `stat /usr/lib ${stat}\nstat /etc ${stat}`;
      const runs = CELLS.flatMap((p) => [`execFile ${p} ${exec}`, `spawn ${p} ${spawn}`]);
      return `${view}\n${view}\n${runs.join('\n')}\ncontrol 1\n`;
    };
    expect(await runInNode(absentSystemDirs)).toBe(rows('dir', 'x', 'exit 0 x'));
    expect(await runInRifty(absentSystemDirs)).toBe(rows('ENOENT', 'error ENOENT', 'error ENOENT'));
  }, 60_000);
});
