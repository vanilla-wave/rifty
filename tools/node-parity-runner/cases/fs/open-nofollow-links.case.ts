import type { ParityCase } from '../../src/types.ts';

/** `O_NOFOLLOW` refuses a link as the final name (`ELOOP`), a dangling one too; a link on the way is followed. */
export default {
  cwd: '/project',
  code: `const fs=require('fs');const {O_RDONLY,O_WRONLY,O_CREAT,O_EXCL,O_NOFOLLOW}=fs.constants;
const err=(f)=>{try{const fd=f();fs.closeSync(fd);return 'ok'}catch(e){return [e.code,e.syscall].join('|')}};
fs.mkdirSync('d');fs.writeFileSync('d/f','x');fs.symlinkSync('d/f','lf');fs.symlinkSync('d','ld');fs.symlinkSync('gone','dangle');
console.log(JSON.stringify({
 file:err(()=>fs.openSync('d/f',O_RDONLY|O_NOFOLLOW)),
 link:err(()=>fs.openSync('lf',O_RDONLY|O_NOFOLLOW)),
 onTheWay:err(()=>fs.openSync('ld/f',O_RDONLY|O_NOFOLLOW)),
 dangling:err(()=>fs.openSync('dangle',O_WRONLY|O_CREAT|O_NOFOLLOW)),
 excl:err(()=>fs.openSync('lf',O_WRONLY|O_CREAT|O_EXCL|O_NOFOLLOW)),
 danglingMade:fs.existsSync('gone'),
}));`,
} satisfies ParityCase;
