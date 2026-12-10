import type { ParityCase } from '../../src/types.ts';

/**
 * A path's own checks before what it names is read: `watchFile`/`unwatchFile` (Node's
 * `getValidatedPath` then `path.resolve`: a file URL taken, a NUL or another scheme refused, a
 * Buffer refused by `path.resolve`), `watch` of an empty path (`ENOENT`, no `path` property) or of
 * `f/` (a file: `ENOTDIR`), `realpathSync`/`.native` (options checked before the walk, `encoding`
 * read as often as Node reads it), `cpSync` (a NUL in either path refused before the filter runs,
 * the walk after it; a source's failure before an empty dest's), async `opendir` (its failure names the path). A path given as bytes with a NUL: its code (the bytes shown: declared).
 * Result, or code|syscall|path|message.
 */
export default {
  cwd: '/project',
  code: `const fs=require('fs');const url=require('url');fs.writeFileSync('f','F');fs.mkdirSync('d');
const show=(e,k)=>[e.code,e.syscall,'path' in e?JSON.stringify(e.path):'-',k.includes('NulBuffer')||k.includes('NulUint8')?e.message.split('Received')[0]:e.message].join('|');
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
 watchSlashedFile:()=>{fs.watch('f/').close();},
 watchSlashedDir:()=>{fs.watch('d/').close();},
 watchEmptyBuffer:()=>fs.watch(Buffer.alloc(0)),
 watchEmptyUint8:()=>fs.watch(new Uint8Array(0)),
 // The bytes shown in the message: declared, fs/byte-path-nul-message-declared.test.ts.
 watchFileNulBuffer:()=>fs.watchFile(Buffer.from([102,0,120]),{persistent:false},()=>{}),
 unwatchFileNulBuffer:()=>fs.unwatchFile(Buffer.from([102,0,120])),
 watchFileNulUint8:()=>fs.watchFile(new Uint8Array([102,0,120]),{persistent:false},()=>{}),
 unwatchFileNulUint8:()=>fs.unwatchFile(new Uint8Array([102,0,120])),
 cpMissingToEmpty:()=>fs.cpSync('missing',''),
 cpNotDirToEmpty:()=>fs.cpSync('f/child',''),
 copyFileNotDirToEmpty:()=>fs.copyFileSync('f/child',''),
 copyFileMissingToEmpty:()=>fs.copyFileSync('missing',''),
 cpFilterFalseNul:()=>fs.cpSync('f\\0x','g',{filter:()=>false}),
 cpFilterFalseNulDest:()=>fs.cpSync('f','g\\0x',{filter:()=>false}),
 cpFilterFalseEmpty:()=>fs.cpSync('','g',{filter:()=>false}),
 realpathNativeEmptyBadEncoding:()=>fs.realpathSync.native('',{encoding:'bad'}),
 realpathNativeMissingBadEncoding:()=>fs.realpathSync.native('nox',{encoding:'bad'}),
};
// Each read of options.encoding counted: Node's own number, once each.
for(const [name,call] of [['realpathSync',fs.realpathSync],['realpathSync.native',fs.realpathSync.native],['readlinkSync',(p,o)=>{fs.symlinkSync('f','lk');try{return fs.readlinkSync('lk',o)}finally{fs.unlinkSync('lk')}}]]){
 let reads=0;const opts={get encoding(){reads++;return 'utf8';}};
 let r;try{call('.',opts);r='ok';}catch(e){r=e.code;}console.log(name,'encoding reads',reads,r);}
// Async failures, one after another: opendir names its path (a sync one does not); cp/copyFile
// report the source's failure before an empty dest's.
const ASYNC=[['opendirCallbackMissing',()=>new Promise((r,j)=>fs.opendir('nox',(e)=>e?j(e):r()))],
 ['opendirPromiseMissing',()=>fs.promises.opendir(Buffer.from('nox'))],
 ['cpPromiseMissingToEmpty',()=>fs.promises.cp('missing','')],
 ['copyFilePromiseNotDirToEmpty',()=>fs.promises.copyFile('f/child','')]];
for(const k of Object.keys(CELLS)){let r;try{const v=CELLS[k]();r=v===undefined?'ok':typeof v;}catch(e){r=show(e,k);}console.log(k,'=>',r);}
(async()=>{for(const [k,call] of ASYNC)console.log(k,'=>',await call().then(()=>'ok',(e)=>show(e,k)));})();`,
} satisfies ParityCase;
