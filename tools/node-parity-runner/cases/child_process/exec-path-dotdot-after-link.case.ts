import type { ParityCase } from '../../src/types.ts';

/**
 * A command named by a path with `..` after a link (`./dir/../prog`, `dir -> deep/sub`), through
 * `/bin/sh` (`exec`), relative and absolute. Linux's execve walks it physically and
 * reads the `#!` of `deep/prog` (node); node is handed the path as written and loads it by
 * `path.resolve`, which cuts the `..` by name: `prog`'s body runs. `prog`'s own `#!` names an
 * absent interpreter, so a lookup that cut the `..` by name fails the start (127). `execFile`
 * (no shell): declared, `exec-file-path-dotdot-declared.test.ts`.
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
const PATHS=${JSON.stringify(PATHS)};
const done=(r)=>new Promise((res)=>r((e,out)=>res(e?'error '+[e.code,e.signal,JSON.stringify(out)].join('|'):JSON.stringify(out))));
(async()=>{for(const raw of PATHS){const p=raw.replace('/project',ROOT);
 console.log('exec',raw,await done((cb)=>cp.exec(p,cb)));
}})();`,
  kind: 'child-worker',
  // Each start is one node program.
  expectedPhysicalWorkers: PATHS.length,
} satisfies ParityCase;
