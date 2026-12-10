import type { ParityCase } from '../../src/types.ts';

/** `node:path` validates its arguments (Node 24 `validateString`/`validateObject`): code and message per function and argument. */
export default {
  code: `const path=require('path');
const t=(l,f)=>{try{console.log(l,'=>',JSON.stringify(f()))}catch(e){console.log(l,'=>',e.code,e.message)}};
for(const v of [123,{},null,undefined,['a'],()=>{}]){
 const n=typeof v==='function'?'fn':JSON.stringify(v)??'undefined';
 for(const f of ['normalize','isAbsolute','dirname','basename','extname','parse','toNamespacedPath'])t(f+' '+n,()=>path[f](v));
 t('join '+n,()=>path.join('a',v));t('join2 '+n,()=>path.join(v,'/b'));
 t('resolve '+n,()=>path.resolve(v,'/abs'));t('resolve2 '+n,()=>path.resolve('/abs',v));
 t('relative from '+n,()=>path.relative(v,'/a'));t('relative to '+n,()=>path.relative('/a',v));
 t('basename suffix '+n,()=>path.basename('/a/b.c',v));t('basename both '+n,()=>path.basename(v,v));
 t('format '+n,()=>path.format(v));
}
t('format str',()=>path.format('x'));t('join none',()=>path.join());`,
} satisfies ParityCase;
