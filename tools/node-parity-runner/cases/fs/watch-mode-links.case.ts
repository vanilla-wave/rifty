import type { ParityCase } from '../../src/types.ts';

/**
 * `fs.watch` (inotify on Linux): a chmod is a `change` (IN_ATTRIB); a directory's watch sees its own
 * entries — a child's chmod is a `change`, a write to a link's target outside it is no event there
 * (the directory's events sorted: a poll cannot tell their order). Each part waits for the event
 * it expects (a fallback of 600 ms prints `none`); both run at once (the harness drains for 1 s).
 */
export default {
  cwd: '/project',
  code: `const fs=require('fs');const {setTimeout:sleep}=require('timers/promises');
fs.writeFileSync('f','F');fs.mkdirSync('d');fs.writeFileSync('t','T');fs.symlinkSync('../t','d/l');fs.writeFileSync('d/c','C');
const mode=(async()=>{const w=fs.watch('f');
 const got=Promise.race([new Promise((r)=>w.once('change',(e,n)=>r(e+' '+n))),sleep(600).then(()=>'none')]);
 await sleep(20);fs.chmodSync('f',0o600);const r=await got;w.close();return 'chmod: '+r;})();
const link=(async()=>{const w=fs.watch('d');const seen=[];let done;const z=new Promise((r)=>{done=r;});
 w.on('change',(e,n)=>{seen.push(e+' '+n);if(n==='z')done();});
 await sleep(20);fs.writeFileSync('t','TT');fs.chmodSync('d/l',0o600);fs.chmodSync('d/c',0o600);fs.mkdirSync('d/z');
 await Promise.race([z,sleep(600)]);w.close();return 'dir: '+seen.sort().join(',');})();
Promise.all([mode,link]).then((r)=>console.log(r.join('\\n')));`,
} satisfies ParityCase;
