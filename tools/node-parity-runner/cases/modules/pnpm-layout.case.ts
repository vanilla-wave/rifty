import type { ParityCase } from '../../src/types.ts';

/**
 * pnpm's layout (`node_modules/.pnpm/<pkg>@<v>/node_modules/<pkg>`, top-level and sibling links):
 * a package resolves to its `.pnpm` real path, and its own dependency is found only through it.
 */
export default {
  setup: {
    files: {
      'node_modules/.pnpm/express@4.21.2/node_modules/express/package.json':
        '{"name":"express","version":"4.21.2","main":"index.js"}',
      'node_modules/.pnpm/express@4.21.2/node_modules/express/index.js':
        'exports.file = __filename; exports.accepts = require("accepts");',
      'node_modules/.pnpm/accepts@1.3.8/node_modules/accepts/package.json':
        '{"name":"accepts","version":"1.3.8"}',
      'node_modules/.pnpm/accepts@1.3.8/node_modules/accepts/index.js':
        'exports.file = __filename; exports.parent = module.parent && module.parent.filename;',
      'package.json': '{"name":"app","dependencies":{"express":"4.21.2"}}',
    },
    links: {
      'node_modules/express': '.pnpm/express@4.21.2/node_modules/express',
      'node_modules/.pnpm/express@4.21.2/node_modules/accepts':
        '../../accepts@1.3.8/node_modules/accepts',
    },
  },
  code: `const path=require('path');const rel=(p)=>p&&path.relative(__dirname,p);
const express=require('express');
const out={resolve:rel(require.resolve('express')),file:rel(express.file),dep:rel(express.accepts.file),
 depParent:rel(express.accepts.parent)};
try{require('accepts');out.topLevel='found'}catch(e){out.topLevel=e.code}
import('express').then((m)=>{out.esmSame=m.default===express;out.esmFile=rel(m.file);console.log(JSON.stringify(out));});`,
} satisfies ParityCase;
