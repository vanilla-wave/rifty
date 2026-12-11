import type { ParityCase } from '../../src/types.ts';

/**
 * Reads of a path while the guest has replaced `String.prototype.lastIndexOf` by a thrower
 * (restored before the cell prints): Node's fs never reads it (primordials), so a row that differs
 * is the path reading (vfs `askedPath`) cut through a guest-reachable method. Beside
 * `regexp-trapped-*` (RegExp); `lastIndexOf` is the method that reading added. No link on the
 * way: the view's walk through one reads with such methods on main too (backlog
 * vfs/one-path-walk-for-consumers).
 */
export default {
  cwd: '/project',
  patchesSharedRealm: true,
  code: `const fs=require('fs');const P=require('process');
fs.mkdirSync('d/e',{recursive:true});fs.writeFileSync('d/f','F');
const ABS=fs.realpathSync('.')+'/d/f';
const SHAPES=['d/f','./d/f','d/','d/.','d/e/../f','d//f',ABS];
const OPS={stat:(p)=>fs.statSync(p).isDirectory(),lstat:(p)=>fs.lstatSync(p).isDirectory(),exists:(p)=>fs.existsSync(p),
 access:(p)=>fs.accessSync(p),readdir:(p)=>fs.readdirSync(p).join(','),realpathNative:(p)=>fs.realpathSync.native(p).split(P.cwd()).join('')};
const saved=Object.getOwnPropertyDescriptor(String.prototype,'lastIndexOf');
for(const shape of SHAPES)for(const op of Object.keys(OPS)){
 let r;Object.defineProperty(String.prototype,'lastIndexOf',{...saved,value(){throw new Error('trap lastIndexOf');}});
 try{r=JSON.stringify(OPS[op](shape));}catch(e){r=e.code||e.message;}
 finally{Object.defineProperty(String.prototype,'lastIndexOf',saved);}
 console.log(JSON.stringify(shape===ABS?'<abs>':shape),op,'=>',r);
}`,
} satisfies ParityCase;
