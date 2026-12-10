import type { ParityCase } from '../../src/types.ts';

/** `WriteStream.mode` is the option as given (default 0o666); parsed and masked at open, a bad one an 'error' event. */
export default {
  cwd: '/project',
  code: `const fs=require('fs');const out={};
const m=(p)=>(fs.statSync(p).mode&0o777).toString(8);
const streams=[];
const make=(name,opts)=>{try{const s=fs.createWriteStream(name,opts);streams.push(s);return s;}catch(e){out[name+'Ctor']='threw '+e.code;}};
const a=make('a');const b=make('b',{mode:0o600});const c=make('c',{mode:'640'});const d=make('d',{mode:'zz'});
for(const [k,s] of [['a',a],['b',b],['c',c],['d',d]]) if(s) out[k]=typeof s.mode+' '+String(s.mode);
if(d) d.on('error',(e)=>{out.dErr=e.code;});
for(const s of [a,b,c]) if(s) s.end('x');
Promise.all(streams.map((s)=>new Promise((r)=>s.on('close',r)))).then(()=>{
 out.aMode=m('a');out.bMode=m('b');out.cMode=m('c');out.dMade=fs.existsSync('d');
 console.log(JSON.stringify(out));
});`,
} satisfies ParityCase;
