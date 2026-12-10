import type { ParityCase } from '../../src/types.ts';

/**
 * A path's own checks before what it names is read: `watchFile`/`unwatchFile` (Node's
 * `getValidatedPath` then `path.resolve`: a file URL taken, a NUL or another scheme refused, a
 * Buffer refused by `path.resolve`), `watch` of an empty path (`ENOENT`, no `path` property),
 * `realpathSync.native` (its options checked before the walk). Result, or code|syscall|path|message.
 */
export default {
  cwd: '/project',
  code: `const fs=require('fs');const url=require('url');fs.writeFileSync('f','F');
const show=(e)=>[e.code,e.syscall,'path' in e?JSON.stringify(e.path):'-',e.message].join('|');
const fileUrl=url.pathToFileURL(fs.realpathSync('.')+'/f');
const CELLS={
 watchFileUrl:()=>{fs.watchFile(fileUrl,{persistent:false},()=>{});fs.unwatchFile(fileUrl);},
 unwatchFileUrl:()=>fs.unwatchFile(fileUrl),
 watchFileNul:()=>fs.watchFile('f\\0x',{persistent:false},()=>{}),
 unwatchFileNul:()=>fs.unwatchFile('f\\0x'),
 watchFileHttp:()=>fs.watchFile(new URL('http://x/f'),{persistent:false},()=>{}),
 watchFileBuffer:()=>fs.watchFile(Buffer.from('f'),{persistent:false},()=>{}),
 watchFileEmpty:()=>{fs.watchFile('',{persistent:false},()=>{});fs.unwatchFile('');},
 watchEmpty:()=>fs.watch(''),
 watchEmptyBuffer:()=>fs.watch(Buffer.alloc(0)),
 watchEmptyUint8:()=>fs.watch(new Uint8Array(0)),
 realpathNativeEmptyBadEncoding:()=>fs.realpathSync.native('',{encoding:'bad'}),
 realpathNativeMissingBadEncoding:()=>fs.realpathSync.native('nox',{encoding:'bad'}),
};
for(const k of Object.keys(CELLS)){let r;try{const v=CELLS[k]();r=v===undefined?'ok':typeof v;}catch(e){r=show(e);}console.log(k,'=>',r);}`,
} satisfies ParityCase;
