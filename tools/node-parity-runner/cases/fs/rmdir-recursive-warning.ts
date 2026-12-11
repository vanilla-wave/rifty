import type { ParityCase } from '../../src/types.ts';

/**
 * DEP0147: `rmdir` with `recursive` warns once per process, whichever form runs first (sync,
 * callback, promise — one case each, `rmdir-recursive-warning-*`); `recursive: false` never warns.
 * `stdin` (none written) gives each case a process of its own, as Node's run has; a timer turn
 * after each call, so the warning's `nextTick` lands before the next line wherever the call ran.
 */
export const rmdirRecursiveWarning = (form: 'sync' | 'cb' | 'pr'): ParityCase => ({
  cwd: '/project',
  stdin: [],
  code: `const fs=require('fs');
process.removeAllListeners('warning');
process.on('warning',(w)=>console.log('warning',w.name,w.code,w.message));
const form=${JSON.stringify(form)};
const run=(p,o)=>form==='sync'?Promise.resolve().then(()=>fs.rmdirSync(p,o)):form==='cb'?new Promise((res,rej)=>fs.rmdir(p,o,(e)=>e?rej(e):res())):fs.promises.rmdir(p,o);
(async()=>{
 const turn=()=>new Promise((r)=>setTimeout(r,10));
 fs.mkdirSync('a');await run('a',{recursive:false});await turn();console.log('plain done');
 fs.mkdirSync('b/x',{recursive:true});await run('b',{recursive:true});await turn();console.log('recursive done',fs.existsSync('b'));
 fs.mkdirSync('c/x',{recursive:true});await run('c',{recursive:true});await turn();console.log('again done',fs.existsSync('c'));
})();`,
});
