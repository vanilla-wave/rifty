import type { ParityCase } from '../../src/types.ts';

/**
 * `spawn`/`execFile` (no shell) of a path with `..` after a link (`dir/../prog`, `dir -> deep/sub`),
 * relative, `./`-relative and absolute. Linux's execve walks it physically and reads the `#!` of
 * `deep/prog` (node); node is handed the path as written and loads it by `path.resolve`, which
 * cuts the `..` by name: `prog`'s body runs. `prog`'s own `#!` names an absent interpreter, so a
 * lookup that cut the `..` by name fails the start (ENOENT). Through `/bin/sh` (`exec`):
 * `exec-path-dotdot-after-link.case.ts`.
 */
const PATHS = ['./dir/../prog', 'dir/../prog', '/project/dir/../prog'];

export default {
  setup: {
    files: {
      'project/deep/sub/.keep': '',
      'project/deep/prog': "#!/usr/bin/env node\nconsole.log('deep');\n",
      'project/prog': "#!/nonexistent/interpreter\nconsole.log('top');\n",
    },
    links: { 'project/dir': 'deep/sub' },
  },
  cwd: '/project',
  code: `const cp=require('node:child_process');const fs=require('node:fs');
for(const p of ['deep/prog','prog'])fs.chmodSync(p,0o755);
const ROOT=fs.realpathSync('.');
const done=(r)=>new Promise((res)=>r((e,out)=>res(e?'error '+e.code:JSON.stringify(out))));
(async()=>{for(const raw of ${JSON.stringify(PATHS)}){const p=raw.replace('/project',ROOT);
 console.log('execFile',raw,await done((cb)=>cp.execFile(p,[],cb)));
 console.log('spawn',raw,await new Promise((res)=>cp.spawn(p,[]).on('error',(e)=>res('error '+e.code)).on('exit',(c)=>res('exit '+c))));}
})();`,
  kind: 'child-worker',
  // Each start is one node program.
  expectedPhysicalWorkers: PATHS.length * 2,
} satisfies ParityCase;
