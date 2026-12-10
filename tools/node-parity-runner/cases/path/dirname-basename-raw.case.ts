import type { ParityCase } from '../../src/types.ts';

/** `dirname`/`basename`/`extname`/`parse`/`format` are string cuts: no `.`/`..` collapsed, slashes kept as written. */
export default {
  code: `const path=require('path');
const IN=['a/b/..','a/..','..','../..','a/.','.','./a','c1/L/new/..','c1/L/','/a//b','a//b//','//a','/','','a','/a/b/','a/b.c/..','a/.d','a/..e','x.y.','/..','a///'];
for(const p of IN)console.log(JSON.stringify(p),JSON.stringify([path.dirname(p),path.basename(p),path.basename(p,'.c'),path.extname(p),path.posix.dirname(p),path.parse(p)]));
for(const o of [{root:'/',dir:'/',base:'a'},{dir:'x/',base:'a'},{root:'/r',name:'n',ext:'e'},{name:'n',ext:'.e'},{dir:'d',name:'n'},{root:'',base:''},{dir:'/a',root:'/b',base:'c'}])console.log(JSON.stringify(o),JSON.stringify(path.format(o)));`,
} satisfies ParityCase;
